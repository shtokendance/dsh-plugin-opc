import { OpcIcon } from './branding.tsx'
import { getActiveClientLocale, translate } from './i18n.tsx'
import { knowledgeDraftReference, knowledgeReferenceTarget, serializeKnowledgeReference } from './knowledge-reference.ts'
import { mcpReferenceTarget, serializeMcpReference } from './mcp-reference.ts'
import { matchesMentionQuery } from './mention-search.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { InputTriggerServiceContract, InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { AuthState, OpcApi, Resource } from './api.ts'

export function registerMentions(ctx: Context, api: OpcApi) {
  let kbCache: { contextId: string; expiresAt: number; rows: Resource[] } | undefined
  const loadKnowledgeBases = async (ctxId: string): Promise<Resource[]> => {
    const now = Date.now()
    if (kbCache && kbCache.contextId === ctxId && now < kbCache.expiresAt) return kbCache.rows
    const parsed = JSON.parse(await api.listKnowledgeBases('')) as Resource[] | { items?: Resource[] }
    const rows: Resource[] = Array.isArray(parsed) ? parsed : (parsed.items ?? [])
    kbCache = { contextId: ctxId, expiresAt: now + 30_000, rows }
    return rows
  }
  const source: InputTriggerSource = {
    name: 'OPC 知识库', trigger: '@',
    async candidates(_session, { query, signal, quoted }) {
      if (quoted || signal.aborted) return []
      const state: AuthState = JSON.parse(await api.state())
      if (!state.context || state.knowledgeMentionScopeVersion !== 1) return []
      const term = query.replace(/^opc\s*/i, '').trim().toLowerCase()
      const allRows = await loadKnowledgeBases(state.context.contextId)
      const after: AuthState = JSON.parse(await api.state())
      if (signal.aborted || after.knowledgeMentionScopeVersion !== 1 || after.context?.contextId !== state.context.contextId) return []
      const multiSpace = state.context.spaces.length > 1
      const spaceNames = new Map((state.context.spacesDetail ?? []).map(space => [space.id, space.name]))
      return allRows.filter(row => row.knowledge_base_id && state.context!.spaces.includes(row.tenant_id)).flatMap(row => {
        const ownerId = row.source_tenant_id || row.tenant_id
        const isShared = ownerId !== row.tenant_id
        const ownerName = isShared ? row.source_tenant_name : row.tenant_name
        const ownerSpace = ownerName && ownerName !== ownerId ? ownerName : spaceNames.get(ownerId)
        const displayLabel = ownerSpace && ownerSpace !== ownerId && (multiSpace || isShared) ? `${row.name}（${ownerSpace}）` : row.name
        const searchName = ['opc', row.name, ownerSpace].filter(Boolean).join(' ')
        if (term && !matchesMentionQuery(searchName, term)) return []
        return [{
          name: searchName,
          label: displayLabel,
          section: translate(getActiveClientLocale(), 'common.module.knowledge'),
          icon: OpcIcon,
          value: `opc-kb:${state.context!.contextId}/${encodeURIComponent(row.tenant_id)}/${encodeURIComponent(row.knowledge_base_id!)}`,
        }]
      })
    },
    onPick({ candidate }) {
      if (!candidate.value) return
      const label = candidate.label ?? candidate.name
      return { insert: { source: source.name, label, ref: knowledgeDraftReference(candidate.value, label), clipboardText: candidate.value } }
    },
    codec: { clipboardText: knowledgeReferenceTarget, serialize: serializeKnowledgeReference },
  }
  const triggers = ctx.get('inputTriggers') as InputTriggerServiceContract
  ctx.effect(() => triggers.registerSource(source))
  type McpService = { service_id: string; tenant_id: string; tenant_name?: string; name?: string; description?: string }
  let mcpCache: { contextId: string; expiresAt: number; services: McpService[] } | undefined
  const loadMcpServices = async (ctxId: string): Promise<McpService[]> => {
    const now = Date.now()
    if (mcpCache && mcpCache.contextId === ctxId && now < mcpCache.expiresAt) return mcpCache.services
    const payload = JSON.parse(await api.listMcpServices()) as { data?: { services?: McpService[] }; services?: McpService[] }
    const services = payload.data?.services ?? payload.services ?? []
    mcpCache = { contextId: ctxId, expiresAt: now + 30_000, services }
    return services
  }
  const mcpSource: InputTriggerSource = {
    name: 'OPC MCP', trigger: '@',
    async candidates(_session, { query, signal, quoted }) {
      if (quoted || signal.aborted) return []
      const before: AuthState = JSON.parse(await api.state())
      const context = before.context
      if (signal.aborted || !before.signedIn || !context) return []
      const services = await loadMcpServices(context.contextId)
      if (signal.aborted) return []
      const after: AuthState = JSON.parse(await api.state())
      if (signal.aborted || !after.signedIn || after.context?.contextId !== context.contextId) return []
      const term = query.trim().replace(/^(?:opc(?:\s+mcp)?|mcp)(?=\s|$)\s*/iu, '').toLowerCase()
      const spaceNames = new Map(context.spacesDetail?.map(space => [space.id, space.name]))
      return services.flatMap(service => {
        if (!service.service_id || !context.spaces.includes(service.tenant_id)) return []
        const name = service.name || service.service_id
        const space = service.tenant_name || spaceNames.get(service.tenant_id) || service.tenant_id
        const search = [name, space, service.description].filter(Boolean).join(' ')
        if (term && !matchesMentionQuery(search, term)) return []
        return [{ name: search, label: `${name}（${space}）`, description: service.description,
          section: translate(getActiveClientLocale(), 'common.module.mcp'), icon: OpcIcon,
          value: `opc-mcp:${context.contextId}/${encodeURIComponent(service.tenant_id)}/${encodeURIComponent(service.service_id)}` }]
      })
    },
    onPick({ candidate }) {
      if (!candidate.value) return
      const label = candidate.label ?? candidate.name
      const ref = candidate.value + '#' + encodeURIComponent(label.toWellFormed())
      return { insert: { source: mcpSource.name, label, ref, clipboardText: candidate.value } }
    },
    codec: { clipboardText: mcpReferenceTarget, serialize: serializeMcpReference },
  }
  ctx.effect(() => triggers.registerSource(mcpSource))
}
