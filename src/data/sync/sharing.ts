import type { AppNotification, NotificationKind } from '@/domain/notifications'
import { relocate, type InviteRole } from '@/domain/sharing'
import type { Folder, List, Task } from '@/domain/types'
import { markChanged } from '../dexie/DexieRepository'
import type { TrackMeDB } from '../dexie/db'
import type { IncomingInvite, InviteResult, LinkInvite, OutgoingInvite, SharingService } from '../repositories'
import type { OnChange } from '../dexie/DexieRepository'

/** An invitation to one of my spaces as the server stores it; see supabase/004_sharing.sql. */
export interface RemoteInvite {
  token: string
  space_id: string
  email: string
  role: InviteRole
  /** ISO time. */
  expires_at: string
}

/** An invitation to me, as `my_invites()` returns it: no token. */
export interface RemoteIncoming {
  id: string
  space_name: string
  inviter_name: string
  role: InviteRole
}

/** A notification as the server stores it; see supabase/005_comments.sql. */
export interface RemoteNotification {
  id: string
  kind: NotificationKind
  actor_id: string | null
  actor_name: string
  space_id: string
  task_id: string
  task_title: string
  text: string | null
  read: boolean
  /** ISO time. */
  created_at: string
}

/** What sharing needs from the server, besides the sync itself. */
export interface SharingRemote {
  createSharedSpace(id: string, name: string): Promise<void>
  deleteSharedSpace(id: string): Promise<void>
  /** Invitations to spaces I'm in. */
  invites(): Promise<RemoteInvite[]>
  /** Invitations to me I may answer inside the app. */
  myInvites(): Promise<RemoteIncoming[]>
  inviteByToken(token: string): Promise<LinkInvite | null>
  inviteMember(spaceId: string, email: string, role: InviteRole, name: string): Promise<InviteResult>
  acceptInvite(token: string): Promise<void>
  acceptInviteById(id: string): Promise<void>
  declineInvite(id: string): Promise<void>
  revokeInvite(token: string): Promise<void>
  setMemberRole(spaceId: string, userId: string, role: InviteRole): Promise<void>
  removeMember(spaceId: string, userId: string): Promise<void>
  updateProfile(name: string, avatar: string | null): Promise<void>
  /** Mine, newest first. */
  notifications(): Promise<RemoteNotification[]>
  /** Null marks all of mine. */
  readNotifications(ids: string[] | null): Promise<void>
}

/** Forgets a space this device is no longer in, with everything it held. */
export async function dropSpaceLocally(db: TrackMeDB, spaceId: string) {
  await db.transaction('rw', [db.tasks, db.lists, db.folders, db.tags, db.comments, db.outbox, db.members, db.spaces], async () => {
    for (const table of [db.tasks, db.lists, db.folders, db.tags, db.comments, db.outbox]) await table.where('spaceId').equals(spaceId).delete()
    await db.members.where('spaceId').equals(spaceId).delete()
    await db.spaces.delete(spaceId)
  })
}

export class SharingSync implements SharingService {
  readonly available: boolean
  private readonly db: TrackMeDB
  private readonly remote: SharingRemote | null
  private readonly onChange: OnChange
  /** The sync engine's lock: no sync may run between creating a space and moving records into it. */
  private readonly exclusive: <T>(work: () => Promise<T>) => Promise<T>

  constructor(
    db: TrackMeDB,
    remote: SharingRemote | null,
    onChange: OnChange,
    exclusive: <T>(work: () => Promise<T>) => Promise<T>,
  ) {
    this.db = db
    this.remote = remote
    this.onChange = onChange
    this.exclusive = exclusive
    this.available = remote !== null
  }

  spaces() {
    return this.db.spaces.toArray()
  }

  members() {
    return this.db.members.toArray()
  }

  users() {
    return this.db.users.toArray()
  }

  async invites(): Promise<{ incoming: IncomingInvite[]; outgoing: OutgoingInvite[] }> {
    const remote = this.server()
    const [sent, mine] = await Promise.all([remote.invites(), remote.myInvites()])
    const now = Date.now()
    return {
      incoming: mine.map((r) => ({ id: r.id, spaceName: r.space_name, inviterName: r.inviter_name, role: r.role })),
      outgoing: sent
        .filter((r) => new Date(r.expires_at).getTime() > now)
        .map((r) => ({ token: r.token, spaceId: r.space_id, email: r.email, role: r.role })),
    }
  }

  share(kind: 'list' | 'folder', id: string): Promise<Map<string, string>> {
    return this.exclusive(() => this.moveIntoNewSpace(kind, id))
  }

  private async moveIntoNewSpace(kind: 'list' | 'folder', id: string): Promise<Map<string, string>> {
    const remote = this.server()
    const { db } = this
    const session = await db.getMeta('session')
    if (!session) throw new Error('No session')
    const root = kind === 'list' ? await db.lists.get(id) : await db.folders.get(id)
    if (!root || root.spaceId !== session.spaceId) throw new Error(`Only a personal ${kind} can be shared`)
    if (kind === 'list' && (root as List).isInbox) throw new Error('Inbox is not shared')

    const spaceId = crypto.randomUUID()
    // First the space, so the moved records have somewhere to go on the server.
    await remote.createSharedSpace(spaceId, root.name)

    const ids = await db.transaction('rw', [db.tasks, db.lists, db.folders, db.spaces, db.members, db.outbox], async () => {
      const folders: Folder[] = kind === 'folder' ? [root as Folder, ...(await db.folders.where('parentId').equals(id).toArray())] : []
      const lists: List[] = kind === 'list' ? [root as List] : await db.lists.where('folderId').anyOf(folders.map((f) => f.id)).toArray()
      const tasks: Task[] = await db.tasks.where('listId').anyOf(lists.map((l) => l.id)).toArray()
      const now = new Date()
      // Only the owner is in the new space yet, so nobody else can stay assigned.
      const moved = relocate({ folders, lists, tasks }, { spaceId, members: new Set([session.userId]) }, () => crypto.randomUUID(), now)

      await db.spaces.put({ id: spaceId, name: root.name, type: 'shared', createdAt: now, updatedAt: now })
      await db.members.put({ spaceId, userId: session.userId, role: 'owner' })
      await db.tasks.bulkDelete(tasks.map((t) => t.id))
      await db.lists.bulkDelete(lists.map((l) => l.id))
      await db.folders.bulkDelete(folders.map((f) => f.id))
      await db.folders.bulkAdd(moved.folders)
      await db.lists.bulkAdd(moved.lists)
      await db.tasks.bulkAdd(moved.tasks)
      // The originals go as deletions from the personal space, the copies as new records in the shared one.
      await markChanged(db, 'task', tasks, now)
      await markChanged(db, 'list', lists, now)
      await markChanged(db, 'folder', folders, now)
      await markChanged(db, 'folder', moved.folders, now)
      await markChanged(db, 'list', moved.lists, now)
      await markChanged(db, 'task', moved.tasks, now)
      return moved.ids
    })
    this.onChange()
    return ids
  }

  invite(spaceId: string, email: string, role: InviteRole, name: string) {
    return this.server().inviteMember(spaceId, email.trim(), role, name)
  }

  inviteByLink(token: string) {
    return this.server().inviteByToken(token)
  }

  acceptLink(token: string) {
    return this.server().acceptInvite(token)
  }

  accept(id: string) {
    return this.server().acceptInviteById(id)
  }

  decline(id: string) {
    return this.server().declineInvite(id)
  }

  revoke(token: string) {
    return this.server().revokeInvite(token)
  }

  async setRole(spaceId: string, userId: string, role: InviteRole) {
    await this.server().setMemberRole(spaceId, userId, role)
    await this.db.members.update([spaceId, userId], { role })
  }

  async removeMember(spaceId: string, userId: string) {
    await this.server().removeMember(spaceId, userId)
    const session = await this.db.getMeta('session')
    if (userId === session?.userId) await dropSpaceLocally(this.db, spaceId)
    else await this.db.members.delete([spaceId, userId])
  }

  async deleteSpace(spaceId: string) {
    await this.server().deleteSharedSpace(spaceId)
    await dropSpaceLocally(this.db, spaceId)
  }

  async updateProfile(name: string, avatar: string | undefined) {
    await this.server().updateProfile(name.trim(), avatar ?? null)
    const session = await this.db.getMeta('session')
    if (!session) return
    await this.db.users.where('id').equals(session.userId).modify((user) => {
      user.name = name.trim()
      if (avatar) user.avatar = avatar
      else delete user.avatar
      user.updatedAt = new Date()
    })
  }

  async notifications(): Promise<AppNotification[]> {
    return (await this.server().notifications()).map((r) => {
      const n: AppNotification = {
        id: r.id,
        kind: r.kind,
        actorId: r.actor_id,
        actorName: r.actor_name,
        spaceId: r.space_id,
        taskId: r.task_id,
        taskTitle: r.task_title,
        read: r.read,
        createdAt: new Date(r.created_at),
      }
      if (r.text) n.text = r.text
      return n
    })
  }

  readNotifications(ids: string[] | 'all') {
    return this.server().readNotifications(ids === 'all' ? null : ids)
  }

  private server(): SharingRemote {
    if (!this.remote) throw new Error('Sharing needs the server')
    return this.remote
  }
}
