import Dexie, { type Table } from 'dexie'
import { newLocalSession } from '@/domain/session'
import type { Comment, Folder, List, Member, Settings, Space, Tag, Task, User } from '@/domain/types'
import type { CalendarError } from '../repositories'

export interface SettingsRow {
  key: 'app'
  value: Partial<Settings>
}

export interface SessionRow {
  key: 'session'
  spaceId: string
  userId: string
}

/** Present while signed in. */
export interface AccountRow {
  key: 'account'
  authUserId: string
  email: string
}

/** Per space: server time of the newest record pulled. */
export interface SyncRow {
  key: 'sync'
  cursors: Record<string, string>
}

/** A subscribed calendar cached on the device; see CalendarService. Not synced: refetched from its source. */
export interface CalendarRow {
  id: string
  name: string
  host: string
  /** Set for a calendar of a connected account, which brings all its calendars at once. */
  account?: { id: string; login: string }
  ics?: string
  fetchedAt?: Date
  error?: CalendarError
}

export type MetaRow = SessionRow | AccountRow | SyncRow

export type RecordKind = 'task' | 'list' | 'folder' | 'tag' | 'comment'

export interface RecordTypes {
  task: Task
  list: List
  folder: Folder
  tag: Tag
  comment: Comment
}

export const RECORD_KINDS: readonly RecordKind[] = ['task', 'list', 'folder', 'tag', 'comment']

/** Kinds a viewer still writes; the server takes only their own. */
export const VIEWER_KINDS: ReadonlySet<RecordKind> = new Set(['comment'])

/** Kinds that point at another record, so a push sends them after everything else. */
export const DEPENDENT_KINDS: ReadonlySet<RecordKind> = new Set(['comment'])

/**
 * A record changed locally and not yet sent. Holds only the key: the push reads
 * the record as it is then, and a missing record means it was deleted.
 */
export interface OutboxRow {
  /** `kind:id` */
  key: string
  kind: RecordKind
  id: string
  /** Needed for deletions, when the record itself is gone. */
  spaceId: string
  /** Time of the latest change; a newer server copy wins over it. */
  at: Date
}

export const outboxKey = (kind: RecordKind, id: string) => `${kind}:${id}`

export class TrackMeDB extends Dexie {
  tasks!: Table<Task, string>
  lists!: Table<List, string>
  folders!: Table<Folder, string>
  tags!: Table<Tag, string>
  spaces!: Table<Space, string>
  users!: Table<User, string>
  settings!: Table<SettingsRow, string>
  meta!: Table<MetaRow, string>
  outbox!: Table<OutboxRow, string>
  calendars!: Table<CalendarRow, string>
  /** Who is in which space with what rights; replaced from the server on every sync. */
  members!: Table<Member, [string, string]>
  comments!: Table<Comment, string>

  constructor(name = 'TrackMe-Community') {
    super(name)
    // Never edit a published version — add version(n + 1) instead.
    this.version(1).stores({
      tasks: 'id, listId, parentId, status, dueDate, completedAt',
      lists: 'id, folderId, parentId',
      folders: 'id, parentId',
      tags: 'id, name',
    })
    // v2: tag lookup for detaching deleted tags, settings table, lists lose parentId.
    this.version(2).stores({
      tasks: 'id, listId, parentId, status, dueDate, completedAt, *tags',
      lists: 'id, folderId',
      settings: 'key',
    })
    // v3: spaces and users. Existing records move into a default personal space
    // owned by a default local user.
    this.version(3)
      .stores({
        tasks: 'id, spaceId, listId, parentId, status, dueDate, completedAt, *tags, assignedTo',
        lists: 'id, spaceId, folderId',
        folders: 'id, spaceId, parentId',
        tags: 'id, spaceId, name',
        spaces: 'id',
        users: 'id',
        meta: 'key',
      })
      .upgrade(async (tx) => {
        const now = new Date()
        const { space, user } = newLocalSession(now, () => crypto.randomUUID())
        await tx.table('spaces').add(space)
        await tx.table('users').add(user)
        await tx.table('meta').put({ key: 'session', spaceId: space.id, userId: user.id } satisfies SessionRow)

        const own = { spaceId: space.id, createdBy: user.id }
        await tx
          .table('tasks')
          .toCollection()
          .modify((task: Task) => {
            Object.assign(task, own, { updatedAt: task.createdAt })
          })
        await tx
          .table('lists')
          .toCollection()
          .modify((list: List) => {
            Object.assign(list, own, { createdAt: now, updatedAt: now })
            // v1–v2 had one Inbox with a fixed id; from v3 it's a flag, one per space.
            if (list.id === 'inbox') list.isInbox = true
          })
        for (const name of ['folders', 'tags']) {
          await tx
            .table(name)
            .toCollection()
            .modify((row: Folder | Tag) => {
              Object.assign(row, own, { createdAt: now, updatedAt: now })
            })
        }
      })
    // v4: sync. Changes wait in the outbox until the server has them.
    this.version(4).stores({ outbox: 'key, spaceId' })
    // v5: downloaded calendar subscriptions.
    this.version(5).stores({ calendars: 'id' })
    // v6: members of shared spaces and their roles.
    this.version(6).stores({ members: '[spaceId+userId], spaceId, userId' })
    // v7: comments on tasks in shared spaces.
    this.version(7).stores({ comments: 'id, spaceId, taskId' })
  }

  async getMeta<K extends MetaRow['key']>(key: K): Promise<Extract<MetaRow, { key: K }> | undefined> {
    return (await this.meta.get(key)) as Extract<MetaRow, { key: K }> | undefined
  }

  tableOf<K extends RecordKind>(kind: K): Table<RecordTypes[K], string> {
    const tables: { [P in RecordKind]: Table<RecordTypes[P], string> } = {
      task: this.tasks,
      list: this.lists,
      folder: this.folders,
      tag: this.tags,
      comment: this.comments,
    }
    return tables[kind]
  }
}
