import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('application deletion supports backup then delete and direct delete', async t => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../..', import.meta.url)), loader: 'jsx', contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { AppDeleteModal } from './src/client/AppDeleteModal.tsx'
      const root = createRoot(document.getElementById('app'))
      const api = {
        appCreateVolumeBackup: async () => JSON.stringify({ backup: { id: 'backup-1', filename: 'app.tar.gz' } }),
        appSaveVolumeBackupDownload: async () => JSON.stringify({ path: '/fixture/app.tar.gz' }),
        appDeleteWithOptions: async (_slug, options) => {
        window.deleteOptions = JSON.parse(options)
        return JSON.stringify({ code: 0, recovery_warnings: ['等待管理员核对'] })
      } }
      const app = { id: 'original-id', slug: 'test-app', name: '测试应用', status: 'running',
        resource_recovery: true, recoverable_databases: ['app_test_app'], storage_mounts: [{ container_path: '/app/data' }] }
      window.showDelete = supported => root.render(<AppDeleteModal key={String(supported)} api={api} app={{ ...app, resource_recovery: supported }}
        contextId="context" storageOverview={null} onClose={() => null} onDeleted={result => { window.deleted = result }} />)
      window.showDelete(true)
    ` },
    bundle: true,
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-breakpad'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.setContent('<main id="app"></main>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.getByText('app_test_app', { exact: true }).waitFor()
  assert.equal(await page.getByRole('radio', { name: '保留数据库', exact: true }).isChecked(), true)
  const backupChoice = page.getByRole('radio', { name: /导出全部挂载卷并备份后删除/ })
  assert.equal(await backupChoice.isChecked(), true)
  assert.equal(await page.getByText('将专属持久化存储移入回收站', { exact: true }).count(), 0)
  await page.getByRole('radio', { name: /^移入回收站/ }).check()
  await page.getByRole('button', { name: /开始打包并备份/ }).click()
  await page.getByText('app.tar.gz', { exact: true }).waitFor()
  assert.equal(await page.getByPlaceholder('test-app').isDisabled(), true)
  await page.getByRole('button', { name: /下载到本地/ }).click()
  await page.getByPlaceholder('test-app').fill('test-app')
  await page.getByRole('button', { name: '确认删除应用', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.deleteOptions), {
    appId: 'original-id', databaseAction: 'recycle', purgeVolumes: true, exportMode: 'export_and_delete', backupId: 'backup-1',
  })

  await page.evaluate(() => window.showDelete(false))
  assert.equal(await page.getByRole('radio', { name: /^移入回收站/ }).count(), 0)
  await page.getByRole('radio', { name: /不导出，直接彻底删除/ }).check()
  await page.getByRole('button', { name: /下一步/ }).click()
  await page.getByPlaceholder('test-app').fill('test-app')
  await page.getByRole('button', { name: '确认删除应用', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.deleteOptions), { purgeVolumes: true, exportMode: 'skip_export' })
})
