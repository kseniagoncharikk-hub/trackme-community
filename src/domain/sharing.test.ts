import { describe, expect, it } from 'vitest'
import { initials, relocate } from './sharing'
import { makeTask, TEST_OWNER } from './testing'
import type { Folder, List } from './types'

const folder = (patch: Partial<Folder>): Folder => ({ id: 'f', name: 'Папка', order: 0, ...TEST_OWNER, ...patch })
const list = (patch: Partial<List>): List => ({ id: 'l', name: 'Список', defaultView: 'list', order: 0, ...TEST_OWNER, ...patch })

describe('initials', () => {
  it('takes the first letters of two words', () => {
    expect(initials('Алиса Примерова')).toBe('АП')
    expect(initials('  анна ')).toBe('А')
    expect(initials('')).toBe('?')
  })
})

describe('relocate', () => {
  let n = 0
  const newId = () => `new${++n}`
  const now = new Date(2026, 9, 16)

  it('copies a folder with its subfolder, lists and tasks, keeping how they hang together', () => {
    n = 0
    const top = folder({ id: 'top', parentId: 'outer' })
    const sub = folder({ id: 'sub', parentId: 'top' })
    const a = list({ id: 'a', folderId: 'top' })
    const b = list({ id: 'b', folderId: 'sub' })
    const parent = makeTask({ id: 'p', listId: 'a', assignedTo: 'anna' })
    const child = makeTask({ id: 'c', listId: 'a', parentId: 'p' })
    const other = makeTask({ id: 'o', listId: 'b' })

    const moved = relocate(
      { folders: [top, sub], lists: [a, b], tasks: [parent, child, other] },
      { spaceId: 'shared', members: new Set(['me', 'anna']) },
      newId,
      now,
    )
    const id = (old: string) => moved.ids.get(old)

    expect(moved.folders.map((f) => [f.id, f.parentId])).toEqual([[id('top'), undefined], [id('sub'), id('top')]])
    expect(moved.lists.map((l) => [l.id, l.folderId])).toEqual([[id('a'), id('top')], [id('b'), id('sub')]])
    expect(moved.tasks.map((t) => [t.id, t.listId, t.parentId])).toEqual([
      [id('p'), id('a'), undefined],
      [id('c'), id('a'), id('p')],
      [id('o'), id('b'), undefined],
    ])
    expect([...moved.folders, ...moved.lists, ...moved.tasks].every((r) => r.spaceId === 'shared' && r.updatedAt === now)).toBe(true)
    // Shared spaces keep who does what.
    expect(moved.tasks[0]?.assignedTo).toBe('anna')
  })

  it('tasks moved on their own go to the given list; a personal space drops assignees', () => {
    const task = makeTask({ id: 't', listId: 'studio', assignedTo: 'me', timeLog: [{ start: now, end: now }] })
    const moved = relocate({ folders: [], lists: [], tasks: [task] }, { spaceId: 'personal', members: new Set(), listId: 'inbox' }, newId, now)
    expect(moved.tasks[0]).toMatchObject({ listId: 'inbox', spaceId: 'personal', timeLog: task.timeLog })
    expect(moved.tasks[0]?.assignedTo).toBeUndefined()
    expect(moved.tasks[0]?.id).not.toBe('t')
  })
})

describe('relocate between shared spaces', () => {
  it('keeps an assignee who is in the target space and drops one who is not', () => {
    const anna = makeTask({ id: 'k', assignedTo: 'anna' })
    const me = makeTask({ id: 'm', assignedTo: 'me' })
    const moved = relocate({ folders: [], lists: [], tasks: [anna, me] }, { spaceId: 'b', members: new Set(['me']), listId: 'lb' }, () => crypto.randomUUID(), new Date())
    expect(moved.tasks.map((t) => t.assignedTo)).toEqual([undefined, 'me'])
  })
})
