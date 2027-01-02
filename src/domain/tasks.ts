import { differenceInCalendarDays } from 'date-fns'
import { fromDateKey, type DateKey } from './date'
import { nextOrder } from './lists'
import type { OwnedKeys, Priority, Task } from './types'

export type TaskDraft = Omit<Task, 'id' | OwnedKeys>

export interface NewTaskInput {
  title: string
  listId: string
  parentId?: string
  dueDate?: DateKey
  dueTime?: string
  priority?: Priority
  tags?: string[]
  duration?: number
  /** Added on the board: into this column, at its end. */
  columnId?: string
}

/** Place on the board; tasks never moved there stand in the order they were added. */
export function boardPosition(task: Task): number {
  return task.boardOrder !== undefined && Number.isFinite(task.boardOrder) ? task.boardOrder : task.order
}

export function createTaskDraft(input: NewTaskInput, siblings: readonly Task[]): TaskDraft {
  const draft: TaskDraft = {
    title: input.title.trim(),
    notes: '',
    listId: input.listId,
    status: 'active',
    priority: input.priority ?? 0,
    tags: input.tags ?? [],
    order: nextOrder(siblings),
  }
  if (input.parentId) draft.parentId = input.parentId
  if (input.dueDate) draft.dueDate = input.dueDate
  if (input.dueDate && input.dueTime) draft.dueTime = input.dueTime
  if (input.duration) draft.duration = input.duration
  if (input.columnId) {
    draft.columnId = input.columnId
    draft.boardOrder = nextOrder(siblings.map((t) => ({ order: boardPosition(t) })))
  }
  return draft
}

/** `undefined` in a patch means "remove the field". */
export function completionPatch(task: Task, now: Date): Partial<Task> {
  if (task.status === 'done') return { status: 'active', completedAt: undefined }
  if (task.status === 'waiting') return { status: 'done', completedAt: now, waitingSince: undefined, waitingFor: undefined }
  return { status: 'done', completedAt: now }
}

/** Sends a task to «жду ответа» or brings it back to work; the wait starts now. */
export function waitingPatch(task: Task, now: Date): Partial<Task> {
  return task.status === 'waiting'
    ? { status: 'active', waitingSince: undefined, waitingFor: undefined }
    : { status: 'waiting', waitingSince: now, completedAt: undefined }
}

/** First day the task is on: the start of its period, or its date. */
export function firstDay(task: Task): DateKey | undefined {
  return task.startDate ?? task.dueDate
}

/** New date for a task; a period that would no longer end after its start is dropped. */
export function dueDatePatch(task: Task, dueDate: DateKey | undefined): Partial<Task> {
  if (!dueDate) return { dueDate: undefined, dueTime: undefined, startDate: undefined }
  return { dueDate, startDate: task.startDate && task.startDate < dueDate ? task.startDate : undefined }
}

/** Whole calendar days the task has been waiting; 0 on the day it was sent. */
export function waitingDays(task: Task, today: DateKey): number {
  if (!task.waitingSince) return 0
  return Math.max(0, differenceInCalendarDays(fromDateKey(today), task.waitingSince))
}

/**
 * Pulls `#тег` words out of a typed title: `купить #дом хлеб` → `купить хлеб` and `дом`.
 * A `#` glued to a word (`C#`) is part of the title.
 */
export function extractTags(text: string): { title: string; tags: string[] } {
  const tags: string[] = []
  const title = text
    .replace(/(^|\s)#([^\s#]+)/g, (_, space: string, name: string) => {
      if (!tags.some((t) => t.toLowerCase() === name.toLowerCase())) tags.push(name)
      return space
    })
    .replace(/\s+/g, ' ')
    .trim()
  return { title, tags }
}

/** Dated before undated; timed before all-day; then priority, then manual order. */
export function compareTasks(a: Task, b: Task): number {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1
    if (!b.dueDate) return -1
    return a.dueDate < b.dueDate ? -1 : 1
  }
  if (a.dueTime !== b.dueTime) {
    if (!a.dueTime) return 1
    if (!b.dueTime) return -1
    return a.dueTime < b.dueTime ? -1 : 1
  }
  if (a.priority !== b.priority) return b.priority - a.priority
  if (a.order !== b.order) return a.order - b.order
  return a.createdAt.getTime() - b.createdAt.getTime()
}

export function compareDone(a: Task, b: Task): number {
  return (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0)
}

export interface TaskNode {
  task: Task
  children: Task[]
}

/**
 * Puts subtasks under their parent when both are in `tasks`.
 * A subtask whose parent isn't there stands on its own.
 */
export function nestSubtasks(tasks: readonly Task[]): TaskNode[] {
  const ids = new Set(tasks.map((t) => t.id))
  const children = new Map<string, Task[]>()
  const roots: Task[] = []

  for (const task of tasks) {
    if (task.parentId && ids.has(task.parentId)) {
      const list = children.get(task.parentId) ?? []
      list.push(task)
      children.set(task.parentId, list)
    } else {
      roots.push(task)
    }
  }

  return roots.sort(compareTasks).map((task) => ({
    task,
    children: (children.get(task.id) ?? []).sort((a, b) => a.order - b.order),
  }))
}

export function subtaskProgress(
  all: readonly Task[],
  parentId: string,
): { done: number; total: number } {
  let done = 0
  let total = 0
  for (const task of all) {
    if (task.parentId !== parentId) continue
    total++
    if (task.status === 'done') done++
  }
  return { done, total }
}
