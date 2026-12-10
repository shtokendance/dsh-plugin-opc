import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'esbuild'
import {
  attachKnowledgeReadReferenceUrl,
  attachKnowledgeSearchReferenceUrls,
  buildKnowledgeReferenceUrl,
  parseWorkopcKnowledgeLink,
} from '../src/knowledge-link.ts'

test('buildKnowledgeReferenceUrl builds workopc://knowledge URL from hit or document fields', () => {
  assert.equal(
    buildKnowledgeReferenceUrl({
      knowledge_id: 'doc-123',
      tenant_id: '298492',
      knowledge_base_id: 'kb-456',
    }),
    'workopc://knowledge?knowledge_id=doc-123&tenant=298492&knowledge_base_id=kb-456',
  )
  assert.equal(
    buildKnowledgeReferenceUrl({
      knowledge_id: 'doc-123',
      source_tenant: 'src-1',
    }),
    'workopc://knowledge?knowledge_id=doc-123&tenant=src-1',
  )
  assert.equal(buildKnowledgeReferenceUrl({ tenant_id: '298492' }), undefined)
})

test('parseWorkopcKnowledgeLink parses valid workopc://knowledge URLs and rejects unrelated ones', () => {
  assert.deepEqual(
    parseWorkopcKnowledgeLink('workopc://knowledge?knowledge_id=doc-123&tenant=298492&knowledge_base_id=kb-456'),
    {
      knowledgeId: 'doc-123',
      tenantId: '298492',
      knowledgeBaseId: 'kb-456',
    },
  )
  assert.deepEqual(
    parseWorkopcKnowledgeLink('workopc://knowledge?knowledge_id=doc-123'),
    {
      knowledgeId: 'doc-123',
    },
  )
  assert.equal(parseWorkopcKnowledgeLink('workopc://knowledge?tenant=298492'), undefined)
  assert.equal(parseWorkopcKnowledgeLink('https://example.com/knowledge?knowledge_id=doc-123'), undefined)
  assert.equal(parseWorkopcKnowledgeLink('not a url'), undefined)
})

test('attachKnowledgeSearchReferenceUrls and attachKnowledgeReadReferenceUrl inject reference_url', () => {
  const searchPayload = attachKnowledgeSearchReferenceUrls({
    results: [
      { knowledge_id: 'doc-1', tenant_id: 't1', knowledge_base_id: 'kb-1', title: 'Doc 1' },
      { title: 'No ID' },
    ],
  }) as { results: Array<Record<string, unknown>> }

  assert.equal(
    searchPayload.results[0].reference_url,
    'workopc://knowledge?knowledge_id=doc-1&tenant=t1&knowledge_base_id=kb-1',
  )
  assert.equal(searchPayload.results[1].reference_url, undefined)

  const readPayload = attachKnowledgeReadReferenceUrl(
    {
      knowledge_id: 'doc-2',
      source_tenant: 't2',
      data: { knowledge_base_id: 'kb-2', content: 'hello' },
    },
    'doc-2',
  ) as Record<string, unknown>

  assert.equal(
    readPayload.reference_url,
    'workopc://knowledge?knowledge_id=doc-2&tenant=t2&knowledge_base_id=kb-2',
  )
})

test('Panel renders without run initialization TDZ error', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.tmp-panel-tdz-'))
  try {
    const outFile = join(dir, 'panel.mjs')
    await build({
      entryPoints: ['src/client/Panel.tsx'],
      bundle: true,
      format: 'esm',
      platform: 'node',
      outfile: outFile,
      loader: { '.png': 'dataurl', '.jpg': 'dataurl', '.woff2': 'dataurl' },
      external: ['react', 'react-dom', 'react-dom/server', '@deepseek-ai/*'],
    })
    const { Panel } = await import(outFile)
    const html = renderToStaticMarkup(
      React.createElement(Panel, {
        api: {} as never,
        sessionId: 's1',
        navigationRevision: 0,
      }),
    )
    assert.ok(html.length > 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('isValidEnvKey validates environment variable names', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.tmp-env-key-'))
  try {
    const outFile = join(dir, 'apps-panel.mjs')
    await build({
      entryPoints: ['src/client/AppsPanel.tsx'],
      bundle: true,
      format: 'esm',
      platform: 'node',
      outfile: outFile,
      loader: { '.png': 'dataurl', '.jpg': 'dataurl', '.woff2': 'dataurl' },
      external: ['react', 'react-dom', 'react-dom/server', '@deepseek-ai/*'],
    })
    const mod = await import(outFile)
    assert.equal(typeof mod.isValidEnvKey, 'function')
    assert.equal(mod.isValidEnvKey('PORT'), true)
    assert.equal(mod.isValidEnvKey('APP_URL_2'), true)
    assert.equal(mod.isValidEnvKey('_PRIVATE'), true)
    assert.equal(mod.isValidEnvKey(''), false)
    assert.equal(mod.isValidEnvKey('1ABC'), false)
    assert.equal(mod.isValidEnvKey('BAD-KEY'), false)
    assert.equal(mod.isValidEnvKey('A B'), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
