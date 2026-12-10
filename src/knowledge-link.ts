export interface KnowledgeReferenceTarget {
  knowledgeId: string
  tenantId?: string
  knowledgeBaseId?: string
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

export function buildKnowledgeReferenceUrl(fields: {
  knowledge_id?: unknown
  tenant_id?: unknown
  source_tenant?: unknown
  knowledge_base_id?: unknown
}): string | undefined {
  const knowledgeId = nonEmptyString(fields.knowledge_id)
  if (!knowledgeId) return undefined
  const params = new URLSearchParams({ knowledge_id: knowledgeId })
  const tenantId = nonEmptyString(fields.tenant_id) ?? nonEmptyString(fields.source_tenant)
  if (tenantId) params.set('tenant', tenantId)
  const knowledgeBaseId = nonEmptyString(fields.knowledge_base_id)
  if (knowledgeBaseId) params.set('knowledge_base_id', knowledgeBaseId)
  return `workopc://knowledge?${params.toString()}`
}

export function parseWorkopcKnowledgeLink(url: string): KnowledgeReferenceTarget | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'workopc:' || parsed.hostname !== 'knowledge') return undefined
  const knowledgeId = nonEmptyString(parsed.searchParams.get('knowledge_id'))
  if (!knowledgeId) return undefined
  const tenantId = nonEmptyString(parsed.searchParams.get('tenant'))
  const knowledgeBaseId = nonEmptyString(parsed.searchParams.get('knowledge_base_id'))
  return {
    knowledgeId,
    ...(tenantId ? { tenantId } : {}),
    ...(knowledgeBaseId ? { knowledgeBaseId } : {}),
  }
}

export function attachKnowledgeSearchReferenceUrls(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload
  const record = payload as Record<string, unknown>
  if (!Array.isArray(record.results)) return payload
  return {
    ...record,
    results: record.results.map((hit) => {
      if (!hit || typeof hit !== 'object' || Array.isArray(hit)) return hit
      const hitRecord = hit as Record<string, unknown>
      const referenceUrl = buildKnowledgeReferenceUrl(hitRecord)
      return referenceUrl ? { ...hitRecord, reference_url: referenceUrl } : hit
    }),
  }
}

export function attachKnowledgeReadReferenceUrl(
  payload: unknown,
  fallbackKnowledgeId?: string,
  fallbackTenantId?: string,
): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload
  const record = payload as Record<string, unknown>
  const data = record.data && typeof record.data === 'object' && !Array.isArray(record.data)
    ? record.data as Record<string, unknown>
    : undefined
  const referenceUrl = buildKnowledgeReferenceUrl({
    knowledge_id: record.knowledge_id ?? fallbackKnowledgeId,
    tenant_id: record.tenant_id ?? fallbackTenantId,
    source_tenant: record.source_tenant,
    knowledge_base_id: data?.knowledge_base_id,
  })
  return referenceUrl ? { ...record, reference_url: referenceUrl } : payload
}
