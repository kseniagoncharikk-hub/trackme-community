import { addDaysToKey, type DateKey } from './date'
import { firstDay, nestSubtasks, type TaskNode } from './tasks'
import type { GroupBy, Priority, Task } from './types'

export type GroupKey =
  | { kind: 'overdue' }
  | { kind: 'day'; date: DateKey }
  | { kind: 'later' }
  | { kind: 'nodate' }
  | { kind: 'priority'; priority: Priority }
  | { kind: 'tag'; tagId: string }
  | { kind: 'notag' }
  | { kind: 'all' }

export interface TaskGroup {
  id: string
  key: GroupKey
  nodes: TaskNode[]
}

interface GroupContext {
  today: DateKey
  /** Tag ids in display order; a task goes to the group of its first tag in this order. */
  tagOrder: readonly string[]
}

function keyFor(task: Task, by: GroupBy, ctx: GroupContext): GroupKey {
  switch (by) {
    case 'date': {
      const first = firstDay(task)
      if (!task.dueDate || !first) return { kind: 'nodate' }
      if (task.dueDate < ctx.today) return { kind: 'overdue' }
      // A period under way belongs to today; one ahead, to the day it starts.
      const day = first > ctx.today ? first : ctx.today
      const date = task.startDate ? day : task.dueDate
      if (date <= addDaysToKey(ctx.today, 6)) return { kind: 'day', date }
      return { kind: 'later' }
    }
    case 'priority':
      return { kind: 'priority', priority: task.priority }
    case 'tag': {
      const tagId = ctx.tagOrder.find((id) => task.tags.includes(id))
      return tagId ? { kind: 'tag', tagId } : { kind: 'notag' }
    }
    case 'none':
      return { kind: 'all' }
  }
}

function idOf(key: GroupKey): string {
  switch (key.kind) {
    case 'day':
      return `day:${key.date}`
    case 'priority':
      return `priority:${key.priority}`
    case 'tag':
      return `tag:${key.tagId}`
    default:
      return key.kind
  }
}

function rank(key: GroupKey, ctx: GroupContext): number {
  switch (key.kind) {
    case 'overdue':
      return 0
    case 'day':
      // Days within the week sort by date; keys are YYYY-MM-DD so this is chronological.
      return 1 + Number(key.date.replaceAll('-', '')) / 1e9
    case 'later':
      return 2
    case 'nodate':
      return 3
    case 'priority':
      return 3 - key.priority
    case 'tag':
      return ctx.tagOrder.indexOf(key.tagId)
    case 'notag':
      return ctx.tagOrder.length
    case 'all':
      return 0
  }
}

/** Subtasks travel with their parent, whatever their own date or priority. */
export function groupTasks(tasks: readonly Task[], by: GroupBy, ctx: GroupContext): TaskGroup[] {
  const groups = new Map<string, TaskGroup>()
  for (const node of nestSubtasks(tasks)) {
    const key = keyFor(node.task, by, ctx)
    const id = idOf(key)
    const group = groups.get(id) ?? { id, key, nodes: [] }
    group.nodes.push(node)
    groups.set(id, group)
  }
  return [...groups.values()].sort((a, b) => rank(a.key, ctx) - rank(b.key, ctx))
}
