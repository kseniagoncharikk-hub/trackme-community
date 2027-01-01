import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { createRepositories } from '../index'
import { TrackMeDB } from './db'

/** The schema exactly as shipped in v1 and v2, before spaces existed. */
class LegacyDB extends Dexie {
  constructor(name: string) {
    super(name)
    this.version(1).stores({
      tasks: 'id, listId, parentId, status, dueDate, completedAt',
      lists: 'id, folderId, parentId',
      folders: 'id, parentId',
      tags: 'id, name',
    })
    this.version(2).stores({
      tasks: 'id, listId, parentId, status, dueDate, completedAt, *tags',
      lists: 'id, folderId',
      settings: 'key',
    })
  }
}

let dbCount = 0
const opened: Dexie[] = []
const freshName = () => `test-${++dbCount}`
const track = <T extends Dexie>(db: T) => (opened.push(db), db)

afterEach(async () => {
  for (const db of opened.splice(0)) {
    db.close()
    await Dexie.delete(db.name)
  }
})

const taskCreatedAt = new Date('2026-09-01T10:00:00.000Z')

async function seedLegacy(name: string) {
  const legacy = new LegacyDB(name)
  await legacy.open()
  await legacy.table('lists').bulkAdd([
    { id: 'inbox', name: 'Входящие', defaultView: 'list', order: -1 },
    { id: 'work', name: 'Работа', defaultView: 'list', order: 0, folderId: 'f' },
  ])
  await legacy.table('folders').add({ id: 'f', name: 'Проекты', order: 0 })
  await legacy.table('tags').add({ id: 'tag', name: 'дом' })
  await legacy.table('tasks').bulkAdd([
    { id: 'a', title: 'Купить корм', notes: '', listId: 'inbox', status: 'active', priority: 0, tags: ['tag'], order: 0, createdAt: taskCreatedAt },
    { id: 'b', title: 'Отчёт', notes: '', listId: 'work', status: 'done', priority: 3, tags: [], order: 1, createdAt: taskCreatedAt, completedAt: taskCreatedAt },
  ])
  await legacy.table('settings').put({ key: 'app', value: { soundEnabled: false } })
  legacy.close()
}

describe('migration to v3', () => {
  it('moves every record into a default personal space owned by a default user', async () => {
    const name = freshName()
    await seedLegacy(name)
    const before = new Date()

    const db = track(new TrackMeDB(name))
    await db.open()

    expect(db.verno).toBe(7)
    const spaces = await db.spaces.toArray()
    const users = await db.users.toArray()
    expect(spaces).toHaveLength(1)
    expect(users).toHaveLength(1)
    const [space] = spaces
    const [user] = users
    expect(space).toMatchObject({ type: 'personal', name: 'Личное' })
    expect(await db.getMeta('session')).toEqual({ key: 'session', spaceId: space?.id, userId: user?.id })

    const owned = { spaceId: space?.id, createdBy: user?.id }
    for (const task of await db.tasks.toArray()) {
      expect(task).toMatchObject(owned)
      expect(task.createdAt).toEqual(taskCreatedAt)
      expect(task.updatedAt).toEqual(taskCreatedAt)
    }
    for (const row of [...(await db.lists.toArray()), ...(await db.folders.toArray()), ...(await db.tags.toArray())]) {
      expect(row).toMatchObject(owned)
      expect(row.createdAt.getTime()).toBeGreaterThanOrEqual(before.getTime())
      expect(row.updatedAt).toEqual(row.createdAt)
    }

    expect((await db.lists.get('inbox'))?.isInbox).toBe(true)
    expect((await db.lists.get('work'))?.isInbox).toBeUndefined()
    expect(await db.tasks.where('spaceId').equals(space?.id ?? '').count()).toBe(2)
    expect(await db.settings.get('app')).toEqual({ key: 'app', value: { soundEnabled: false } })
  })

  it('keeps working through repositories: same session, same Inbox, no duplicates', async () => {
    const name = freshName()
    await seedLegacy(name)
    const migrated = track(new TrackMeDB(name))
    await migrated.open()
    const meta = await migrated.getMeta('session')
    migrated.close()

    const repos = createRepositories(() => ({ spaceId: meta?.spaceId ?? '', userId: meta?.userId ?? '' }), { dbName: name })
    const session = await repos.session.ensureLocal()
    expect(session.space.id).toBe(meta?.spaceId)

    const inbox = await repos.lists.ensureInbox()
    expect(inbox.id).toBe('inbox')
    expect((await repos.lists.getAll()).filter((l) => l.isInbox)).toHaveLength(1)
    track(new TrackMeDB(name))
  })
})

describe('space-scoped repositories', () => {
  it('creates a session once and an Inbox once on a fresh database', async () => {
    const name = freshName()
    let ctx = { spaceId: '', userId: '' }
    const repos = createRepositories(() => ctx, { dbName: name })
    const first = await repos.session.ensureLocal()
    const second = await repos.session.ensureLocal()
    expect(second.space.id).toBe(first.space.id)

    ctx = { spaceId: first.space.id, userId: first.user.id }
    const inbox = await repos.lists.ensureInbox()
    expect((await repos.lists.ensureInbox()).id).toBe(inbox.id)
    track(new TrackMeDB(name))
  })

  it('stamps ownership, bumps updatedAt and reads every space on the device', async () => {
    const name = freshName()
    let ctx = { spaceId: 'mine', userId: 'me' }
    const repos = createRepositories(() => ctx, { dbName: name })

    const tag = await repos.tags.create({ name: 'дом' })
    expect(tag).toMatchObject({ spaceId: 'mine', createdBy: 'me' })
    expect(tag.updatedAt).toEqual(tag.createdAt)

    await new Promise((r) => setTimeout(r, 5))
    await repos.tags.update(tag.id, { name: 'семья' })
    const updated = await repos.tags.getById(tag.id)
    expect(updated?.name).toBe('семья')
    expect(updated?.updatedAt.getTime()).toBeGreaterThan(tag.createdAt.getTime())

    // The device holds only spaces its user is in, so reads take all of them; new records go to the context's space.
    ctx = { spaceId: 'shared', userId: 'partner' }
    const theirs = await repos.tags.create({ name: 'общий' })
    expect(theirs).toMatchObject({ spaceId: 'shared', createdBy: 'partner' })
    expect((await repos.tags.getAll()).map((t) => t.name).sort()).toEqual(['общий', 'семья'])
    expect(await repos.tags.getById(tag.id)).toMatchObject({ spaceId: 'mine' })
    track(new TrackMeDB(name))
  })

  it('backup replaces only the current space', async () => {
    const name = freshName()
    let ctx = { spaceId: '', userId: '' }
    const repos = createRepositories(() => ctx, { dbName: name })
    const { space, user } = await repos.session.ensureLocal()
    ctx = { spaceId: space.id, userId: user.id }
    await repos.tags.create({ name: 'моё' })

    ctx = { spaceId: 'other', userId: user.id }
    await repos.tags.create({ name: 'чужое' })

    ctx = { spaceId: space.id, userId: user.id }
    const { data } = await repos.backup.exportAll()
    expect(data.tags.map((t) => t.name)).toEqual(['моё'])
    await repos.backup.replaceAll({ ...data, tags: [] })
    expect((await repos.tags.getAll()).map((t) => t.name)).toEqual(['чужое'])
    track(new TrackMeDB(name))
  })
})


describe('Community Edition storage namespace', () => {
  it('does not open or modify the original browser database', async () => {
    const original = track(new LegacyDB('TrackMe'))
    await original.open()
    await original.table('lists').add({ id: 'legacy', name: 'Synthetic legacy list' })
    const community = track(new TrackMeDB())
    await community.open()
    expect(community.name).toBe('TrackMe-Community')
    expect(await community.lists.get('legacy')).toBeUndefined()
    expect(await original.table('lists').get('legacy')).toMatchObject({ name: 'Synthetic legacy list' })
  })
})
