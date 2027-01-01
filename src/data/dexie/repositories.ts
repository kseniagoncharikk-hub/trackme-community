import type { UpdateSpec } from 'dexie'
import type { BackupData } from '@/domain/backup'
import { INBOX_NAME } from '@/domain/lists'
import { newLocalSession } from '@/domain/session'
import { relocate } from '@/domain/sharing'
import type { Comment, Folder, List, Settings, Task } from '@/domain/types'
import type {
  BackupRepository,
  Draft,
  FolderRepository,
  ListRepository,
  SessionRepository,
  SettingsRepository,
  TagRepository,
  TaskRepository,
} from '../repositories'
import { DexieRepository, markChanged, type Ctx, type OnChange } from './DexieRepository'
import type { TrackMeDB } from './db'

export class DexieTaskRepository extends DexieRepository<'task'> implements TaskRepository {
  constructor(db: TrackMeDB, ctx: Ctx, onChange: OnChange) {
    super(db, 'task', ctx, onChange)
  }

  /** A task lives where its list does. */
  protected override async spaceFor(draft: Draft<Task>) {
    return (await this.db.lists.get(draft.listId))?.spaceId ?? this.ctx().spaceId
  }

  updateMany(ids: string[], patch: Partial<Draft<Task>>) {
    return this.write([this.table], async () => {
      const now = new Date()
      const changes = { ...patch, updatedAt: now } as unknown as UpdateSpec<Task>
      await this.table.bulkUpdate(ids.map((key) => ({ key, changes })))
      await markChanged(this.db, 'task', await this.located(ids), now)
    })
  }

  deleteMany(ids: string[]) {
    return this.write([this.table], async () => {
      const where = await this.located(ids)
      await this.table.bulkDelete(ids)
      await markChanged(this.db, 'task', where)
    })
  }

  moveAcross(ids: string[], listId: string) {
    const { db } = this
    return this.write([db.tasks, db.lists, db.spaces, db.members], async () => {
      const [list, tasks] = await Promise.all([db.lists.get(listId), db.tasks.bulkGet(ids)])
      if (!list) throw new Error(`List ${listId} not found`)
      const space = await db.spaces.get(list.spaceId)
      // Assignees are kept only for people in the target shared space.
      const members =
        space?.type === 'shared' ? new Set((await db.members.where('spaceId').equals(list.spaceId).toArray()).map((m) => m.userId)) : new Set<string>()
      const moving = tasks.filter((t): t is Task => t !== undefined)
      const now = new Date()
      const moved = relocate(
        { folders: [], lists: [], tasks: moving },
        { spaceId: list.spaceId, members, listId },
        () => crypto.randomUUID(),
        now,
      )
      await db.tasks.bulkDelete(moving.map((t) => t.id))
      await db.tasks.bulkAdd(moved.tasks)
      await markChanged(db, 'task', moving, now)
      await markChanged(db, 'task', moved.tasks, now)
      return moved.ids
    })
  }
}

export class DexieCommentRepository extends DexieRepository<'comment'> {
  constructor(db: TrackMeDB, ctx: Ctx, onChange: OnChange) {
    super(db, 'comment', ctx, onChange)
  }

  /** A comment lives where its task does. */
  protected override async spaceFor(draft: Draft<Comment>) {
    return (await this.db.tasks.get(draft.taskId))?.spaceId ?? this.ctx().spaceId
  }
}

export class DexieListRepository extends DexieRepository<'list'> implements ListRepository {
  constructor(db: TrackMeDB, ctx: Ctx, onChange: OnChange) {
    super(db, 'list', ctx, onChange)
  }

  /** A list in a shared folder is shared with it. */
  protected override async spaceFor(draft: Draft<List>) {
    const folder = draft.folderId ? await this.db.folders.get(draft.folderId) : undefined
    return folder?.spaceId ?? this.ctx().spaceId
  }

  ensureInbox() {
    return this.write([this.table], async () => {
      const inbox = await this.inSpace().filter((l) => l.isInbox === true).first()
      if (inbox) return inbox
      return this.insert({ name: INBOX_NAME, defaultView: 'list', order: -1, isInbox: true })
    })
  }

  deleteWithTasks(id: string) {
    const { db } = this
    return this.write([db.lists, db.tasks], async () => {
      const tasks = await db.tasks.where('listId').equals(id).toArray()
      const where = await this.located([id])
      await db.tasks.bulkDelete(tasks.map((t) => t.id))
      await db.lists.delete(id)
      await markChanged(db, 'task', tasks)
      await markChanged(db, 'list', where)
      return tasks.map((t) => t.id)
    })
  }
}

export class DexieFolderRepository extends DexieRepository<'folder'> implements FolderRepository {
  constructor(db: TrackMeDB, ctx: Ctx, onChange: OnChange) {
    super(db, 'folder', ctx, onChange)
  }

  protected override async spaceFor(draft: Draft<Folder>) {
    const parent = draft.parentId ? await this.db.folders.get(draft.parentId) : undefined
    return parent?.spaceId ?? this.ctx().spaceId
  }

  deleteKeepingContents(id: string) {
    const { db } = this
    return this.write([db.folders, db.lists], async () => {
      const folder = await db.folders.get(id)
      if (!folder) return
      const parentId = folder.parentId
      const now = new Date()
      const lists = db.lists.where('folderId').equals(id)
      const children = db.folders.where('parentId').equals(id)
      await markChanged(db, 'list', await lists.toArray(), now)
      await markChanged(db, 'folder', [...(await children.toArray()), folder], now)
      await lists.modify((list) => {
        if (parentId) list.folderId = parentId
        else delete list.folderId
        list.updatedAt = now
      })
      await children.modify((child) => {
        if (parentId) child.parentId = parentId
        else delete child.parentId
        child.updatedAt = now
      })
      await db.folders.delete(id)
    })
  }
}

export class DexieTagRepository extends DexieRepository<'tag'> implements TagRepository {
  constructor(db: TrackMeDB, ctx: Ctx, onChange: OnChange) {
    super(db, 'tag', ctx, onChange)
  }

  deleteAndDetach(id: string) {
    const { db } = this
    return this.write([db.tags, db.tasks, db.members], async () => {
      const now = new Date()
      const { userId } = this.ctx()
      // Shared tasks the user may only read keep the id; nobody else can see the tag anyway.
      const readOnly = new Set((await db.members.where('userId').equals(userId).toArray()).filter((m) => m.role === 'viewer').map((m) => m.spaceId))
      const tagged = db.tasks.where('tags').equals(id).filter((t) => !readOnly.has(t.spaceId))
      await markChanged(db, 'task', await tagged.toArray(), now)
      await tagged.modify((task) => {
        task.tags = task.tags.filter((tagId) => tagId !== id)
        task.updatedAt = now
      })
      const where = await this.located([id])
      await db.tags.delete(id)
      await markChanged(db, 'tag', where, now)
    })
  }
}

export class DexieSessionRepository implements SessionRepository {
  private readonly db: TrackMeDB

  constructor(db: TrackMeDB) {
    this.db = db
  }

  ensureLocal() {
    const { db } = this
    return db.transaction('rw', db.meta, db.spaces, db.users, async () => {
      const row = await db.getMeta('session')
      if (row) {
        const [space, user] = await Promise.all([db.spaces.get(row.spaceId), db.users.get(row.userId)])
        if (space && user) return { space, user }
      }
      const session = newLocalSession(new Date(), () => crypto.randomUUID())
      await db.spaces.add(session.space)
      await db.users.add(session.user)
      await db.meta.put({ key: 'session', spaceId: session.space.id, userId: session.user.id })
      return session
    })
  }
}

export class DexieSettingsRepository implements SettingsRepository {
  private readonly db: TrackMeDB

  constructor(db: TrackMeDB) {
    this.db = db
  }

  async load() {
    return (await this.db.settings.get('app'))?.value
  }

  async save(settings: Settings) {
    await this.db.settings.put({ key: 'app', value: settings })
  }
}

export class DexieBackupRepository implements BackupRepository {
  private readonly db: TrackMeDB
  private readonly ctx: Ctx
  private readonly onChange: OnChange

  constructor(db: TrackMeDB, ctx: Ctx, onChange: OnChange) {
    this.db = db
    this.ctx = ctx
    this.onChange = onChange
  }

  exportAll() {
    const { tasks, lists, folders, tags, spaces, users } = this.db
    const { spaceId } = this.ctx()
    return this.db.transaction('r', [tasks, lists, folders, tags, spaces, users], async () => {
      const space = await spaces.get(spaceId)
      if (!space) throw new Error(`Space ${spaceId} not found`)
      return {
        space,
        data: {
          users: await users.toArray(),
          tasks: await tasks.where('spaceId').equals(spaceId).toArray(),
          lists: await lists.where('spaceId').equals(spaceId).toArray(),
          folders: await folders.where('spaceId').equals(spaceId).toArray(),
          tags: await tags.where('spaceId').equals(spaceId).toArray(),
        },
      }
    })
  }

  async replaceAll(data: BackupData) {
    const { db } = this
    const { tasks, lists, folders, tags, users, outbox } = db
    const { spaceId } = this.ctx()
    await db.transaction('rw', [tasks, lists, folders, tags, users, outbox], async () => {
      const now = new Date()
      // Old records are queued too: the ones the file doesn't have get deleted on the server.
      await markChanged(db, 'task', await tasks.where('spaceId').equals(spaceId).toArray(), now)
      await markChanged(db, 'list', await lists.where('spaceId').equals(spaceId).toArray(), now)
      await markChanged(db, 'folder', await folders.where('spaceId').equals(spaceId).toArray(), now)
      await markChanged(db, 'tag', await tags.where('spaceId').equals(spaceId).toArray(), now)
      for (const table of [tasks, lists, folders, tags]) {
        await table.where('spaceId').equals(spaceId).delete()
      }
      // A restore is a fresh edit: with the file's old times the server would keep its newer copies.
      const fresh = <T extends { updatedAt: Date }>(rows: T[]) => rows.map((r) => ({ ...r, updatedAt: now }))
      await users.bulkPut(data.users)
      await tasks.bulkAdd(fresh(data.tasks))
      await lists.bulkAdd(fresh(data.lists))
      await folders.bulkAdd(fresh(data.folders))
      await tags.bulkAdd(fresh(data.tags))
      await markChanged(db, 'task', data.tasks, now)
      await markChanged(db, 'list', data.lists, now)
      await markChanged(db, 'folder', data.folders, now)
      await markChanged(db, 'tag', data.tags, now)
    })
    this.onChange()
  }
}
