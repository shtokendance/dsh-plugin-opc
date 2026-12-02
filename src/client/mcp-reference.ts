import type { UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'

export function mcpReferenceTarget(ref: string): string {
  return ref.split('#', 1)[0]
}

export async function serializeMcpReference(ref: string): Promise<string> {
  const target = mcpReferenceTarget(ref)
  const link = `[OPC MCP](${target})`
  if (target === ref) return link
  let label: string
  try { label = decodeURIComponent(ref.slice(target.length + 1)).replace(/\s+/gu, ' ').trim() }
  catch { return link }
  return label ? `@「${label.replace(/[\\[\]」]/gu, '\\$&')}」${link}` : link
}

export const mcpReferenceRule: UserTextRule<'opc-mcp-reference'> = {
  id: 'opc-mcp-reference',
  order: 5,
  match(text, from) {
    const references = /(?:@「((?:\\[\\[\]」]|[^\\\r\n」])*)」)?\[OPC MCP\]\(opc-mcp:[a-f0-9]{32}\/[^\s/()]+\/[^\s/()]+\)/gu
    references.lastIndex = from
    const match = references.exec(text)
    if (!match) return undefined
    const label = match[1]?.replace(/\\([\\[\]」])/gu, '$1') ?? 'OPC MCP'
    return { id: 'text', start: match.index, end: references.lastIndex, data: { text: match[0], display: '@' + label } }
  },
}
