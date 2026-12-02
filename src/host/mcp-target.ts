import { contextId, OpcError } from './context.ts'
import type { OpcCore } from './core.ts'
import { mcpMountName } from './mcp-mount.ts'

interface McpTarget {
  serviceId: string
  tenantId?: string
  contextId: string
  service?: Record<string, unknown>
}

export async function resolveMcpTarget(core: OpcCore, input: { service_id?: string; tenant_id?: string }, prompt: string,
  signal: AbortSignal, requireCatalog = false): Promise<McpTarget> {
  signal.throwIfAborted()
  const captured = core.auth.contexts.capture()
  const currentId = contextId(captured.context)
  const scopes = new Map<string, { serviceId: string; tenantId: string }>()
  for (const [, raw] of prompt.matchAll(/\[OPC MCP\]\(opc-mcp:([^)]+)\)/gu)) {
    const match = /^([a-f0-9]{32})\/([^\s/()]+)\/([^\s/()]+)$/u.exec(raw)
    if (!match) throw new OpcError('INVALID_MCP_REFERENCE', 'MCP 引用无效，请重新选择服务。')
    core.auth.contexts.capture(match[1])
    let serviceId: string, tenantId: string
    try { tenantId = decodeURIComponent(match[2]); serviceId = decodeURIComponent(match[3]) }
    catch { throw new OpcError('INVALID_MCP_REFERENCE', 'MCP 引用无效，请重新选择服务。') }
    if (!captured.context.spaces.includes(tenantId)) throw new OpcError('SPACE_FORBIDDEN')
    scopes.set(`${tenantId}\0${serviceId}`, { serviceId, tenantId })
  }

  const alias = (id: string) => /^opc-[a-f0-9]{16}$/u.test(id)
  let serviceId = input.service_id?.trim()
  let tenantId = input.tenant_id?.trim()
  if (scopes.size) {
    const selected = [...scopes.values()].filter(scope =>
      (!tenantId || tenantId === scope.tenantId) &&
      (!serviceId || serviceId === scope.serviceId || serviceId === mcpMountName(scope.serviceId)))
    if (!selected.length) throw new OpcError('MCP_SCOPE_MISMATCH', '请使用本轮 @ 选择的 MCP 服务和所属空间。')
    if (selected.length !== 1) throw new OpcError('MCP_SERVICE_REQUIRED', '本轮选择了多个 MCP 服务，请指定其中一个服务。')
    serviceId = selected[0].serviceId
    tenantId = selected[0].tenantId
  }
  if (!serviceId) throw new OpcError('MCP_SERVICE_REQUIRED', '请先 @ 选择 MCP 服务，或指定服务 ID。')
  if (tenantId && !captured.context.spaces.includes(tenantId)) throw new OpcError('SPACE_FORBIDDEN')
  if (!requireCatalog && !scopes.size && !alias(serviceId)) {
    return { serviceId, tenantId: tenantId || core.resolveMcpServiceTenant(serviceId), contextId: currentId }
  }

  const body = await core.listMcpServices()
  captured.assertCurrent()
  signal.throwIfAborted()
  const rows = (body.data as { services?: Record<string, unknown>[] } | undefined)?.services ?? []
  const services = rows.filter(service => typeof service.service_id === 'string' && typeof service.tenant_id === 'string' &&
    captured.context.spaces.includes(service.tenant_id) && (!tenantId || service.tenant_id === tenantId))
  const exact = services.filter(service => service.service_id === serviceId)
  const matches = exact.length || !alias(serviceId) ? exact : services.filter(service => mcpMountName(String(service.service_id)) === serviceId)
  if (!matches.length) throw new OpcError('MCP_SERVICE_NOT_FOUND', '当前空间找不到可用的 MCP 服务，请从 @ 菜单重新选择。')
  if (matches.length !== 1) throw new OpcError('MCP_SERVICE_REQUIRED', '有多个空间提供此 MCP 服务，请用 @ 选择对应的空间。')
  const service = matches[0]
  return { serviceId: String(service.service_id), tenantId: String(service.tenant_id), contextId: currentId, service }
}
