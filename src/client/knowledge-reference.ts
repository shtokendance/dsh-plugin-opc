import type { UserTextRule } from '@deepseek-ai/dsh-client-ui-conversation/client'

const legacyLabel = 'OPC 知识库'

export function knowledgeDraftReference(target: string, label: string): string {
  return target + '#' + encodeURIComponent(label.toWellFormed())
}

export function knowledgeReferenceTarget(ref: string): string {
  return ref.split('#', 1)[0]
}

export async function serializeKnowledgeReference(ref: string): Promise<string> {
  const target = knowledgeReferenceTarget(ref)
  const link = `[${legacyLabel}](${target})`
  if (target === ref) return link
  let label: string
  try { label = decodeURIComponent(ref.slice(target.length + 1)) }
  catch { return link }
  label = label.replace(/\s+/gu, ' ').trim()
  // The original link remains intact so older hosts can still resolve the scope.
  return label ? `@「${label.replace(/[\\[\]」]/gu, '\\$&')}」${link}` : link
}

export const knowledgeReferenceRule: UserTextRule<'opc-knowledge-reference'> = {
  id: 'opc-knowledge-reference',
  order: 5, // Claim the complete OPC reference before generic @file matching.
  match(text, from) {
    const references = /(?:@「((?:\\[\\[\]」]|[^\\\r\n」])*)」)?\[OPC 知识库\]\(opc-kb:[a-f0-9]{32}\/[^\s/()]+(?:\/[^\s/()]+)?\)/gu
    references.lastIndex = from
    const match = references.exec(text)
    if (!match) return undefined
    const label = match[1]?.replace(/\\([\\[\]」])/gu, '$1') ?? legacyLabel
    return { id: 'text', start: match.index, end: references.lastIndex, data: { text: match[0], display: '@' + label } }
  },
}
