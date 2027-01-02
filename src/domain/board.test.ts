import { describe, expect, it } from 'vitest'
import {
  addColumn,
  boardCards,
  clearMark,
  columnOf,
  columnsOf,
  DEFAULT_COLUMNS,
  DONE_COLUMN,
  isCleared,
  moveColumn,
  placeCard,
  removeColumn,
  renameColumn,
} from './board'
import { createTaskDraft } from './tasks'
import { makeTask } from './testing'
import type { BoardColumn, Task } from './types'

const wait: BoardColumn = { id: 'wait', name: 'Ждём ОС' }
const four = addColumn(DEFAULT_COLUMNS, wait)
const ids = (columns: readonly { id: string }[]) => columns.map((c) => c.id)
const column = (tasks: Task[], id: string, columns = four) => ids(boardCards(tasks, 'work', columns).get(id) ?? [])

/** Applies a placement the way the store does and returns the column's new order. */
function place(tasks: Task[], id: string, beforeId: string | null) {
  const positions = placeCard(tasks, id, beforeId)
  const moved = tasks.map((t) => ({ ...t, columnId: 'doing', boardOrder: positions.get(t.id) ?? t.boardOrder }) as Task)
  return { order: column(moved, 'doing'), changed: positions.size }
}

describe('columnsOf', () => {
  it('a list nobody changed has the default columns', () => {
    expect(columnsOf({})).toBe(DEFAULT_COLUMNS)
  })

  it('falls back when the stored set is broken', () => {
    const broken = (columns: unknown) => columnsOf({ columns: columns as BoardColumn[] })
    expect(broken('x')).toBe(DEFAULT_COLUMNS)
    expect(broken([])).toBe(DEFAULT_COLUMNS)
    expect(broken([wait])).toBe(DEFAULT_COLUMNS)
    expect(broken([{ id: DONE_COLUMN, name: 'Готово' }])).toBe(DEFAULT_COLUMNS)
  })

  it('drops invalid and repeated columns', () => {
    const done = { id: DONE_COLUMN, name: 'Готово' }
    expect(columnsOf({ columns: [wait, null, { id: 1 }, { ...wait, name: 'Ещё раз' }, done] as BoardColumn[] })).toEqual([wait, done])
  })
})

describe('columnOf', () => {
  it('old tasks stand in the first column, done ones in the done column', () => {
    expect(columnOf(makeTask(), four)).toBe('todo')
    expect(columnOf(makeTask({ status: 'waiting' }), four)).toBe('todo')
    expect(columnOf(makeTask({ status: 'done', columnId: 'wait' }), four)).toBe(DONE_COLUMN)
  })

  it('an open task never stands in the done column, even when it says so', () => {
    expect(columnOf(makeTask({ columnId: DONE_COLUMN }), four)).toBe('todo')
  })

  it('tasks of a removed column go to the first one', () => {
    expect(columnOf(makeTask({ columnId: 'wait' }), removeColumn(four, 'wait'))).toBe('todo')
  })

  it('the first open column counts when the done one is first', () => {
    expect(columnOf(makeTask(), moveColumn(DEFAULT_COLUMNS, DONE_COLUMN, 0))).toBe('todo')
  })
})

describe('boardCards', () => {
  it('shows every task of the list once; subtasks stay with their parent', () => {
    const tasks = [
      makeTask({ id: 'a' }),
      makeTask({ id: 'step', parentId: 'a' }),
      makeTask({ id: 'lost', parentId: 'gone' }),
      makeTask({ id: 'b', columnId: 'wait', status: 'waiting' }),
      makeTask({ id: 'other', listId: 'home' }),
    ]
    expect(column(tasks, 'todo')).toEqual(['a', 'lost'])
    expect(column(tasks, 'wait')).toEqual(['b'])
  })

  it('the latest done card comes first', () => {
    const done = (id: string, day: number) => makeTask({ id, status: 'done', completedAt: new Date(2026, 9, day) })
    expect(column([done('old', 1), done('new', 5)], DONE_COLUMN)).toEqual(['new', 'old'])
  })

  it('a card added on the board goes to the end of its column', () => {
    const tasks = [makeTask({ id: 'a', columnId: 'doing', boardOrder: 7, order: 0 })]
    const draft = createTaskDraft({ title: 'Новая', listId: 'work', columnId: 'doing' }, tasks)
    expect(column([...tasks, makeTask({ ...draft, id: 'new' })], 'doing')).toEqual(['a', 'new'])
  })
})

describe('placeCard', () => {
  const cards = ['a', 'b', 'c'].map((id, order) => makeTask({ id, order }))

  it('puts a card before another, or at the end', () => {
    expect(place(cards, 'c', 'b')).toEqual({ order: ['a', 'c', 'b'], changed: 1 })
    expect(place(cards, 'c', 'a')).toEqual({ order: ['c', 'a', 'b'], changed: 1 })
    expect(place(cards, 'a', null)).toEqual({ order: ['b', 'c', 'a'], changed: 1 })
  })

  it('a card from another column, and into an empty one', () => {
    const added = [...cards, makeTask({ id: 'x', order: 99 })]
    expect(place(added, 'x', 'b').order).toEqual(['a', 'x', 'b', 'c'])
    expect(placeCard([], 'x', null)).toEqual(new Map([['x', 0]]))
  })

  it('renumbers the column when neighbours share a position', () => {
    const same = ['a', 'b', 'c'].map((id) => makeTask({ id, order: 0 }))
    expect(place(same, 'c', 'b')).toEqual({ order: ['a', 'c', 'b'], changed: 3 })
  })
})

describe('changing columns', () => {
  it('adds before the done one and renames', () => {
    expect(ids(four)).toEqual(['todo', 'doing', 'wait', DONE_COLUMN])
    expect(renameColumn(four, 'wait', '  У клиента ')[2]).toEqual({ id: 'wait', name: 'У клиента' })
    expect(renameColumn(four, 'wait', '   ')).toEqual(four)
  })

  it('shifts within the board only', () => {
    expect(ids(moveColumn(four, 'wait', 1))).toEqual(['todo', 'wait', 'doing', DONE_COLUMN])
    expect(ids(moveColumn(four, 'todo', 2))).toEqual(['doing', 'wait', 'todo', DONE_COLUMN])
    expect(ids(moveColumn(four, DONE_COLUMN, 9))).toEqual(ids(four))
    expect(ids(moveColumn(four, 'todo', -1))).toEqual(ids(four))
  })

  it('leaves cards where they are when columns change places', () => {
    const loose = makeTask()
    const wasAt = (columns: readonly BoardColumn[]) => columnOf(loose, columns)
    expect(wasAt(moveColumn(four, 'todo', 2))).toBe('todo')
    const noTodo = removeColumn(four, 'todo')
    expect(wasAt(noTodo)).toBe('doing')
    expect(wasAt(moveColumn(noTodo, 'doing', 2))).toBe('doing')
    const doneFirst = moveColumn(noTodo, DONE_COLUMN, 0)
    expect(wasAt(addColumn(doneFirst, { id: 'new', name: 'Новая' }))).toBe('doing')
    // Boards changed before the home column was written down.
    const old = noTodo.map(({ id, name }) => ({ id, name }))
    expect(wasAt(moveColumn(old, 'wait', 0))).toBe('doing')
  })

  it('keeps the done column and the last open one', () => {
    expect(ids(removeColumn(four, DONE_COLUMN))).toEqual(ids(four))
    const two = removeColumn(DEFAULT_COLUMNS, 'doing')
    expect(ids(removeColumn(two, 'todo'))).toEqual(['todo', DONE_COLUMN])
  })
})

describe('clearing the done column', () => {
  const at = (hour: number) => new Date(2027, 0, 2, hour)

  it('hides what was done before, until the task is done again', () => {
    const task = makeTask({ status: 'done', completedAt: at(10), clearedAt: at(12).getTime() })
    expect(isCleared(task)).toBe(true)
    expect(isCleared({ ...task, status: 'active', completedAt: undefined })).toBe(false)
    expect(isCleared({ ...task, completedAt: at(13) })).toBe(false)
    expect(isCleared({ ...task, clearedAt: undefined })).toBe(false)
  })

  it('clears a task completed by a clock that runs ahead', () => {
    const ahead = makeTask({ status: 'done', completedAt: at(15) })
    expect(isCleared({ ...ahead, clearedAt: clearMark([ahead], at(12)) })).toBe(true)
  })
})
