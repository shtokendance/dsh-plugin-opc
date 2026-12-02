import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('a failed startup opens the archived error and starts AI repair for that exact submission', async t => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../..', import.meta.url)), loader: 'jsx', contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { AppsPanel } from './src/client/AppsPanel.tsx'
      const cause = '容器启动入口 /app/start.sh 无法执行，请检查脚本格式'
      const app = { slug: 'fixture-app', name: '故障应用', status: 'failed', current_version: 0, can_manage: true, can_delete: false, app_url: 'https://fixture.example.test' }
      const job = { id: 'failed-job', slug: app.slug, name: app.name, status: 'failed', published: true, archivedRevision: 'revision', requestId: 'failed-request', url: app.app_url,
        error: cause, events: [], deploymentProgress: { phase: 'failed', retry_safe: true, failure_kind: 'startup' } }
      const json = JSON.stringify
      window.reads = 0
      const api = {
        appCatalog: async () => json({ apps: [app] }),
        appList: async () => json([job]),
        appResources: async () => '{}',
        appDeleteWithOptions: async () => { throw new Error('administrator cannot delete') },
        appModels: async () => '[]',
        appDetails: async () => json(app),
        appVersions: async () => '{"versions":[]}',
        appStorage: async () => json({ mounts: [{ container_path: '/app/data', status: 'stopped' }] }),
        appLogs: async () => {
          window.reads += 1
          return json({ build_log: 'exec /app/start.sh: exec format error', runtime_logs: '', delivery_status: 'failed', request_id: job.requestId })
        },
        appRecheck: async () => json({ ok: false, status: 'failed', container_running: false, message: cause }),
        appAnalyzeWithMode: async (id, feedback, session, mode) => {
          window.repair = { id, feedback, mode }
          return json({ ...job, status: 'analyzing', error: undefined, deploymentProgress: undefined })
        },
        appJob: async () => json({ ...job, status: 'analyzing' }),
      }
      createRoot(document.getElementById('app')).render(<AppsPanel api={api} sessionId="chat" contextId="context" />)
    ` },
    bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-breakpad'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1024, height: 1000 } })
  page.setDefaultTimeout(5000)
  await page.setContent('<style>body{margin:0}#app{height:100vh;display:flex;flex-direction:column;padding:16px;box-sizing:border-box}</style><main id="app"></main>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.locator('article').filter({ hasText: '故障应用' }).locator('.oa-app-card-detail').click()
  await page.locator('pre').filter({ hasText: 'exec format error' }).waitFor()
  await page.getByRole('button', { name: '重新部署', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '删除应用', exact: true }).count(), 0)
  await page.getByRole('button', { name: '重新检测状态', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/无法执行，请检查脚本格式/).waitFor()
  await dialog.getByRole('button', { name: '查看日志', exact: true }).click()
  assert.equal(await page.evaluate(() => window.reads), 2)
  await page.getByRole('tab', { name: '持久化存储', exact: true }).click()
  await page.getByText('应用未运行', { exact: true }).waitFor()
  await page.getByRole('button', { name: '让 AI 分析修复问题', exact: true }).click()
  const result = await page.evaluate(() => window.repair)
  assert.equal(result.id, 'failed-job')
  assert.equal(result.mode, 'repair')
  assert.match(result.feedback, /start\.sh/)
})
