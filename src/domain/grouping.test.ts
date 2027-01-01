import { describe, expect, it } from 'vitest'
import { groupTasks } from './grouping'
import { makeTask } from './testing'

const ctx = { today: '2026-10-06', tagOrder: ['home', 'work'] }

describe('groupTasks', () => {
  it('groups by date in calendar order', () => {
    const tasks = [
      makeTask({ id: 'nodate' }),
      makeTask({ id: 'later', dueDate: '2026-11-01' }),
      makeTask({ id: 'tomorrow', dueDate: '2026-10-07' }),
      makeTask({ id: 'overdue', dueDate: '2026-09-30' }),
      makeTask({ id: 'today', dueDate: '2026-10-06' }),
      makeTask({ id: 'sat', dueDate: '2026-10-10' }),
    ]
    expect(groupTasks(tasks, 'date', ctx).map((g) => g.id)).toEqual([
      'overdue',
      'day:2026-10-06',
      'day:2026-10-07',
      'day:2026-10-10',
      'later',
      'nodate',
    ])
  })

  it('puts a period under way into today and one ahead on its first day', () => {
    const tasks = [
      makeTask({ id: 'on', startDate: '2026-10-01', dueDate: '2026-10-20' }),
      makeTask({ id: 'ahead', startDate: '2026-10-08', dueDate: '2026-10-20' }),
      makeTask({ id: 'past', startDate: '2026-09-01', dueDate: '2026-09-30' }),
    ]
    expect(groupTasks(tasks, 'date', ctx).map((g) => [g.id, g.nodes.map((n) => n.task.id)])).toEqual([
      ['overdue', ['past']],
      ['day:2026-10-06', ['on']],
      ['day:2026-10-08', ['ahead']],
    ])
  })

  it('keeps subtasks with the parent regardless of their own date', () => {
    const parent = makeTask({ id: 'p', dueDate: '2026-10-06' })
    const child = makeTask({ id: 'c', parentId: 'p', dueDate: '2026-12-01' })
    const groups = groupTasks([parent, child], 'date', ctx)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.nodes[0]?.children.map((t) => t.id)).toEqual(['c'])
  })

  it('groups by priority from high to none', () => {
    const tasks = [makeTask({ priority: 0 }), makeTask({ priority: 3 }), makeTask({ priority: 1 })]
    expect(groupTasks(tasks, 'priority', ctx).map((g) => g.id)).toEqual(['priority:3', 'priority:1', 'priority:0'])
  })

  it('groups by the first tag in display order', () => {
    const tasks = [makeTask({ tags: ['work', 'home'] }), makeTask({ tags: [] }), makeTask({ tags: ['work'] })]
    const groups = groupTasks(tasks, 'tag', ctx)
    expect(groups.map((g) => [g.id, g.nodes.length])).toEqual([
      ['tag:home', 1],
      ['tag:work', 1],
      ['notag', 1],
    ])
  })
})
