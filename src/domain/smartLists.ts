import { addDaysToKey, toDateKey, type DateKey } from './date'
import { isMine, type Viewer } from './sharing'
import { firstDay } from './tasks'
import type { GroupBy, Task } from './types'

/** «Сегодня» with its filters; the sidebar keeps only it, «Входящие» and the calendar. */
export type When = 'today' | 'week' | 'all'
/** `overdue` and `waiting` look past the period: they're a state, not a day. */
export type Show = 'any' | 'overdue' | 'waiting'
/** `mine`: my own tasks plus what is assigned to me in shared lists. */
export type Who = 'mine' | 'everyone'

export interface TaskFilter {
  when: When
  show: Show
  who: Who
  /** Only these lists; empty for all of them. */
  lists: readonly string[]
}

export const DEFAULT_FILTER: TaskFilter = { when: 'today', show: 'any', who: 'mine', lists: [] }

/** The screen's title says what it shows. */
export function filterTitle(filter: TaskFilter): string {
  if (filter.show === 'overdue') return 'Просрочено'
  if (filter.show === 'waiting') return 'Жду ответа'
  return filter.when === 'today' ? 'Сегодня' : filter.when === 'week' ? '7 дней' : 'Все задачи'
}

/** The smart list this filter used to be, so grouping chosen there still applies. */
function legacyId({ when, show }: TaskFilter): string {
  if (show !== 'any') return show
  return when === 'today' ? 'today' : when === 'week' ? 'next7' : 'all'
}

export type ViewScope =
  | { kind: 'tasks'; filter: TaskFilter }
  | { kind: 'inbox' }
  | { kind: 'list'; listId: string }
  | { kind: 'tag'; tagId: string }

/** Stable key for per-view preferences such as grouping. */
export function viewKey(scope: ViewScope): string {
  switch (scope.kind) {
    case 'tasks':
      return `smart:${legacyId(scope.filter)}`
    case 'inbox':
      return 'smart:inbox'
    case 'list':
      return `list:${scope.listId}`
    case 'tag':
      return `tag:${scope.tagId}`
  }
}

export interface ViewContext {
  today: DateKey
  /** Inbox of the current space. */
  inboxListId: string | undefined
  /** With shared lists: smart lists take shared tasks only when they're assigned to this person. */
  viewer?: Viewer
}

function startsBy(task: Task, day: DateKey): boolean {
  const first = firstDay(task)
  return !!first && first <= day
}

/** Someone else's shared tasks would crowd «Сегодня»; they stay in their own list. */
function inSmartLists(task: Task, { viewer }: ViewContext): boolean {
  return !viewer || isMine(task, viewer)
}

function byWho(task: Task, who: Who, viewer: Viewer | undefined): boolean {
  if (who === 'everyone') return true
  return !viewer || isMine(task, viewer)
}

function inFilter(task: Task, filter: TaskFilter, viewer: Viewer | undefined): boolean {
  return (filter.lists.length === 0 || filter.lists.includes(task.listId)) && byWho(task, filter.who, viewer)
}

function matchesActive(task: Task, scope: ViewScope, ctx: ViewContext): boolean {
  const { today, inboxListId, viewer } = ctx
  switch (scope.kind) {
    case 'list':
      return task.status === 'active' && task.listId === scope.listId
    case 'tag':
      return task.status === 'active' && task.tags.includes(scope.tagId)
    case 'inbox':
      return inSmartLists(task, ctx) && task.status === 'active' && task.listId === inboxListId
    case 'tasks': {
      const { filter } = scope
      if (!inFilter(task, filter, viewer)) return false
      if (filter.show === 'waiting') return task.status === 'waiting'
      if (task.status !== 'active') return false
      if (filter.show === 'overdue') return !!task.dueDate && task.dueDate < today
      // A period is on every day from its start.
      if (filter.when === 'today') return startsBy(task, today)
      if (filter.when === 'week') return startsBy(task, addDaysToKey(today, 6))
      return true
    }
  }
}

function matchesDone(task: Task, scope: ViewScope, ctx: ViewContext): boolean {
  const { today, inboxListId, viewer } = ctx
  if (task.status !== 'done') return false
  switch (scope.kind) {
    case 'list':
      return task.listId === scope.listId
    case 'tag':
      return task.tags.includes(scope.tagId)
    case 'inbox':
      return inSmartLists(task, ctx) && task.listId === inboxListId
    case 'tasks': {
      const { filter } = scope
      if (filter.show !== 'any' || !inFilter(task, filter, viewer)) return false
      return filter.when === 'all' || (!!task.completedAt && toDateKey(task.completedAt) === today)
    }
  }
}

export interface ViewSelection {
  active: Task[]
  done: Task[]
}

/**
 * Tasks shown in a view. Active subtasks follow a visible parent even when
 * they don't match on their own (e.g. an undated step of a task due today).
 */
export function selectView(tasks: readonly Task[], scope: ViewScope, ctx: ViewContext): ViewSelection {
  const active = tasks.filter((t) => matchesActive(t, scope, ctx))
  const shown = new Set(active.map((t) => t.id))
  for (const task of tasks) {
    if (task.status === 'active' && task.parentId && shown.has(task.parentId) && !shown.has(task.id)) {
      active.push(task)
      shown.add(task.id)
    }
  }
  return { active, done: tasks.filter((t) => matchesDone(t, scope, ctx)) }
}

/** Same number the view's header shows: subtasks pulled in with their parent count too. */
export function countActive(tasks: readonly Task[], scope: ViewScope, ctx: ViewContext): number {
  return selectView(tasks, scope, ctx).active.length
}

/** Inbox and waiting are mostly undated, so date groups would be noise there. */
export function defaultGroupBy(scope: ViewScope): GroupBy {
  if (scope.kind === 'inbox' || (scope.kind === 'tasks' && scope.filter.show === 'waiting')) return 'none'
  return 'date'
}
