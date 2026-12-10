import { test } from 'node:test'
import assert from 'node:assert/strict'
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
