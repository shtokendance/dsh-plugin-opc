import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AuthManager, type StoredGrant } from '../src/host/auth.ts'
import { PlatformHttp } from '../src/host/http.ts'
import { McpBridge } from '../src/host/mcp.ts'
import { buildSchemaTemplate } from '../src/client/McpServiceDetail.tsx'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { OpcCore } from '../src/host/core.ts'
import { contextId } from '../src/host/context.ts'
import { mcpMountName } from '../src/host/mcp-mount.ts'
import { registerTools } from '../src/host/tools.ts'

async function setup(resourceErrorCode?: string) {
  const calls: { path: string; body: Record<string, unknown> }[] = []
  const grant: StoredGrant = { refreshToken: 'refresh', platformBaseUrl: 'https://platform.example/', lastContext: { issuer: 'https://platform.example', subject: 'a', tenant: 'a', spaces: ['a', 'b'], generation: 1 } }
  const http = new PlatformHttp('https://platform.example', 1000, async (url, init) => {
    const path = new URL(String(url)).pathname, body = JSON.parse(String(init?.body ?? '{}'))
    calls.push({ path, body })
    if (path.endsWith('/refresh')) return Response.json({ access_token: 'access', refresh_token: 'new', expires_in: 900, subject: 'a', spaces: ['a', 'b'], tenant: 'a' })
    if (resourceErrorCode) return Response.json({ error: { code: resourceErrorCode } }, { status: 403 })
    if (path.endsWith('/invoke')) return Response.json({ success: true, code: 'MCP_APPROVAL_REQUIRED', data: { invocation_id: 'inv1', status: 'waiting_approval', args_digest: 'digest', policy_version: 'v1' } }, { status: 202 })
    if (path.endsWith('/decision')) return Response.json({ success: true, data: { invocation: { invocation_id: 'inv1', status: 'executing' } } })
    return Response.json({ success: true, data: { invocation_id: 'inv1', status: 'succeeded', result: { answer: 42 } } })
  })
  const auth = new AuthManager(http, { read: async () => grant, write: async () => {}, delete: async () => {} }, async () => {})
  await auth.restore()
  return { auth, calls, mcp: new McpBridge(auth, { pollMs: 1, timeoutMs: 1000 }) }
}

test('a system administrator resource denial explains which account to use', async () => {
  const { auth, mcp } = await setup('SYSTEM_ADMIN_ACCOUNT_UNSUPPORTED')
  try {
    await assert.rejects(mcp.invoke({ serviceId: 's', toolName: 'read' }, async () => 'unavailable'), {
      code: 'SYSTEM_ADMIN_ACCOUNT_UNSUPPORTED',
      message: /全局管理员.*日常账号/,
    })
  } finally {
    await auth.dispose()
  }
})

test('chat MCP resolves the selected service and its mount alias before forwarding', async () => {
  const id = 'hologres-service'
  const other = 'other-service'
  const calls: Record<string, unknown>[] = []
  const decisions: Record<string, unknown>[] = []
  const grant: StoredGrant = { refreshToken: 'refresh', platformBaseUrl: 'https://platform.example/', lastContext: {
    issuer: 'https://platform.example', subject: 'alice', tenant: 'a', spaces: ['a', 'b'], generation: 1,
  } }
  const auth = new AuthManager(new PlatformHttp('https://platform.example', 1000, async (url, init) => {
    const path = new URL(String(url)).pathname
    const body = JSON.parse(String(init?.body ?? '{}'))
    if (path.endsWith('/refresh')) return Response.json({ access_token: 'access', refresh_token: 'new', expires_in: 900, subject: 'alice', spaces: ['a', 'b'], tenant: 'a' })
    if (path.endsWith('/services')) return Response.json({ data: { services: [
      { service_id: id, name: 'Hologres', tenant_id: 'b', tools: [{ name: 'search_tables', input_schema: { type: 'object' } }, 'write'] },
      { service_id: other, name: 'Other', tenant_id: 'a', tools: ['search_tables'] },
    ] } })
    if (path.endsWith('/decision')) { decisions.push(body); return Response.json({ data: { invocation_id: 'inv', status: 'denied' } }) }
    assert.ok(path.endsWith('/invoke'))
    calls.push(body)
    if (body.service_id !== id || body.tenant_id !== 'b') return Response.json({ error: { code: 1003 } }, { status: 404 })
    if (body.tool_name === 'write') return Response.json({ data: { invocation_id: 'inv', status: 'waiting_approval', args_digest: 'digest', policy_version: 'v1' } }, { status: 202 })
    return Response.json({ result: { tables: [] } })
  }), { read: async () => grant, write: async () => {}, delete: async () => {} }, async () => {})
  await auth.restore()
  try {
    const core = new OpcCore(auth, process.cwd())
    const tools = new Map<string, ToolDefinition>()
    let prompt = ''
    let approvals = 0
    const agent = { session: { id: 'chat', snapshotEvents: () => [null, {
      type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] },
    }] } }
    const ctx = {
      agents: { turnBoundaryOf: () => ({ openTurnStartSeq: 1 }) }, on() {},
      effect: (callback: () => void) => callback(),
      tools: { register: (tool: ToolDefinition) => tools.set(tool.name, tool) },
      approval: { request: async () => { approvals++; return 'rejected' } },
    } as unknown as Context
    const exec = { agent, signal: new AbortController().signal } as unknown as ToolRunContext
    registerTools(ctx, core)
    const invoke = tools.get('opc_mcp_invoke')!
    const catalog = tools.get('opc_mcp_list_tools')!

    const alias = mcpMountName(id)
    const args = { tool_name: 'search_tables', arguments: { keyword: '产品' } }
    assert.deepEqual(JSON.parse(String(await invoke.execute({ ...args, service_id: alias }, exec))), { tables: [] })
    assert.equal(calls[0].service_id, id)
    assert.equal(calls[0].tenant_id, 'b')
    await assert.rejects(invoke.execute({ ...args, service_id: 'opc-ffffffffffffffff' }, exec), { code: 'MCP_SERVICE_NOT_FOUND' })
    await assert.rejects(invoke.execute({ ...args, service_id: alias, tenant_id: 'a' }, exec), { code: 'MCP_SERVICE_NOT_FOUND' })
    assert.equal(calls.length, 1)

    const context = contextId(auth.contexts.capture().context)
    prompt = `@「Hologres」[OPC MCP](opc-mcp:${context}/b/${id}) 查询表`
    const view = JSON.parse(String(await catalog.execute({}, exec)))
    assert.equal(view.service_id, id)
    assert.equal(view.tenant_id, 'b')
    assert.equal(view.tools[0].name, 'search_tables')
    await invoke.execute(args, exec)
    await assert.rejects(invoke.execute({ ...args, service_id: other }, exec), { code: 'MCP_SCOPE_MISMATCH' })
    await assert.rejects(invoke.execute({ ...args, tenant_id: 'a' }, exec), { code: 'MCP_SCOPE_MISMATCH' })
    assert.equal(calls.length, 2)
    await assert.rejects(invoke.execute({ tool_name: 'write' }, exec), { code: 'MCP_INVOCATION_DENIED' })
    assert.equal(approvals, 1)
    assert.deepEqual(decisions.map(item => item.decision), ['deny'])
    auth.switchTenant('b')
    await assert.rejects(invoke.execute(args, exec), { code: 'CONTEXT_CHANGED' })
    assert.equal(calls.length, 3)
  } finally { await auth.dispose() }
})

test('MCP reports a platform 1003 as a service or invocation lookup failure', async () => {
  const { auth, mcp } = await setup('1003')
  try {
    await assert.rejects(mcp.invoke({ serviceId: 's', toolName: 'read' }, async () => 'unavailable'), {
      code: '1003', message: /找不到.*MCP.*1003/,
    })
  } finally { await auth.dispose() }
})

test('approval sends authoritative digest and policy then polls result', async () => {
  const { auth, calls, mcp } = await setup()
  assert.deepEqual(await mcp.invoke({ serviceId: 's', toolName: 'write' }, async () => 'allowed-once'), { answer: 42 })
  assert.deepEqual(calls.find(c => c.path.endsWith('/decision'))?.body, { decision: 'approve', args_digest: 'digest', policy_version: 'v1' })
  assert.equal(calls.filter(c => c.path.endsWith('/invoke')).length, 1)
  await auth.dispose()
})
test('space switch or unavailable approver never sends decision', async () => {
  for (const change of [true, false]) {
    const { auth, calls, mcp } = await setup()
    await assert.rejects(mcp.invoke({ serviceId: 's', toolName: 'write' }, async () => {
      if (change) auth.switchTenant('b')
      return change ? 'allowed-once' : 'unavailable'
    }), { code: 'INVOCATION_UNKNOWN_OUTCOME' })
    assert.equal(calls.some(c => c.path.endsWith('/decision')), false)
    await auth.dispose()
  }
})
test('rejected approval submits deny exactly once', async () => {
  const { auth, calls, mcp } = await setup()
  await assert.rejects(mcp.invoke({ serviceId: 's', toolName: 'write' }, async () => 'rejected'), { code: 'MCP_INVOCATION_DENIED' })
  assert.equal(calls.filter(c => c.path.endsWith('/decision')).length, 1)
  assert.equal(calls.find(c => c.path.endsWith('/decision'))?.body.decision, 'deny')
  await auth.dispose()
})

test('buildSchemaTemplate generates editable JSON defaults from tool inputSchema', () => {
  assert.equal(buildSchemaTemplate(undefined), '{}')
  assert.equal(buildSchemaTemplate({ type: 'object', properties: {} }), '{}')
  assert.deepEqual(
    JSON.parse(buildSchemaTemplate({
      type: 'object',
      properties: {
        order_id: { type: 'string', description: '订单编号' },
        page: { type: 'integer', default: 1 },
        status: { type: 'string', enum: ['open', 'closed'] },
        keyword: { type: 'string', examples: ['SUP-001'] },
        dry_run: { type: 'boolean' },
        tags: { type: 'array' },
        filter: {
          type: 'object',
          properties: {
            limit: { type: 'number' },
          },
        },
      },
    })),
    {
      order_id: '',
      page: 1,
      status: 'open',
      keyword: 'SUP-001',
      dry_run: false,
      tags: [],
      filter: { limit: 0 },
    },
  )
})
