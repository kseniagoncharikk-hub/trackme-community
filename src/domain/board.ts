import { boardPosition, compareDone } from './tasks'
import type { BoardColumn, List, Task } from './types'

/** The column of completed tasks: every board has it, and a task is in it exactly when it's done. */
export const DONE_COLUMN = 'done'

/** The board of a list whose columns nobody has changed; nothing is stored until someone does. */
export const DEFAULT_COLUMNS: readonly BoardColumn[] = [
  { id: 'todo', name: 'К выполнению' },
  { id: 'doing', name: 'В работе' },
  { id: DONE_COLUMN, name: 'Готово' },
]

export const MAX_COLUMN_NAME = 60

const isColumn = (v: unknown): v is BoardColumn => {
  if (typeof v !== 'object' || v === null) return false
  const { id, name } = v as Record<string, unknown>
  return typeof id === 'string' && id !== '' && typeof name === 'string'
}

/** Columns of a list. They come from other people's devices too, so a broken set falls back to the default one. */
export function columnsOf(list: Pick<List, 'columns'>): readonly BoardColumn[] {
  const stored: unknown = list.columns
  if (!Array.isArray(stored)) return DEFAULT_COLUMNS
  const seen = new Set<string>()
  const columns = stored.filter((c): c is BoardColumn => {
    if (!isColumn(c) || seen.has(c.id)) return false
    seen.add(c.id)
    return true
  })
  // Without an open column and the done one there is nowhere to put tasks.
  return seen.has(DONE_COLUMN) && columns.length > 1 ? columns : DEFAULT_COLUMNS
}

/** The task's column. One that no longer exists, or none at all, means the first open column. */
export function columnOf(task: Task, columns: readonly BoardColumn[]): string {
  if (task.status === 'done') return DONE_COLUMN
  const open = columns.filter((c) => c.id !== DONE_COLUMN)
  return (open.find((c) => c.id === task.columnId) ?? open[0])?.id ?? DONE_COLUMN
}

function compareOnBoard(a: Task, b: Task): number {
  return boardPosition(a) - boardPosition(b) || a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1)
}

/** Cards of a list by column. Subtasks aren't cards: they show as progress on their parent. */
export function boardCards(tasks: readonly Task[], listId: string, columns: readonly BoardColumn[]): Map<string, Task[]> {
  const inList = tasks.filter((t) => t.listId === listId)
  const ids = new Set(inList.map((t) => t.id))
  const cards = new Map<string, Task[]>(columns.map((c) => [c.id, []]))
  for (const task of inList) {
    if (task.parentId && ids.has(task.parentId)) continue
    cards.get(columnOf(task, columns))?.push(task)
  }
  for (const [id, column] of cards) column.sort(id === DONE_COLUMN ? compareDone : compareOnBoard)
  return cards
}

/**
 * New positions that put `id` before `beforeId` (null for the end) among `column`.
 * Normally only the moved card changes; the whole column is renumbered when two
 * neighbours leave no number between them.
 */
export function placeCard(column: readonly Task[], id: string, beforeId: string | null): Map<string, number> {
  const rest = column.filter((t) => t.id !== id)
  const found = beforeId === null ? -1 : rest.findIndex((t) => t.id === beforeId)
  const at = found < 0 ? rest.length : found
  const prev = rest[at - 1]
  const next = rest[at]
  if (!prev && !next) return new Map([[id, 0]])
  if (!next) return new Map([[id, boardPosition(prev as Task) + 1]])
  if (!prev) return new Map([[id, boardPosition(next) - 1]])
  const [low, high] = [boardPosition(prev), boardPosition(next)]
  const middle = (low + high) / 2
  if (low < middle && middle < high) return new Map([[id, middle]])
  const order = [...rest.slice(0, at).map((t) => t.id), id, ...rest.slice(at).map((t) => t.id)]
  return new Map(order.map((taskId, i) => [taskId, i]))
}

const cleanName = (name: string) => name.trim().slice(0, MAX_COLUMN_NAME)

export function renameColumn(columns: readonly BoardColumn[], id: string, name: string): BoardColumn[] {
  const clean = cleanName(name)
  return columns.map((c) => (c.id === id && clean ? { ...c, name: clean } : c))
}

/** A new column goes right before the done one. */
export function addColumn(columns: readonly BoardColumn[], column: BoardColumn): BoardColumn[] {
  const at = columns.findIndex((c) => c.id === DONE_COLUMN)
  return [...columns.slice(0, at), { ...column, name: cleanName(column.name) }, ...columns.slice(at)]
}

export function shiftColumn(columns: readonly BoardColumn[], id: string, by: -1 | 1): BoardColumn[] {
  const from = columns.findIndex((c) => c.id === id)
  const next = [...columns]
  const [column] = next.splice(from, 1)
  if (from < 0 || !column || from + by < 0 || from + by > next.length) return [...columns]
  next.splice(from + by, 0, column)
  return next
}

/** The done column stays, and so does the last open one. */
export function canRemoveColumn(columns: readonly BoardColumn[], id: string): boolean {
  return id !== DONE_COLUMN && columns.length > 2
}

/** Tasks of the removed column aren't touched: `columnOf` puts them into the first one. */
export function removeColumn(columns: readonly BoardColumn[], id: string): BoardColumn[] {
  return canRemoveColumn(columns, id) ? columns.filter((c) => c.id !== id) : [...columns]
}
