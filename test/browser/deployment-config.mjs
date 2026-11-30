import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('deployment values are editable directly and aligned with their original values', async t => {
  const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../..', import.meta.url)), loader: 'jsx', contents: `
      import React, { useState } from 'react'
      import { createRoot } from 'react-dom/client'
      import { AppDeliveryConfig } from './src/client/AppDeliveryConfig.tsx'
      import { sanitizeConfigRowsForApi } from './src/client/app-config-helpers.ts'
      import { appsCss } from './src/client/appsStyles.ts'
      const originals = [
        { key: 'REDIS_HOST', value: '', resource_id: 'redis', source_label: '来自原项目 hr-bootstrap/src/main/resources/config/deployment/application.yml' },
        { key: 'REDIS_PORT', value: '', resource_id: 'redis' },
        { key: 'REDIS_PASSWORD', value: '', resource_id: 'redis', resource_key: 'PASSWORD', effective_value: 'fixture-password', secret: true },
        { key: 'REDIS_USERNAME', value: '', resource_id: 'redis' },
        { key: 'PGHOST', value: '', resource_id: 'postgres' },
      ]
      const resources = [
        { id: 'redis', name: '企业共享 Redis', type: 'redis', env_keys: ['REDIS_HOST', 'REDIS_PORT', 'PASSWORD', 'REDIS_USERNAME'], env_preview: { REDIS_HOST: 'redis.example.test', REDIS_PORT: '6379', PASSWORD: '[REDACTED]' } },
        { id: 'postgres', name: '企业共享 PostgreSQL', type: 'postgres', env_keys: ['PGHOST'], env_preview: { PGHOST: 'db.example.test' } },
      ]
      function Fixture() {
        const [configs, setConfigs] = useState(originals.map(row => row.key === 'REDIS_USERNAME'
          ? { ...row, resource_id: undefined, value: 'manual-user', value_source: 'manual' }
          : row))
        return <div className="opc-apps-root" style={{ maxWidth: 580 }}>
          <style>{appsCss}</style>
          <AppDeliveryConfig configs={configs} originals={originals} resources={resources} onChange={rows => {
            window.draft = sanitizeConfigRowsForApi(rows, { forPublish: true })
            setConfigs(rows)
          }} />
        </div>
      }
      createRoot(document.getElementById('app')).render(<Fixture />)
    ` },
    bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-breakpad'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } })
  page.setDefaultTimeout(5000)
  await page.setContent('<main id="app"></main>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })

  const original = page.getByLabel('REDIS_HOST 原始值')
  const host = page.getByLabel('REDIS_HOST 配置值')
  const port = page.getByLabel('REDIS_PORT 配置值')
  const password = page.getByLabel('REDIS_PASSWORD 配置值')
  const database = page.getByLabel('PGHOST 配置值')
  await host.waitFor()
  assert.equal(await host.isEditable(), true)
  assert.equal(await original.isEditable(), false)
  assert.equal(await host.inputValue(), 'redis.example.test')
  assert.equal(await password.inputValue(), 'fixture-password')
  assert.equal(await page.getByRole('button', { name: /改为手填/ }).count(), 0)
  await host.focus()
  assert.equal(await page.evaluate(() => window.draft), undefined)

  const assertAligned = async () => {
    const originalBox = await original.boundingBox()
    const hostBox = await host.boundingBox()
    const portBox = await port.boundingBox()
    assert.equal(hostBox.y, originalBox.y)
    assert.equal(hostBox.height, originalBox.height)
    assert.equal(hostBox.height, portBox.height)
  }
  await assertAligned()

  await host.fill('replacement.example.test')
  assert.equal(await host.inputValue(), 'replacement.example.test')
  assert.equal(await port.inputValue(), '6379')
  assert.equal(await password.inputValue(), 'fixture-password')
  assert.equal(await database.inputValue(), 'db.example.test')
  assert.deepEqual(await page.evaluate(() => window.draft.map(row => [row.key, row.value, row.resource_id ?? null])), [
    ['REDIS_HOST', 'replacement.example.test', null],
    ['REDIS_PORT', '6379', null],
    ['REDIS_PASSWORD', 'fixture-password', null],
    ['REDIS_USERNAME', 'manual-user', null],
    ['PGHOST', '', 'postgres'],
  ])
  await assertAligned()
  await page.getByRole('button', { name: '使用企业共享 Redis替换 REDIS_HOST', exact: true }).click()
  assert.equal(await host.inputValue(), 'redis.example.test')
  assert.equal(await page.evaluate(() => window.draft.find(row => row.key === 'REDIS_PASSWORD').resource_key), 'PASSWORD')
  await page.setViewportSize({ width: 600, height: 900 })
  const narrowOriginal = await original.boundingBox()
  const narrowHost = await host.boundingBox()
  assert.ok(narrowHost.y > narrowOriginal.y)
  assert.equal(narrowHost.height, narrowOriginal.height)
})
