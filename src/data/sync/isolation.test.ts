import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { newLocalSession } from '@/domain/session'
import { outboxKey, RECORD_KINDS, TrackMeDB, type RecordKind, type RecordTypes } from '../dexie/db'
import { encode, tombstone } from './codec'
import { SyncEngine } from './engine'
import { FakeRemote, FakeServer } from './fakeRemote'

const databases: TrackMeDB[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const db of databases.splice(0)) await db.delete()
})

async function setup() {
  const db = new TrackMeDB(`isolation-${crypto.randomUUID()}`)
  databases.push(db)
  const server = new FakeServer()
  const remote = new FakeRemote(server)
  const { user, space } = newLocalSession(new Date(), () => crypto.randomUUID())
  await remote.signUp('me@example.com', 'secret1', 'Тест')
  await remote.claim(user, space)
  await db.spaces.add(space)
  await db.users.add(user)
  await db.meta.bulkPut([
    { key: 'session', userId: user.id, spaceId: space.id },
    { key: 'account', authUserId: remote.authId ?? '', email: 'me@example.com' },
  ])
  const shared = crypto.randomUUID()
  await remote.createSharedSpace(shared, 'Shared')
  return { db, remote, server, personal: space.id, shared, engine: new SyncEngine(db, remote) }
}

function record<K extends RecordKind>(kind: K, spaceId: string, at: Date): RecordTypes[K] {
  const base = { id: 'collision', spaceId, createdBy: 'me', createdAt: at, updatedAt: at }
  const records: RecordTypes = {
    task: { ...base, title: 'Private', notes: '', listId: 'inbox', status: 'active', priority: 0, tags: [], order: 0 },
    list: { ...base, name: 'Private', defaultView: 'list', order: 0 },
    folder: { ...base, name: 'Private', order: 0 },
    tag: { ...base, name: 'Private' },
    comment: { ...base, text: 'Private', taskId: 'task', mentions: [] },
  }
  return records[kind]
}

describe('sync space isolation', () => {
  it.each(RECORD_KINDS)('a shared %s cannot replace or delete another space’s record or pending change', async (kind) => {
    const { db, remote, server, personal, shared, engine } = await setup()
    const at = new Date('2026-01-01T00:00:00Z')
    const local = record(kind, personal, at)
    await db.tableOf(kind).put(local)
    const dirty = { key: outboxKey(kind, local.id), kind, id: local.id, spaceId: personal, at }
    const pull = remote.pull.bind(remote)
    // A local edit during the network pull has not been uploaded yet.
    vi.spyOn(remote, 'pull').mockImplementation(async (spaceId, since) => {
      if (spaceId === shared) await db.outbox.put(dirty)
      return pull(spaceId, since)
    })
    const newer = new Date(at.getTime() + 60_000)
    const incoming = encode(kind, { ...local, spaceId: shared, updatedAt: newer })
    // The envelope, not a payload's claimed space, determines its ownership.
    if (incoming.data) incoming.data.spaceId = personal
    for (const row of [incoming, tombstone(kind, local.id, shared, newer)]) {
      server.records.set(`${shared}:${local.id}`, { ...row, server_updated_at: server.received() })
      await expect(engine.sync()).rejects.toThrow('Conflicting record spaces')
      expect(await db.tableOf(kind).get(local.id)).toEqual(local)
      expect(await db.outbox.get(dirty.key)).toEqual(dirty)
      expect(await db.getMeta('sync')).toBeUndefined()
      await db.outbox.clear()
    }
  })

  it.each([false, true])('preserves a pending local deletion against a colliding shared row (deleted=%s)', async (deleted) => {
    const { db, remote, server, personal, shared, engine } = await setup()
    const at = new Date('2026-01-01T00:00:00Z')
    const dirty = { key: outboxKey('task', 'collision'), kind: 'task' as const, id: 'collision', spaceId: personal, at }
    const pull = remote.pull.bind(remote)
    vi.spyOn(remote, 'pull').mockImplementation(async (spaceId, since) => {
      if (spaceId === shared) await db.outbox.put(dirty)
      return pull(spaceId, since)
    })
    const newer = new Date(at.getTime() + 60_000)
    const row = deleted ? tombstone('task', dirty.id, shared, newer) : encode('task', record('task', shared, newer))
    server.records.set(`${shared}:${dirty.id}`, { ...row, server_updated_at: server.received() })
    await expect(engine.sync()).rejects.toThrow('Conflicting record spaces')
    expect(await db.tasks.get(dirty.id)).toBeUndefined()
    expect(await db.outbox.get(dirty.key)).toEqual(dirty)
    expect(await db.getMeta('sync')).toBeUndefined()
  })

  it('does not upload a record belonging to another space through a mismatched outbox entry', async () => {
    const { db, remote, personal, shared, engine } = await setup()
    const at = new Date()
    const local = record('task', personal, at)
    await db.tasks.put(local)
    const dirty = { key: outboxKey('task', local.id), kind: 'task' as const, id: local.id, spaceId: shared, at }
    await db.outbox.put(dirty)
    const push = vi.spyOn(remote, 'push')
    await expect(engine.sync()).rejects.toThrow('Conflicting record spaces')
    expect(push).not.toHaveBeenCalled()
    expect(await db.tasks.get(local.id)).toEqual(local)
    expect(await db.outbox.get(dirty.key)).toEqual(dirty)
  })

  it('a rejected push cannot delete another space’s record that appeared during the request', async () => {
    const { db, remote, personal, shared, engine } = await setup()
    const at = new Date()
    const local = record('task', personal, at)
    const dirty = { key: outboxKey('task', local.id), kind: 'task' as const, id: local.id, spaceId: shared, at }
    await db.outbox.put(dirty)
    vi.spyOn(remote, 'push').mockImplementation(async () => {
      await db.tasks.put(local)
      return [{ space_id: shared, id: local.id }]
    })
    await expect(engine.sync()).rejects.toThrow('Conflicting record spaces')
    expect(await db.tasks.get(local.id)).toEqual(local)
    expect(await db.outbox.get(dirty.key)).toEqual(dirty)
  })

  it('keeps an outbox entry whose space changed during upload, even with the same timestamp', async () => {
    const { db, remote, personal, shared, engine } = await setup()
    const at = new Date()
    const local = record('task', personal, at)
    const dirty = { key: outboxKey('task', local.id), kind: 'task' as const, id: local.id, spaceId: personal, at }
    await db.tasks.put(local)
    await db.outbox.put(dirty)
    vi.spyOn(remote, 'push').mockImplementation(async () => {
      await db.tasks.put({ ...local, spaceId: shared })
      await db.outbox.put({ ...dirty, spaceId: shared })
      return []
    })
    await engine.sync()
    expect(await db.outbox.get(dirty.key)).toEqual({ ...dirty, spaceId: shared })
    expect((await db.tasks.get(local.id))?.spaceId).toBe(shared)
  })

  it('does not discard a personal change that replaced a stale shared-space deletion during upload', async () => {
    const { db, remote, server, personal, shared, engine } = await setup()
    const member = server.members.find((m) => m.spaceId === shared)
    if (!member) throw new Error('Missing member')
    member.role = 'viewer'
    const at = new Date()
    const local = record('task', personal, at)
    const stale = { key: outboxKey('task', local.id), kind: 'task' as const, id: local.id, spaceId: shared, at }
    const upload = { ...local, id: 'unrelated' }
    await db.tasks.put(upload)
    await db.outbox.bulkPut([stale, { ...stale, key: outboxKey('task', upload.id), id: upload.id, spaceId: personal }])
    const replacement = { ...stale, spaceId: personal }
    vi.spyOn(remote, 'push').mockImplementation(async () => {
      await db.tasks.put(local)
      await db.outbox.put(replacement)
      return []
    })
    await engine.sync()
    expect(await db.tasks.get(local.id)).toEqual(local)
    expect(await db.outbox.get(stale.key)).toEqual(replacement)
  })

  it('rolls back the pull and retries its unchanged cursor after a conflicting row is removed', async () => {
    const { db, server, personal, shared, engine } = await setup()
    const at = new Date()
    const local = record('task', personal, at)
    await db.tasks.put(local)
    const normal = { ...record('task', shared, at), id: 'normal' }
    for (const incoming of [normal, record('task', shared, at)]) {
      server.records.set(`${shared}:${incoming.id}`, { ...encode('task', incoming), server_updated_at: server.received() })
    }
    await expect(engine.sync()).rejects.toThrow('Conflicting record spaces')
    expect(await db.tasks.get(normal.id)).toBeUndefined()
    expect(await db.getMeta('sync')).toBeUndefined()
    server.records.delete(`${shared}:${local.id}`)
    await engine.sync()
    expect(await db.tasks.get(local.id)).toEqual(local)
    expect(await db.tasks.get(normal.id)).toEqual(normal)
    expect((await db.getMeta('sync'))?.cursors[shared]).toBeTruthy()
  })
})
