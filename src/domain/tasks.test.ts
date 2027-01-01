import { describe, expect, it } from 'vitest'
import {
  compareTasks,
  completionPatch,
  createTaskDraft,
  dueDatePatch,
  extractTags,
  nestSubtasks,
  subtaskProgress,
  waitingDays,
  waitingPatch,
} from './tasks'
import { makeTask } from './testing'

describe('createTaskDraft', () => {
  it('fills defaults and puts the task after its siblings', () => {
    const draft = createTaskDraft({ title: '  Купить хлеб ', listId: 'home' }, [makeTask({ order: 4 })])
    expect(draft).toMatchObject({ title: 'Купить хлеб', status: 'active', priority: 0, tags: [], order: 5 })
    expect('dueDate' in draft).toBe(false)
    expect('createdAt' in draft).toBe(false)
  })

  it('drops a time without a date', () => {
    const draft = createTaskDraft({ title: 'x', listId: 'a', dueTime: '10:00' }, [])
    expect(draft.dueTime).toBeUndefined()
  })
})

describe('completionPatch', () => {
  it('toggles status and completion time', () => {
    const now = new Date(2026, 9, 6, 12)
    expect(completionPatch(makeTask(), now)).toEqual({ status: 'done', completedAt: now })
    expect(completionPatch(makeTask({ status: 'done', completedAt: now }), now)).toEqual({
      status: 'active',
      completedAt: undefined,
    })
  })
})

describe('waiting', () => {
  const now = new Date(2026, 9, 6, 12)

  it('sends a task to waiting and back, forgetting who it waited for', () => {
    expect(waitingPatch(makeTask(), now)).toEqual({ status: 'waiting', waitingSince: now, completedAt: undefined })
    expect(waitingPatch(makeTask({ status: 'waiting', waitingSince: now, waitingFor: 'Анна' }), now)).toEqual({
      status: 'active',
      waitingSince: undefined,
      waitingFor: undefined,
    })
  })

  it('completing a waiting task ends the wait', () => {
    const patch = completionPatch(makeTask({ status: 'waiting', waitingSince: now }), now)
    expect(patch).toEqual({ status: 'done', completedAt: now, waitingSince: undefined, waitingFor: undefined })
  })

  it('counts calendar days, not 24-hour spans', () => {
    const task = makeTask({ status: 'waiting', waitingSince: new Date(2026, 9, 2, 23, 50) })
    expect(waitingDays(task, '2026-10-02')).toBe(0)
    expect(waitingDays(task, '2026-10-06')).toBe(4)
  })
})

describe('extractTags', () => {
  it('takes #words out of the title', () => {
    expect(extractTags('купить #дом хлеб #Срочно')).toEqual({ title: 'купить хлеб', tags: ['дом', 'Срочно'] })
  })

  it('keeps a # glued to a word and drops repeats', () => {
    expect(extractTags('учить C# #учёба #Учёба')).toEqual({ title: 'учить C#', tags: ['учёба'] })
  })

  it('leaves an empty title when there are only tags', () => {
    expect(extractTags('#дом')).toEqual({ title: '', tags: ['дом'] })
  })
})

describe('compareTasks', () => {
  it('orders by date, then time, then priority', () => {
    const undated = makeTask({ title: 'undated' })
    const lateHigh = makeTask({ title: 'late', dueDate: '2026-10-08', priority: 3 })
    const allDay = makeTask({ title: 'allday', dueDate: '2026-10-06' })
    const timed = makeTask({ title: 'timed', dueDate: '2026-10-06', dueTime: '09:00' })
    const high = makeTask({ title: 'high', dueDate: '2026-10-06', priority: 3 })
    const sorted = [undated, lateHigh, allDay, timed, high].sort(compareTasks).map((t) => t.title)
    expect(sorted).toEqual(['timed', 'high', 'allday', 'late', 'undated'])
  })
})

describe('nestSubtasks', () => {
  it('nests children under a present parent and orphans stand alone', () => {
    const parent = makeTask({ id: 'p' })
    const child = makeTask({ id: 'c', parentId: 'p' })
    const orphan = makeTask({ id: 'o', parentId: 'missing' })
    const nodes = nestSubtasks([child, parent, orphan])
    expect(nodes.map((n) => n.task.id)).toEqual(['p', 'o'])
    expect(nodes[0]?.children.map((t) => t.id)).toEqual(['c'])
  })

  it('counts subtask progress', () => {
    const all = [makeTask({ parentId: 'p' }), makeTask({ parentId: 'p', status: 'done' }), makeTask()]
    expect(subtaskProgress(all, 'p')).toEqual({ done: 1, total: 2 })
  })
})

describe('dueDatePatch', () => {
  const period = makeTask({ startDate: '2026-10-05', dueDate: '2026-10-09', dueTime: '15:00' })

  it('keeps the period while the date stays after its start', () => {
    expect(dueDatePatch(period, '2026-10-12')).toEqual({ dueDate: '2026-10-12', startDate: '2026-10-05' })
  })

  it('drops the period when the date moves to or before its start', () => {
    expect(dueDatePatch(period, '2026-10-05')).toEqual({ dueDate: '2026-10-05', startDate: undefined })
  })

  it('clearing the date clears the time and the period', () => {
    expect(dueDatePatch(period, undefined)).toEqual({ dueDate: undefined, dueTime: undefined, startDate: undefined })
  })
})
