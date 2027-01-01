/** Longer comments are refused by the server; see supabase/005_comments.sql. */
export const COMMENT_MAX = 5000

interface Person {
  id: string
  name: string
}

export interface MentionRange {
  start: number
  end: number
  userId: string
}

const WORD_CHAR = /[\p{L}\p{N}_]/u

/**
 * Where people are named with «@Имя» in the text. Longer names win, so «@Анна Иванова»
 * isn't also read as «@Анна»; a name must end at a word boundary.
 */
export function findMentions(text: string, people: readonly Person[]): MentionRange[] {
  const byLength = people.filter((p) => p.name.trim()).sort((a, b) => b.name.length - a.name.length)
  const ranges: MentionRange[] = []
  const lower = text.toLowerCase()
  for (let i = lower.indexOf('@'); i !== -1; i = lower.indexOf('@', i + 1)) {
    if (i > 0 && WORD_CHAR.test(text[i - 1] ?? '')) continue
    const person = byLength.find((p) => {
      const name = p.name.toLowerCase()
      return lower.startsWith(name, i + 1) && !WORD_CHAR.test(text[i + 1 + name.length] ?? '')
    })
    if (!person) continue
    const end = i + 1 + person.name.length
    ranges.push({ start: i, end, userId: person.id })
    i = end - 1
  }
  return ranges
}

/** Whether the text names this person, the way the server checks it: the whole name after «@». */
export function namesIn(text: string, name: string): boolean {
  const t = text.toLowerCase()
  const n = `@${name.trim().toLowerCase()}`
  if (n.length < 2) return false
  for (let at = t.indexOf(n); at !== -1; at = t.indexOf(n, at + 1)) {
    if (!WORD_CHAR.test(t[at + n.length] ?? '')) return true
  }
  return false
}

/** Who the text names, each once. */
export function mentionedIds(text: string, people: readonly Person[]): string[] {
  return [...new Set(findMentions(text, people).map((m) => m.userId))]
}

/** The text cut into plain parts and named people, for showing. */
export function mentionSegments(text: string, people: readonly Person[]): { text: string; userId?: string }[] {
  const parts: { text: string; userId?: string }[] = []
  let at = 0
  for (const m of findMentions(text, people)) {
    if (m.start > at) parts.push({ text: text.slice(at, m.start) })
    parts.push({ text: text.slice(m.start, m.end), userId: m.userId })
    at = m.end
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}

/** A name being typed after «@» right before the caret: what to suggest. Null when there is none. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const start = before.lastIndexOf('@')
  if (start === -1 || (start > 0 && WORD_CHAR.test(before[start - 1] ?? ''))) return null
  const query = before.slice(start + 1)
  if (query.length > 30 || /[\n@]/.test(query)) return null
  return { start, query }
}

/** People whose name starts with what was typed after «@». */
export function mentionMatches<P extends Person>(query: string, people: readonly P[]): P[] {
  const q = query.toLowerCase()
  return people.filter((p) => p.name.toLowerCase().startsWith(q) || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)))
}

/** Replaces the typed «@запрос» with the full name; returns the text and where the caret goes. */
export function insertMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const inserted = `@${name} `
  return { text: text.slice(0, start) + inserted + text.slice(caret).replace(/^ /, ''), caret: start + inserted.length }
}
