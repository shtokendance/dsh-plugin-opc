import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('source sync review preserves expanded and collapsed diffs across job polling', async t => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../..', import.meta.url)), loader: 'jsx', contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { AppDeliveryReview } from './src/client/AppDeliveryReview.tsx'
      window.reads = 0
      window.singleChange = false
      const api = {
        async appJob() {
          window.reads++
          const changes = [{ path: 'migrations/001.sql', reason: '初始化', diff: '+ CREATE TABLE fixture' }]
          if (!window.singleChange) changes.push({ path: 'start.sh', reason: '启动', diff: '+ exec fixture' })
          return JSON.stringify({ id: 'fixture', name: 'Fixture app', slug: 'fixture-app', events: [], status: 'ready',
            artifactHash: 'bundle', proposalHash: 'proposal', sourcePath: '/fixture', pendingSourceSync: true,
            proposal: { unresolved: [], changes } })
        },
      }
      createRoot(document.getElementById('app')).render(<AppDeliveryReview api={api} sessionId="chat"
        contextId="context" jobId="fixture" footerMode="inline" onReady={() => {}} />)
    ` },
    bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-breakpad'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.setContent('<main id="app"></main>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })

  const next = page.getByRole('button', { name: '下一步：核对部署内容' })
  const dialog = page.getByRole('dialog', { name: '确认同步改造至本机源码' })
  const migration = dialog.getByRole('button', { name: /migrations\/001\.sql/ })
  const diff = dialog.getByText('+ CREATE TABLE fixture', { exact: true })
  const waitForPoll = async (count = 1) => {
    const reads = await page.evaluate(() => window.reads)
    await page.waitForFunction(expected => window.reads >= expected, reads + count)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }

  await next.click()
  await migration.click()
  await diff.waitFor()
  await waitForPoll(2)
  assert.equal(await diff.isVisible(), true, 'polling keeps the user-selected file open')

  await dialog.getByRole('button', { name: '返回第 2 步继续调整' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.evaluate(() => { window.singleChange = true })
  await next.click()
  await diff.waitFor()
  await migration.click()
  await diff.waitFor({ state: 'hidden' })
  await waitForPoll()
  assert.equal(await diff.isVisible(), false, 'polling keeps a manually collapsed diff closed')
})
