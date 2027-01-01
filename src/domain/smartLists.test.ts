import { describe, expect, it } from 'vitest'
import { countActive, DEFAULT_FILTER, filterTitle, selectView, type TaskFilter, type ViewScope } from './smartLists'
import { makeTask } from './testing'

const today = '2026-10-06'
const ctx = { today, inboxListId: 'inbox-list' }
const view = (patch: Partial<TaskFilter> = {}): ViewScope => ({ kind: 'tasks', filter: { ...DEFAULT_FILTER, ...patch } })
const inbox: ViewScope = { kind: 'inbox' }

const overdue = makeTask({ id: 'overdue', dueDate: '2026-10-05' })
const dueToday = makeTask({ id: 'today', dueDate: today })
const inSixDays = makeTask({ id: 'six', dueDate: '2026-10-12' })
const inSevenDays = makeTask({ id: 'seven', dueDate: '2026-10-13' })
const undatedInbox = makeTask({ id: 'inbox', listId: 'inbox-list' })
const waiting = makeTask({ id: 'waiting', status: 'waiting' })
const doneToday = makeTask({ id: 'doneToday', status: 'done', dueDate: '2026-10-01', completedAt: new Date(2026, 9, 6, 9) })
const doneEarlier = makeTask({ id: 'doneEarlier', status: 'done', dueDate: today, completedAt: new Date(2026, 9, 2) })
const all = [overdue, dueToday, inSixDays, inSevenDays, undatedInbox, waiting, doneToday, doneEarlier]

const ids = (scope: ViewScope) => {
  const { active, done } = selectView(all, scope, ctx)
  return { active: active.map((t) => t.id), done: done.map((t) => t.id) }
}

describe('selectView', () => {
  it('today includes overdue, done shows what was completed today', () => {
    expect(ids(view())).toEqual({ active: ['overdue', 'today'], done: ['doneToday'] })
  })

  it('next 7 days ends on day six', () => {
    expect(ids(view({ when: 'week' })).active).toEqual(['overdue', 'today', 'six'])
  })

  it('inbox is the system list', () => {
    expect(ids(inbox).active).toEqual(['inbox'])
  })

  it('overdue is strictly before today and has no done group', () => {
    expect(ids(view({ show: 'overdue' }))).toEqual({ active: ['overdue'], done: [] })
  })

  it('waiting tasks show only under «жду ответа»', () => {
    expect(ids(view({ show: 'waiting' })).active).toEqual(['waiting'])
    expect(ids(view({ when: 'all' })).active).not.toContain('waiting')
    expect(ids({ kind: 'list', listId: 'work' }).active).not.toContain('waiting')
  })

  it('a tag view collects tagged tasks across lists, without waiting ones', () => {
    const tagged = [
      makeTask({ id: 'a', listId: 'work', tags: ['x'] }),
      makeTask({ id: 'b', listId: 'home', tags: ['y', 'x'] }),
      makeTask({ id: 'c', tags: ['y'] }),
      makeTask({ id: 'w', status: 'waiting', tags: ['x'] }),
      makeTask({ id: 'd', status: 'done', tags: ['x'], completedAt: new Date(2026, 9, 1) }),
    ]
    const { active, done } = selectView(tagged, { kind: 'tag', tagId: 'x' }, ctx)
    expect(active.map((t) => t.id)).toEqual(['a', 'b'])
    expect(done.map((t) => t.id)).toEqual(['d'])
  })

  it('pulls undated subtasks in with a visible parent', () => {
    const parent = makeTask({ id: 'p', dueDate: today })
    const step = makeTask({ id: 's', parentId: 'p' })
    const doneStep = makeTask({ id: 'd', parentId: 'p', status: 'done', completedAt: new Date(2026, 8, 1) })
    const { active, done } = selectView([parent, step, doneStep], view(), ctx)
    expect(active.map((t) => t.id)).toEqual(['p', 's'])
    expect(done).toEqual([])
  })

  it('a period is in «Сегодня» from its first day, overdue only after its last', () => {
    const underWay = makeTask({ id: 'on', startDate: '2026-10-04', dueDate: '2026-10-09' })
    const ahead = makeTask({ id: 'ahead', startDate: '2026-10-08', dueDate: '2026-10-20' })
    expect(selectView([underWay, ahead], view(), ctx).active.map((t) => t.id)).toEqual(['on'])
    expect(selectView([underWay, ahead], view({ when: 'week' }), ctx).active.map((t) => t.id)).toEqual(['on', 'ahead'])
    expect(selectView([underWay, ahead], view({ show: 'overdue' }), ctx).active).toEqual([])
  })

  it('counts what the view shows, including pulled-in subtasks', () => {
    expect(countActive(all, view(), ctx)).toBe(2)
    const parent = makeTask({ id: 'p', dueDate: today })
    const step = makeTask({ id: 's', parentId: 'p' })
    expect(countActive([parent, step], view(), ctx)).toBe(2)
  })
})

describe('shared tasks in smart lists', () => {
  const viewer = { userId: 'me', personalSpaceId: 'personal' }
  const mine = makeTask({ id: 'mine', spaceId: 'personal', dueDate: today })
  const assigned = makeTask({ id: 'assigned', spaceId: 'shared', listId: 'studio', dueDate: today, assignedTo: 'me' })
  const theirs = makeTask({ id: 'theirs', spaceId: 'shared', listId: 'studio', dueDate: today, assignedTo: 'anna' })
  const nobodys = makeTask({ id: 'nobodys', spaceId: 'shared', listId: 'studio', dueDate: today })
  const tasks = [mine, assigned, theirs, nobodys]
  const shown = (scope: ViewScope) => selectView(tasks, scope, { ...ctx, viewer }).active.map((t) => t.id)

  it('take from shared lists only what is assigned to me', () => {
    expect(shown(view())).toEqual(['mine', 'assigned'])
    expect(shown(view({ when: 'all' }))).toEqual(['mine', 'assigned'])
  })

  it('the shared list itself shows everything', () => {
    expect(shown({ kind: 'list', listId: 'studio' })).toEqual(['assigned', 'theirs', 'nobodys'])
  })

  it('without anything shared nothing is filtered', () => {
    expect(selectView(tasks, view(), ctx).active.map((t) => t.id)).toEqual(['mine', 'assigned', 'theirs', 'nobodys'])
  })
})

describe('filters on «Сегодня»', () => {
  const viewer = { userId: 'me', personalSpaceId: 'personal' }
  const tasks = [
    makeTask({ id: 'work', spaceId: 'personal', listId: 'work', dueDate: today }),
    makeTask({ id: 'home', spaceId: 'personal', listId: 'home', dueDate: today }),
    makeTask({ id: 'anna', spaceId: 'shared', listId: 'studio', dueDate: today, assignedTo: 'anna' }),
  ]
  const shown = (patch: Partial<TaskFilter>) => selectView(tasks, view(patch), { ...ctx, viewer }).active.map((t) => t.id)

  it('narrow to chosen lists, and show everyone\'s shared tasks on request', () => {
    expect(shown({ lists: ['home'] })).toEqual(['home'])
    expect(shown({ who: 'everyone' })).toEqual(['work', 'home', 'anna'])
  })

  it('the title says what is shown', () => {
    expect(filterTitle(DEFAULT_FILTER)).toBe('Сегодня')
    expect(filterTitle({ ...DEFAULT_FILTER, when: 'week' })).toBe('7 дней')
    expect(filterTitle({ ...DEFAULT_FILTER, when: 'all', show: 'waiting' })).toBe('Жду ответа')
  })
})
