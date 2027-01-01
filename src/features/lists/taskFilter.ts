import { DEFAULT_FILTER, type Show, type TaskFilter, type When, type Who } from '@/domain/smartLists'
import type { List } from '@/domain/types'
import { pluralRu } from '@/lib/plural'

/**
 * The filter lives in the address: «Сегодня» in the sidebar opens it clean, Back returns to the
 * filter before, and a filtered view can be bookmarked. Only what differs from the default is written.
 */
const WHEN: readonly When[] = ['today', 'week', 'all']
const SHOW: readonly Show[] = ['any', 'overdue', 'waiting']
const WHO: readonly Who[] = ['mine', 'everyone']

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  allowed.find((v) => v === value) ?? fallback

export function readFilter(params: URLSearchParams): TaskFilter {
  return {
    when: pick(params.get('when'), WHEN, DEFAULT_FILTER.when),
    show: pick(params.get('show'), SHOW, DEFAULT_FILTER.show),
    who: pick(params.get('who'), WHO, DEFAULT_FILTER.who),
    lists: params.get('in')?.split(',').filter(Boolean) ?? [],
  }
}

/** Writes the filter into `params`, keeping everything else there (the open task). */
export function writeFilter(params: URLSearchParams, filter: TaskFilter): URLSearchParams {
  const next = new URLSearchParams(params)
  const set = (key: string, value: string, fallback: string) => (value === fallback ? next.delete(key) : next.set(key, value))
  set('when', filter.when, DEFAULT_FILTER.when)
  set('show', filter.show, DEFAULT_FILTER.show)
  set('who', filter.who, DEFAULT_FILTER.who)
  set('in', filter.lists.join(','), '')
  return next
}

/** What the title doesn't say, for the meta line: which lists, and whether others' shared tasks are in. */
export function narrowedTo(filter: TaskFilter, lists: List[]): string | undefined {
  const n = filter.lists.length
  const one = n === 1 ? lists.find((l) => l.id === filter.lists[0])?.name : undefined
  const where = n === 0 ? null : one ? `в «${one}»` : `в ${n} ${pluralRu(n, ['списке', 'списках', 'списках'])}`
  return [where, filter.who === 'everyone' ? 'с чужими из общих' : null].filter(Boolean).join(', ') || undefined
}

/** The smart lists the sidebar had before, as filters of «Сегодня»: old links keep working. */
export const LEGACY_SMART: Record<string, string> = {
  next7: 'when=week',
  overdue: 'show=overdue',
  waiting: 'show=waiting',
  all: 'when=all',
  // «Мои» are my own tasks and those assigned to me: what this list showed, and more.
  assigned: 'when=all',
}
