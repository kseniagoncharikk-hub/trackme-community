import { describe, expect, it } from 'vitest'
import { parseBackup, toBackupFile, type BackupData } from './backup'
import { makeTask, TEST_OWNER } from './testing'
import type { Space, Task } from './types'

const target = { spaceId: 'here', userId: 'me', now: new Date(2026, 9, 6, 12) }
const space: Space = { id: 'there', name: 'Личное', type: 'personal', createdAt: new Date(2026, 0, 1), updatedAt: new Date(2026, 0, 1) }
const partner = { id: 'partner', name: 'Нина', color: '#5e5952', createdAt: new Date(2026, 0, 1), updatedAt: new Date(2026, 0, 1) }

const data: BackupData = {
  users: [partner],
  lists: [
    { id: 'in', name: 'Входящие', defaultView: 'list', order: -1, isInbox: true, ...TEST_OWNER },
    { id: 'work', name: 'Работа', defaultView: 'list', order: 0, folderId: 'f', columns: [{ id: 'todo', name: 'Идеи', home: true }, { id: 'done', name: 'Сдано' }], ...TEST_OWNER, createdBy: 'partner' },
  ],
  folders: [{ id: 'f', name: 'Проекты', order: 0, ...TEST_OWNER }],
  tags: [{ id: 'tag', name: 'срочно', ...TEST_OWNER }],
  tasks: [
    makeTask({ id: 'a', dueDate: '2026-10-06', dueTime: '15:00', tags: ['tag'], assignedTo: 'partner', completedAt: new Date(2026, 9, 6, 9), status: 'done', clearedAt: 1_791_300_000_000 }),
    makeTask({ id: 'c', columnId: 'todo', boardOrder: 1.5 }),
    makeTask({ id: 'b', parentId: 'a', timeLog: [{ start: new Date(2026, 9, 6, 10), end: new Date(2026, 9, 6, 10, 25) }] }),
  ],
}

const parse = (d: unknown) => parseBackup(JSON.stringify(d), target)
const rehome = <T extends { spaceId: string }>(rows: T[]) => rows.map((r) => ({ ...r, spaceId: 'here' }))

describe('parseBackup v2', () => {
  it('round-trips, revives dates and re-homes records to the target space', () => {
    const result = parse(toBackupFile(space, data, new Date()))
    expect(result).toEqual({
      ok: true,
      data: {
        users: data.users,
        lists: rehome(data.lists),
        folders: rehome(data.folders),
        tags: rehome(data.tags),
        tasks: rehome(data.tasks),
      },
    })
    if (result.ok) expect(result.data.tasks[0]?.updatedAt).toBeInstanceOf(Date)
  })

  it('rejects non-JSON and foreign files', () => {
    expect(parseBackup('{oops', target)).toEqual({ ok: false, error: 'Файл не похож на JSON.' })
    expect(parse({ tasks: [] })).toMatchObject({ ok: false, error: 'Файл: это не копия TrackMe.' })
  })

  it('names the broken record', () => {
    const file = toBackupFile(space, { ...data, tasks: [makeTask({ id: 'a' }), { ...makeTask(), priority: 7 } as unknown as Task] }, new Date())
    expect(parse(file)).toEqual({ ok: false, error: 'Задача №2: недопустимое значение поля priority.' })
  })

  it('rejects dangling references', () => {
    const file = (patch: Partial<Task>) => toBackupFile(space, { ...data, tasks: [makeTask(patch)] }, new Date())
    expect(parse(file({ listId: 'gone' }))).toEqual({ ok: false, error: 'Задача №1: ссылается на несуществующий список.' })
    expect(parse(file({ createdBy: 'stranger' }))).toEqual({ ok: false, error: 'Задача №1: автор не найден среди пользователей.' })
    expect(parse(file({ assignedTo: 'stranger' }))).toEqual({ ok: false, error: 'Задача №1: назначена несуществующему пользователю.' })
  })
})

describe('parseBackup v1', () => {
  const v1 = {
    format: 'trackme-backup',
    version: 1,
    exportedAt: '2026-10-01T10:00:00.000Z',
    lists: [{ id: 'inbox', name: 'Входящие', defaultView: 'list', order: -1 }],
    folders: [],
    tags: [{ id: 'tag', name: 'дом' }],
    tasks: [{ id: 't', title: 'x', notes: '', listId: 'inbox', status: 'active', priority: 0, tags: ['tag'], order: 0, createdAt: '2026-09-01T10:00:00.000Z' }],
  }

  it('fills ownership from the importing user and marks the fixed-id Inbox', () => {
    const result = parse(v1)
    if (!result.ok) throw new Error(result.error)
    const [task] = result.data.tasks
    const [inbox] = result.data.lists
    expect(task).toMatchObject({ spaceId: 'here', createdBy: 'me' })
    expect(task?.updatedAt).toEqual(new Date('2026-09-01T10:00:00.000Z'))
    expect(inbox).toMatchObject({ isInbox: true, createdAt: target.now, updatedAt: target.now })
    expect(result.data.tags[0]).toMatchObject({ spaceId: 'here', createdBy: 'me', createdAt: target.now })
  })
})
