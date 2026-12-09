import { pinyin } from 'pinyin-pro'

const pinyinCache = new Map<string, { full: string; initials: string }>()

function pinyinTokens(text: string): { full: string; initials: string } {
  const cached = pinyinCache.get(text)
  if (cached) return cached
  const full = pinyin(text, { toneType: 'none', type: 'array' }).join('').replace(/\s+/gu, '').toLowerCase()
  const initials = pinyin(text, { pattern: 'first', toneType: 'none', type: 'array' }).join('').replace(/\s+/gu, '').toLowerCase()
  const entry = { full, initials }
  if (pinyinCache.size > 500) pinyinCache.clear()
  pinyinCache.set(text, entry)
  return entry
}

export function matchesMentionQuery(text: string, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (text.toLowerCase().includes(q)) return true
  if (!/^[a-z0-9]+$/iu.test(q)) return false
  const tokens = pinyinTokens(text)
  return tokens.full.includes(q) || tokens.initials.includes(q)
}
