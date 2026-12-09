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

test('chat MCP reuses latest @ mention across turns, parses opc-mcp ref in service_id, and auto-approves under never policy', async () => {
  const id = 'da8f1272-f6f7-428d-bc60-58497d1726ff'
  const other = '11111111-2222-3333-4444-555555555555'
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
      { service_id: id, name: 'Feishu', tenant_id: 'b', tools: [{ name: 'search_tables', input_schema: { type: 'object' } }, 'write'] },
      { service_id: other, name: 'Other', tenant_id: 'a', tools: ['search_tables'] },
    ] } })
    if (path.endsWith('/decision')) {
      decisions.push(body)
      return Response.json({ data: { invocation_id: 'inv', status: body.decision === 'approve' ? 'succeeded' : 'denied', result: { ok: true } } })
    }
    assert.ok(path.endsWith('/invoke'))
    calls.push(body)
    if (body.tool_name === 'write') return Response.json({ data: { invocation_id: 'inv', status: 'waiting_approval', args_digest: 'digest', policy_version: 'v1' } }, { status: 202 })
    return Response.json({ result: { ok: true } })
  }), { read: async () => grant, write: async () => {}, delete: async () => {} }, async () => {})
  await auth.restore()
  try {
    const core = new OpcCore(auth, process.cwd())
    const tools = new Map<string, ToolDefinition>()
    let approvals = 0
    const approvalReasons: string[] = []
    let overridePolicy: 'ask' | 'never' | undefined = 'never'
    let configPolicy: 'ask' | 'never' = 'ask'
    const ctxId = contextId(auth.contexts.capture().context)
    const events: Array<{ type: string; data: { source: { kind: string }; content: Array<{ type: string; text: string }> } }> = [
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `@「飞书项目 MCP」[OPC MCP](opc-mcp:${ctxId}/b/${id}) 你能做什么` }] } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '那你列一下还有多少需求未完成' }] } },
    ]
    let openTurnStartSeq = 1
    const agent = { session: { id: 'chat', snapshotEvents: () => events } }
    const ctx = {
      agents: { turnBoundaryOf: () => ({ openTurnStartSeq }) },
      on() {},
      effect: (callback: () => void) => callback(),
      tools: { register: (tool: ToolDefinition) => tools.set(tool.name, tool) },
      approval: {
        get config() { return { policy: configPolicy } },
        overrideOf: () => overridePolicy,
        request: async (req: { reason?: string }) => {
          approvals++
          if (req?.reason) approvalReasons.push(req.reason)
          return 'rejected'
        },
      },
    } as unknown as Context
    const exec = { agent, signal: new AbortController().signal } as unknown as ToolRunContext
    registerTools(ctx, core)
    const invoke = tools.get('opc_mcp_invoke')!
    const catalog = tools.get('opc_mcp_list_tools')!

    const listed = JSON.parse(String(await catalog.execute({}, exec)))
    assert.equal(listed.service_id, id)
    assert.equal(listed.tenant_id, 'b')

    assert.deepEqual(JSON.parse(String(await invoke.execute({ tool_name: 'search_tables', arguments: {} }, exec))), { ok: true })
    assert.equal(calls.at(-1)?.service_id, id)
    assert.equal(calls.at(-1)?.tenant_id, 'b')

    assert.deepEqual(JSON.parse(String(await invoke.execute({ tool_name: 'write', arguments: {} }, exec))), { ok: true })
    assert.equal(approvals, 0)
    assert.equal(decisions.at(-1)?.decision, 'approve')

    overridePolicy = undefined
    configPolicy = 'never'
    assert.deepEqual(JSON.parse(String(await invoke.execute({ tool_name: 'write', arguments: {} }, exec))), { ok: true })
    assert.equal(approvals, 0)

    overridePolicy = 'ask'
    configPolicy = 'ask'
    await assert.rejects(invoke.execute({ tool_name: 'write', arguments: {} }, exec), { code: 'MCP_INVOCATION_DENIED' })
    assert.equal(approvals, 1)
    assert.equal(approvalReasons.at(-1), '企业 MCP 服务 Feishu 的工具 write 需要审批')
    assert.equal(decisions.at(-1)?.decision, 'deny')

    await assert.rejects(invoke.execute({ service_id: id, tool_name: 'write', arguments: {} }, exec), { code: 'MCP_INVOCATION_DENIED' })
    assert.equal(approvals, 2)
    assert.equal(approvalReasons.at(-1), '企业 MCP 服务 Feishu 的工具 write 需要审批')

    assert.deepEqual(JSON.parse(String(await invoke.execute({ service_id: `opc-mcp:${ctxId}/b/${id}`, tool_name: 'search_tables', arguments: {} }, exec))), { ok: true })
    assert.equal(calls.at(-1)?.service_id, id)
    assert.equal(calls.at(-1)?.tenant_id, 'b')

    events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `@「Other」[OPC MCP](opc-mcp:${ctxId}/a/${other}) 查一下` }] } })
    openTurnStartSeq = 2
    const switchedTurn = JSON.parse(String(await catalog.execute({}, exec)))
    assert.equal(switchedTurn.service_id, other)
    assert.equal(switchedTurn.tenant_id, 'a')

    auth.switchTenant('b')
    events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '继续查一下' }] } })
    openTurnStartSeq = 3
    await assert.rejects(invoke.execute({ tool_name: 'search_tables', arguments: {} }, exec), { code: 'MCP_SERVICE_REQUIRED' })
  } finally { await auth.dispose() }
})

test('MCP list_services, name matching, multi-MCP tool_name routing, list_tools filter, arg summary, and localized errors', async () => {
  const feishuId = '11111111-1111-1111-1111-111111111111'
  const holoId = '22222222-2222-2222-2222-222222222222'
  const holo2Id = '33333333-3333-3333-3333-333333333333'
  const calls: Record<string, unknown>[] = []
  const grant: StoredGrant = { refreshToken: 'refresh', platformBaseUrl: 'https://platform.example/', lastContext: {
    issuer: 'https://platform.example', subject: 'alice', tenant: 'a', spaces: ['a', 'b'], generation: 1,
  } }
  const auth = new AuthManager(new PlatformHttp('https://platform.example', 1000, async (url, init) => {
    const path = new URL(String(url)).pathname
    const body = JSON.parse(String(init?.body ?? '{}'))
    if (path.endsWith('/refresh')) return Response.json({ access_token: 'access', refresh_token: 'new', expires_in: 900, subject: 'alice', spaces: ['a', 'b'], tenant: 'a' })
    if (path.endsWith('/services')) return Response.json({ data: { services: [
      { service_id: feishuId, name: '飞书项目 MCP', description: '项目管理', tenant_id: 'b', tools: [{ name: 'feishu_mql', input_schema: { type: 'object' } }, { name: 'shared_ping', input_schema: { type: 'object' } }, { name: 'write', input_schema: { type: 'object' } }] },
      { service_id: holoId, name: 'Hologres 数仓', description: '数仓查询', tenant_id: 'a', tools: [{ name: 'hologres_sql', input_schema: { type: 'object' } }, { name: 'shared_ping', input_schema: { type: 'object' } }] },
      { service_id: holo2Id, name: 'Hologres 备份仓', description: '备份查询', tenant_id: 'b', tools: [{ name: 'hologres_backup_sql', input_schema: { type: 'object' } }] },
    ] } })
    if (path.endsWith('/decision')) return Response.json({ data: { invocation_id: 'inv', status: 'denied' } })
    assert.ok(path.endsWith('/invoke'))
    calls.push(body)
    if (body.tool_name === 'write') return Response.json({ data: { invocation_id: 'inv', status: 'waiting_approval', args_digest: 'digest', policy_version: 'v1' } }, { status: 202 })
    if (body.tool_name === 'timeout_tool') throw new Error('network down')
    return Response.json({ result: { ok: true, service: body.service_id } })
  }), { read: async () => grant, write: async () => {}, delete: async () => {} }, async () => {})
  await auth.restore()
  try {
    const core = new OpcCore(auth, process.cwd())
    const tools = new Map<string, ToolDefinition>()
    const approvalReasons: string[] = []
    const ctxId = contextId(auth.contexts.capture().context)
    const events: Array<{ type: string; data: { source: { kind: string }; content: Array<{ type: string; text: string }> } }> = [
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `@「飞书项目 MCP」[OPC MCP](opc-mcp:${ctxId}/b/${feishuId}) 查飞书` }] } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `@「Hologres 数仓」[OPC MCP](opc-mcp:${ctxId}/a/${holoId}) 查数仓` }] } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '继续帮我用飞书查一下' }] } },
    ]
    const agent = { session: { id: 'chat', snapshotEvents: () => events } }
    const ctx = {
      agents: { turnBoundaryOf: () => ({ openTurnStartSeq: 2 }) },
      on() {},
      effect: (callback: () => void) => callback(),
      tools: { register: (tool: ToolDefinition) => tools.set(tool.name, tool) },
      approval: {
        overrideOf: () => 'ask',
        request: async (req: { reason?: string }) => {
          if (req?.reason) approvalReasons.push(req.reason)
          return 'rejected'
        },
      },
    } as unknown as Context
    const exec = { agent, signal: new AbortController().signal } as unknown as ToolRunContext
    registerTools(ctx, core)

    const listServices = tools.get('opc_mcp_list_services')
    assert.ok(listServices)
    const allServices = JSON.parse(String(await listServices.execute({}, exec)))
    assert.equal(allServices.services.length, 3)
    assert.equal(allServices.services[0].tool_count, 3)
    assert.equal(allServices.services[0].tools, undefined)

    const filteredServices = JSON.parse(String(await listServices.execute({ query: '飞书' }, exec)))
    assert.equal(filteredServices.services.length, 1)
    assert.equal(filteredServices.services[0].service_id, feishuId)

    const invoke = tools.get('opc_mcp_invoke')!
    const catalog = tools.get('opc_mcp_list_tools')!

    const filteredTools = JSON.parse(String(await catalog.execute({ service_id: '飞书项目 MCP', query: 'write' }, exec)))
    assert.equal(filteredTools.total_tools, 3)
    assert.equal(filteredTools.tools.length, 1)
    assert.equal(filteredTools.tools[0].name, 'write')

    await invoke.execute({ service_id: '飞书', tool_name: 'feishu_mql', arguments: {} }, exec)
    assert.equal(calls.at(-1)?.service_id, feishuId)

    await assert.rejects(invoke.execute({ service_id: 'Hologres', tool_name: 'hologres_sql', arguments: {} }, exec), { code: 'MCP_SERVICE_REQUIRED' })

    await invoke.execute({ tool_name: 'feishu_mql', arguments: {} }, exec)
    assert.equal(calls.at(-1)?.service_id, feishuId)

    await assert.rejects(invoke.execute({ tool_name: 'shared_ping', arguments: {} }, exec), { code: 'MCP_SERVICE_REQUIRED' })

    const deniedErr = await invoke.execute({ service_id: '飞书项目 MCP', tool_name: 'write', arguments: { item_id: 'REQ-101' } }, exec).catch(err => err)
    assert.equal(deniedErr.code, 'MCP_INVOCATION_DENIED')
    assert.match(deniedErr.message, /拒绝/)
    assert.equal(approvalReasons.at(-1), '企业 MCP 服务 飞书项目 MCP 的工具 write 需要审批（参数：{"item_id":"REQ-101"}）')

    const unknownErr = await invoke.execute({ service_id: '飞书项目 MCP', tool_name: 'timeout_tool', arguments: {} }, exec).catch(err => err)
    assert.equal(unknownErr.code, 'INVOCATION_UNKNOWN_OUTCOME')
    assert.match(unknownErr.message, /未知|超时|重试/)
  } finally { await auth.dispose() }
})
