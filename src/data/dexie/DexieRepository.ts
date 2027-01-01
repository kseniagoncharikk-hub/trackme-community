import type { Table, UpdateSpec } from 'dexie'
import type { Owned } from '@/domain/types'
import type { DataContext, Draft, Repository } from '../repositories'
import { outboxKey, type RecordKind, type RecordTypes, type TrackMeDB } from './db'

export type Ctx = () => DataContext

/** Called after every local write; sync uses it to push soon. */
export type OnChange = () => void

/**
 * Queues records for the next push. Call inside the write's transaction, with
 * `db.outbox` in its scope, so a change is never stored without being queued.
 */
export function markChanged(db: TrackMeDB, kind: RecordKind, records: readonly { id: string; spaceId: string }[], at = new Date()) {
  return db.outbox.bulkPut(records.map(({ id, spaceId }) => ({ key: outboxKey(kind, id), kind, id, spaceId, at })))
}

export class DexieRepository<K extends RecordKind, T extends RecordTypes[K] & Owned = RecordTypes[K]> implements Repository<T> {
  protected readonly db: TrackMeDB
  protected readonly kind: K
  protected readonly table: Table<T, string>
  protected readonly ctx: Ctx
  protected readonly onChange: OnChange

  constructor(db: TrackMeDB, kind: K, ctx: Ctx, onChange: OnChange) {
    this.db = db
    this.kind = kind
    this.table = db.tableOf(kind) as unknown as Table<T, string>
    this.ctx = ctx
    this.onChange = onChange
  }

  /** The user's own space; shared lists and folders live in spaces of their own. */
  protected inSpace() {
    return this.table.where('spaceId').equals(this.ctx().spaceId)
  }

  /** Space a new record goes to: the personal one, unless its parent lives in a shared space. */
  protected spaceFor(draft: Draft<T>): Promise<string> {
    void draft // subclasses look at its parent
    return Promise.resolve(this.ctx().spaceId)
  }

  /** Outbox entries for records by id, each with the space it is in now. */
  protected async located(ids: readonly string[]) {
    const records = await this.table.bulkGet([...ids])
    return records.filter((r): r is T => r !== undefined).map((r) => ({ id: r.id, spaceId: r.spaceId }))
  }

  /** Runs a write with the outbox in scope, then reports the change. */
  protected async write<R>(tables: Table[], run: () => Promise<R>): Promise<R> {
    const result = await this.db.transaction('rw', [...tables, this.db.outbox], run)
    this.onChange()
    return result
  }

  /** Everything on the device: the user's own space and the shared ones they're in. */
  getAll() {
    return this.table.toArray()
  }

  getById(id: string) {
    return this.table.get(id)
  }

  async create(draft: Draft<T>) {
    // Looked up first: a transaction must not wait on anything but its own requests.
    const spaceId = await this.spaceFor(draft)
    return this.write([this.table], () => this.insert(draft, spaceId))
  }

  /** `create` for use inside a write that's already running. */
  protected async insert(draft: Draft<T>, spaceId = this.ctx().spaceId) {
    const { userId } = this.ctx()
    const now = new Date()
    const entity = { ...draft, id: crypto.randomUUID(), spaceId, createdBy: userId, createdAt: now, updatedAt: now } as T
    await this.table.add(entity)
    await markChanged(this.db, this.kind, [entity], now)
    return entity
  }

  update(id: string, patch: Partial<Draft<T>>) {
    return this.write([this.table], async () => {
      const now = new Date()
      const changes = { ...patch, updatedAt: now } as unknown as UpdateSpec<T>
      const changed = await this.table.update(id, changes)
      if (changed === 0) throw new Error(`Entity ${id} not found`)
      await markChanged(this.db, this.kind, await this.located([id]), now)
    })
  }

  delete(id: string) {
    return this.write([this.table], async () => {
      const where = await this.located([id])
      await this.table.delete(id)
      await markChanged(this.db, this.kind, where)
    })
  }
}
