import { newLocalSession, type Session } from '@/domain/session'
import type { Space } from '@/domain/types'
import { markChanged } from '../dexie/DexieRepository'
import { DEPENDENT_KINDS, outboxKey, RECORD_KINDS, VIEWER_KINDS, type OutboxRow, type RecordKind, type TrackMeDB } from '../dexie/db'
import {
  SignedOutError,
  type Account,
  type AccountService,
  type AuthError,
  type RecoveryLink,
  type SignInResult,
  type SyncResult,
} from '../repositories'
import { decode, encode, tombstone } from './codec'
import type { AuthOutcome, AuthUser, Claim, PushRow, Remote, RemoteRow } from './remote'
import { dropSpaceLocally } from './sharing'

const PUSH_CHUNK = 200

/**
 * Pulls re-read this much before the cursor. A slow transaction on the server
 * can commit a row stamped earlier than one already pulled; applying a row
 * twice is harmless.
 */
const PULL_OVERLAP_MS = 60_000

const NOTHING: SyncResult = { pushed: 0, pulled: 0 }

/** Names and photos change rarely: fetched again only this often, or when someone new appears. */
const PROFILES_MS = 10 * 60_000

interface PendingSignIn {
  authUser: AuthUser
  claim: Claim
  local: Session
}

export class SyncEngine implements AccountService {
  readonly configured: boolean
  private readonly db: TrackMeDB
  private readonly remote: Remote | null
  private pending: PendingSignIn | null = null
  /** Signed in on the server while the device holds another account; waits for the user to decide. */
  private replacing: { authUser: AuthUser; name?: string } | null = null
  private running: Promise<SyncResult> | null = null
  /** Sync and other changes of which spaces exist run one at a time; see `exclusive`. */
  private queue: Promise<unknown> = Promise.resolve()
  private profilesAt = 0
  /** The user of a reset link opened in this page, until the new password is saved. */
  private recovering: AuthUser | null = null

  constructor(db: TrackMeDB, remote: Remote | null) {
    this.db = db
    this.remote = remote
    this.configured = remote !== null
  }

  async current(): Promise<Account | null> {
    const [account, session] = await Promise.all([this.db.getMeta('account'), this.db.getMeta('session')])
    return account && session ? { email: account.email, userId: session.userId } : null
  }

  async signUp(email: string, password: string, name: string, captchaToken?: string, termsVersion?: string): Promise<SignInResult> {
    if (!this.remote) return { ok: false, error: 'not-configured' }
    return this.attach(await this.remote.signUp(email, password, name, captchaToken, termsVersion), name)
  }

  async signIn(email: string, password: string, captchaToken?: string): Promise<SignInResult> {
    if (!this.remote) return { ok: false, error: 'not-configured' }
    return this.attach(await this.remote.signIn(email, password, captchaToken))
  }

  async resendConfirmation(email: string, captchaToken?: string): Promise<AuthError | null> {
    if (!this.remote) return 'not-configured'
    return this.remote.resendConfirmation(email, captchaToken)
  }

  async resolveDeviceData(keep: boolean) {
    if (!this.replacing) return this.finish(keep)
    if (keep) throw new Error('Another account’s data can’t be added to this one')
    const { authUser, name } = this.replacing
    await this.startOver()
    const result = await this.join(authUser, name)
    // Kept until here so a failed attempt can be retried.
    if (!result.ok) throw new Error(`Signing in failed: ${result.error}`)
    this.replacing = null
  }

  async cancelSignIn() {
    if (!this.replacing) return
    this.replacing = null
    await this.remote?.signOut()
  }

  pendingChanges() {
    return this.db.outbox.count()
  }

  /**
   * Runs `work` when no sync is running, and holds the next sync until it ends. Moving a list into
   * a new shared space goes through here: a sync that read the server's spaces before the new one
   * existed would otherwise take it for deleted and wipe it from the device.
   */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => {})
    return result
  }

  sync(): Promise<SyncResult> {
    this.running ??= this.exclusive(() => this.runSync()).finally(() => {
      this.running = null
    })
    return this.running
  }

  async signOut() {
    if (!this.remote) return
    try {
      await this.sync()
    } catch {
      // Best effort: the caller has already warned about unsent changes.
    }
    await this.wipe()
    await this.remote.signOut()
  }

  /** Removes everything of the account from the device; `next` is the local session to go on with. */
  private async wipe(next?: Session) {
    const { db } = this
    const wiped = [db.tasks, db.lists, db.folders, db.tags, db.comments, db.spaces, db.users, db.outbox, db.calendars, db.members]
    await db.transaction('rw', [...wiped, db.meta], async () => {
      await Promise.all(wiped.map((t) => t.clear()))
      await db.meta.bulkDelete(['session', 'account', 'sync'])
      if (!next) return
      await db.spaces.add(next.space)
      await db.users.add(next.user)
      await db.meta.put({ key: 'session', spaceId: next.space.id, userId: next.user.id })
    })
  }

  private startOver() {
    return this.wipe(newLocalSession(new Date(), () => crypto.randomUUID()))
  }

  // Password reset

  async requestPasswordReset(email: string, returnTo: string, captchaToken?: string): Promise<AuthError | null> {
    if (!this.remote) return 'not-configured'
    return this.remote.requestPasswordReset(email, returnTo, captchaToken)
  }

  async openRecoveryLink(hash: string): Promise<RecoveryLink> {
    const params = new URLSearchParams(hash.replace(/^#/, ''))
    if (!this.remote) return { kind: 'none' }
    const access = params.get('access_token')
    const refresh = params.get('refresh_token')
    const isError = params.has('error_code')
    if (!isError && (params.get('type') !== 'recovery' || !access || !refresh)) return { kind: 'none' }
    // Whatever link came before, this one decides.
    this.recovering = null
    // The server sends the user back with an error instead of tokens when the link is spent.
    if (isError || !access || !refresh) return { kind: 'failed', error: 'link-expired' }
    // Checked before taking the session, which would replace the one this device has.
    const account = await this.db.getMeta('account')
    if (account && tokenSubject(access) !== account.authUserId) return { kind: 'failed', error: 'other-account' }
    const outcome = await this.remote.startRecovery(access, refresh)
    if (!outcome.ok) return { kind: 'failed', error: outcome.error }
    this.recovering = outcome.user
    return { kind: 'ready', email: outcome.user.email }
  }

  async setNewPassword(password: string): Promise<{ ok: true; signedIn: boolean } | { ok: false; error: AuthError }> {
    const user = this.recovering
    if (!this.remote || !user) return { ok: false, error: 'link-expired' }
    const error = await this.remote.updatePassword(password)
    if (error) return { ok: false, error }
    this.recovering = null
    const account = await this.db.getMeta('account')
    // Already this account here: the reset session simply takes over.
    if (account?.authUserId === user.id) return { ok: true, signedIn: true }
    await this.remote.signOut()
    return { ok: true, signedIn: false }
  }

  async cancelRecovery() {
    const user = this.recovering
    this.recovering = null
    if (!this.remote || !user) return
    const account = await this.db.getMeta('account')
    if (account?.authUserId !== user.id) await this.remote.signOut()
  }

  // Sign-in

  private async attach(auth: AuthOutcome, signUpName?: string): Promise<SignInResult> {
    if (!auth.ok) return auth
    const name = signUpName ?? auth.user.name
    this.replacing = null
    // The server dropped the device's session, and someone else signs in: what the device holds is the
    // other account's, not «this device's own tasks», and must never be offered to merge.
    const account = await this.db.getMeta('account')
    if (account && account.authUserId !== auth.user.id) {
      const unsent = await this.db.outbox.count()
      if (unsent > 0) {
        this.replacing = { authUser: auth.user, name }
        return { ok: 'other-account', unsent }
      }
      // All of it is on the server already.
      await this.startOver()
    }
    return this.join(auth.user, name)
  }

  private async join(authUser: AuthUser, name?: string): Promise<SignInResult> {
    const remote = this.remote
    if (!remote) return { ok: false, error: 'not-configured' }

    const session = await this.localSession()
    const local = name ? { ...session, user: { ...session.user, name } } : session
    let claim: Claim
    try {
      claim = await remote.claim(local.user, local.space)
    } catch (error) {
      console.error('Claiming the account failed', error)
      return { ok: false, error: 'network' }
    }
    this.pending = { authUser, claim, local }

    // A new account starts from this device; a repeated sign-in finds its own data here.
    if (claim.spaceId === local.space.id || !(await this.hasData(local.space.id))) {
      await this.finish(true)
      return { ok: true }
    }
    const deviceTasks = await this.db.tasks.where('spaceId').equals(local.space.id).count()
    return { ok: 'choose', deviceTasks }
  }

  private async finish(keep: boolean) {
    const pending = this.pending
    const remote = this.remote
    if (!pending || !remote) throw new Error('No sign-in to finish')
    const { authUser, claim, local } = pending
    const sameSpace = claim.spaceId === local.space.id

    // Network first: a Dexie transaction can't wait on fetch.
    const [{ spaces, members }, profiles] = await Promise.all([remote.membership(), remote.profiles()])
    this.profilesAt = Date.now()
    const pulled = sameSpace ? [] : await this.pullSpaces(spaces, {})

    const { db } = this
    await db.transaction(
      'rw',
      [db.tasks, db.lists, db.folders, db.tags, db.comments, db.spaces, db.users, db.members, db.outbox, db.meta],
      async () => {
        await db.spaces.bulkPut(spaces)
        await db.users.bulkPut(profiles)
        await db.members.clear()
        await db.members.bulkPut(members)
        if (sameSpace) {
          if (claim.created) await this.markSpace(local.space.id)
        } else {
          if (keep) await this.prepareDeviceMerge(local.space.id, pulled.flatMap(({ rows }) => rows))
          else await this.dropSpace(local.space.id)
          for (const { rows } of pulled) await this.applyRows(rows)
          if (keep) await this.rehome(local, claim)
          await db.spaces.delete(local.space.id)
          if (local.user.id !== claim.userId) await db.users.delete(local.user.id)
        }
        await db.meta.put({ key: 'session', spaceId: claim.spaceId, userId: claim.userId })
        await db.meta.put({ key: 'account', authUserId: authUser.id, email: authUser.email })
        await db.meta.put({ key: 'sync', cursors: cursorsOf(pulled, {}) })
      },
    )
    // Kept until here so a failed attempt can be retried with the same choice.
    this.pending = null
    try {
      await this.sync()
    } catch (error) {
      // Signed in and stored; the upload is retried by the next sync.
      console.error('First sync after sign-in failed', error)
    }
  }

  private async localSession(): Promise<Session> {
    const row = await this.db.getMeta('session')
    const [space, user] = row ? await Promise.all([this.db.spaces.get(row.spaceId), this.db.users.get(row.userId)]) : []
    if (!space || !user) throw new Error('No local session to sign in from')
    return { space, user }
  }

  private async hasData(spaceId: string) {
    const { db } = this
    const counts = await Promise.all([
      db.tasks.where('spaceId').equals(spaceId).count(),
      db.folders.where('spaceId').equals(spaceId).count(),
      db.tags.where('spaceId').equals(spaceId).count(),
      db.lists.where('spaceId').equals(spaceId).filter((l) => !l.isInbox).count(),
    ])
    return counts.some((n) => n > 0)
  }

  /** Queues every record of the space, for the first upload of a new account. */
  private async markSpace(spaceId: string) {
    for (const kind of RECORD_KINDS) {
      await markChanged(this.db, kind, await this.db.tableOf(kind).where('spaceId').equals(spaceId).toArray())
    }
  }

  private async dropSpace(spaceId: string) {
    for (const kind of RECORD_KINDS) await this.db.tableOf(kind).where('spaceId').equals(spaceId).delete()
    await this.db.outbox.where('spaceId').equals(spaceId).delete()
  }

  /** Device copies get distinct ids before cloud records arrive; rehome queues the merged result. */
  private async prepareDeviceMerge(spaceId: string, rows: RemoteRow[]) {
    const { db } = this
    const [tasks, lists, folders, tags] = await Promise.all([
      db.tasks.where('spaceId').equals(spaceId).toArray(),
      db.lists.where('spaceId').equals(spaceId).toArray(),
      db.folders.where('spaceId').equals(spaceId).toArray(),
      db.tags.where('spaceId').equals(spaceId).toArray(),
    ])
    const kinds = ['task', 'list', 'folder', 'tag'] as const
    const collections = { task: tasks, list: lists, folder: folders, tag: tags }
    const remoteIds = new Set(rows.map((row) => row.id))
    const ids = new Map<RecordKind, Map<string, string>>()
    for (const kind of kinds) {
      ids.set(kind, new Map(collections[kind].filter((record) => remoteIds.has(record.id)).map((record) => [record.id, crypto.randomUUID()])))
    }
    // Local deletions aren't deletions of the account's copies. Current records are requeued by rehome.
    await db.outbox.where('spaceId').equals(spaceId).delete()
    if (![...ids.values()].some((map) => map.size > 0)) return
    const id = (kind: RecordKind, value: string) => ids.get(kind)?.get(value) ?? value
    const copies = {
      task: tasks.map((task) => ({
        ...task, id: id('task', task.id), listId: id('list', task.listId),
        ...(task.parentId ? { parentId: id('task', task.parentId) } : {}),
        tags: task.tags.map((tagId) => id('tag', tagId)),
      })),
      list: lists.map((list) => ({ ...list, id: id('list', list.id), ...(list.folderId ? { folderId: id('folder', list.folderId) } : {}) })),
      folder: folders.map((folder) => ({ ...folder, id: id('folder', folder.id), ...(folder.parentId ? { parentId: id('folder', folder.parentId) } : {}) })),
      tag: tags.map((tag) => ({ ...tag, id: id('tag', tag.id) })),
    }
    for (const kind of kinds) {
      const table = db.tableOf(kind)
      await table.where('spaceId').equals(spaceId).delete()
      await table.bulkPut(copies[kind])
    }
  }

  /**
   * Moves this device's records into the account's space. Its Inbox and
   * same-named tags merge into the account's, so they don't appear twice.
   */
  private async rehome(local: Session, claim: Claim) {
    const { db } = this
    const from = local.space.id
    const to = claim.spaceId
    const now = new Date()
    const own = <T extends { createdBy: string }>(record: T) => ({
      ...record,
      spaceId: to,
      createdBy: record.createdBy === local.user.id ? claim.userId : record.createdBy,
      updatedAt: now,
    })

    await db.outbox.where('spaceId').equals(from).delete()

    const listIds = new Map<string, string>()
    const accountInbox = await db.lists.where('spaceId').equals(to).filter((l) => l.isInbox === true).first()
    const lists = []
    for (const list of await db.lists.where('spaceId').equals(from).toArray()) {
      if (list.isInbox && accountInbox) {
        listIds.set(list.id, accountInbox.id)
        await db.lists.delete(list.id)
      } else {
        lists.push(own(list))
      }
    }

    const tagIds = new Map<string, string>()
    const accountTags = new Map((await db.tags.where('spaceId').equals(to).toArray()).map((t) => [t.name.toLowerCase(), t.id]))
    const tags = []
    for (const tag of await db.tags.where('spaceId').equals(from).toArray()) {
      const same = accountTags.get(tag.name.toLowerCase())
      if (same) {
        tagIds.set(tag.id, same)
        await db.tags.delete(tag.id)
      } else {
        tags.push(own(tag))
      }
    }

    const folders = (await db.folders.where('spaceId').equals(from).toArray()).map(own)
    const tasks = (await db.tasks.where('spaceId').equals(from).toArray()).map((task) => ({
      ...own(task),
      listId: listIds.get(task.listId) ?? task.listId,
      tags: [...new Set(task.tags.map((id) => tagIds.get(id) ?? id))],
    }))

    await db.lists.bulkPut(lists)
    await db.tags.bulkPut(tags)
    await db.folders.bulkPut(folders)
    await db.tasks.bulkPut(tasks)
    await markChanged(db, 'list', lists, now)
    await markChanged(db, 'tag', tags, now)
    await markChanged(db, 'folder', folders, now)
    await markChanged(db, 'task', tasks, now)
  }

  // Sync

  private async runSync(): Promise<SyncResult> {
    const remote = this.remote
    const account = await this.db.getMeta('account')
    if (!remote || !account) return NOTHING

    const authUser = await remote.authUser()
    if (!authUser || authUser.id !== account.authUserId) throw new SignedOutError()

    const { db } = this
    const [{ spaces, members }, session, known] = await Promise.all([remote.membership(), db.getMeta('session'), db.users.toArray()])
    const knownIds = new Set(known.map((u) => u.id))
    const stale = Date.now() - this.profilesAt > PROFILES_MS || members.some((m) => !knownIds.has(m.userId))
    const profiles = stale ? await remote.profiles() : []
    if (stale) this.profilesAt = Date.now()
    const readOnly = new Set(members.filter((m) => m.userId === session?.userId && m.role === 'viewer').map((m) => m.spaceId))
    const { pushed, dropped } = await this.push(new Set(spaces.map((s) => s.id)), readOnly)

    await this.requireAccount(account.authUserId)
    // Shared spaces the server no longer lists: deleted by the owner, or this user was removed.
    const onServer = new Set(spaces.map((s) => s.id))
    const gone = (await db.spaces.toArray()).filter((s) => s.type === 'shared' && !onServer.has(s.id)).map((s) => s.id)
    for (const spaceId of gone) await dropSpaceLocally(db, spaceId)

    // Pulled again from scratch: the server's copy replaces edits it refused.
    const restart = new Set([...gone, ...dropped])
    const before = Object.fromEntries(Object.entries((await db.getMeta('sync'))?.cursors ?? {}).filter(([spaceId]) => !restart.has(spaceId)))
    const pulled = await this.pullSpaces(spaces, before)
    let changed = gone.length + dropped.size
    await db.transaction('rw', [db.tasks, db.lists, db.folders, db.tags, db.comments, db.outbox, db.spaces, db.users, db.members, db.meta], async () => {
      await this.requireAccount(account.authUserId)
      for (const { rows } of pulled) changed += await this.applyRows(rows)
      await db.spaces.bulkPut(spaces)
      await db.users.bulkPut(profiles)
      await db.members.clear()
      await db.members.bulkPut(members)
      await db.meta.put({ key: 'sync', cursors: cursorsOf(pulled, before) })
    })
    return { pushed, pulled: changed }
  }

  /** Another tab may have signed out, or into another account, while this one waited for the server. */
  private async requireAccount(authUserId: string) {
    if ((await this.db.getMeta('account'))?.authUserId !== authUserId) throw new SignedOutError()
  }

  /**
   * `readOnly`: spaces where this user only reads; their pending changes are dropped, except kinds a
   * viewer still writes. `dropped`: spaces to pull again from scratch, because the server kept its own
   * copy of something this device has.
   */
  private async push(spaceIds: Set<string>, readOnly: Set<string>): Promise<{ pushed: number; dropped: Set<string> }> {
    const remote = this.remote
    const dropped = new Set<string>()
    if (!remote) return { pushed: 0, dropped }
    const { db } = this
    // The server takes a comment only on a task it already has.
    const later = (e: OutboxRow) => Number(DEPENDENT_KINDS.has(e.kind))
    const entries = (await db.outbox.toArray()).sort((a, b) => later(a) - later(b))
    if (entries.length === 0) return { pushed: 0, dropped }

    const rows: PushRow[] = []
    const sent: OutboxRow[] = []
    // Left from a space this account isn't in (e.g. changes made before signing in); the server would refuse them.
    const stale: OutboxRow[] = []
    for (const entry of entries) {
      const record = await db.tableOf(entry.kind).get(entry.id)
      requireRecordSpace(entry.spaceId, record)
      const spaceId = entry.spaceId
      const refused = readOnly.has(spaceId) && !VIEWER_KINDS.has(entry.kind)
      if (!spaceIds.has(spaceId) || refused) {
        stale.push(entry)
        if (refused) dropped.add(spaceId)
        continue
      }
      rows.push(record ? encode(entry.kind, record) : tombstone(entry.kind, entry.id, entry.spaceId, entry.at))
      sent.push(entry)
    }

    const skipped = new Set<string>()
    for (let i = 0; i < rows.length; i += PUSH_CHUNK) {
      for (const row of await remote.push(rows.slice(i, i + PUSH_CHUNK))) skipped.add(`${row.space_id}:${row.id}`)
    }

    await db.transaction('rw', [db.outbox, ...RECORD_KINDS.map((k) => db.tableOf(k))], async () => {
      for (const [i, entry] of sent.entries()) {
        const current = await db.outbox.get(entry.key)
        // Changed again while uploading: keep it for the next push.
        if (!current || current.spaceId !== entry.spaceId || current.at.getTime() !== entry.at.getTime()) continue
        const spaceId = rows[i]?.space_id ?? entry.spaceId
        // Not stored: drop this copy, the pull from scratch brings back the server's, if it has one.
        if (skipped.has(`${spaceId}:${entry.id}`)) {
          requireRecordSpace(spaceId, await db.tableOf(entry.kind).get(entry.id))
          await db.tableOf(entry.kind).delete(entry.id)
          dropped.add(spaceId)
        }
        await db.outbox.delete(entry.key)
      }
      for (const entry of stale) {
        const current = await db.outbox.get(entry.key)
        if (current?.spaceId === entry.spaceId && current.at.getTime() === entry.at.getTime()) await db.outbox.delete(entry.key)
      }
    })
    return { pushed: sent.length, dropped }
  }

  private async pullSpaces(spaces: Space[], cursors: Record<string, string>) {
    const remote = this.remote
    if (!remote) return []
    const result: { spaceId: string; rows: RemoteRow[] }[] = []
    for (const space of spaces) {
      const cursor = cursors[space.id]
      const since = cursor ? new Date(new Date(cursor).getTime() - PULL_OVERLAP_MS).toISOString() : null
      result.push({ spaceId: space.id, rows: await remote.pull(space.id, since) })
    }
    return result
  }

  /** Run inside a transaction over the record tables and the outbox. Returns how many records changed. */
  private async applyRows(rows: RemoteRow[]): Promise<number> {
    let changed = 0
    for (const row of rows) if (await this.apply(row)) changed++
    return changed
  }

  /** Last write wins: a pending local change newer than the server's copy is kept and pushed later. */
  private async apply(row: RemoteRow): Promise<boolean> {
    const { db } = this
    const table = db.tableOf<RecordKind>(row.kind)
    const key = outboxKey(row.kind, row.id)
    const [local, dirty] = await Promise.all([table.get(row.id), db.outbox.get(key)])
    requireRecordSpace(row.space_id, local, dirty)
    const remoteAt = new Date(row.updated_at).getTime()

    if (dirty && dirty.at.getTime() > remoteAt) return false
    if (dirty) await db.outbox.delete(key)

    const record = decode(row)
    if (!record) {
      if (!local) return false
      await table.delete(row.id)
      return true
    }
    if (local && local.updatedAt.getTime() === remoteAt) return false
    await table.put(record)
    return true
  }
}

function requireRecordSpace(spaceId: string, ...records: ({ spaceId: string } | undefined)[]) {
  // Local keys omit the space. Abort instead of overwriting another space or advancing its pull cursor.
  if (records.some((record) => record && record.spaceId !== spaceId)) throw new Error('Conflicting record spaces')
}

function cursorsOf(pulled: { spaceId: string; rows: RemoteRow[] }[], before: Record<string, string>) {
  const cursors = { ...before }
  for (const { spaceId, rows } of pulled) {
    const last = rows.at(-1)
    if (last) cursors[spaceId] = last.server_updated_at
  }
  return cursors
}

/** The user id inside a session token, read without checking it: only compared, never trusted. */
function tokenSubject(token: string): string | null {
  try {
    const payload = token.split('.')[1] ?? ''
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '='))
    const sub: unknown = (JSON.parse(json) as Record<string, unknown>).sub
    return typeof sub === 'string' ? sub : null
  } catch {
    return null
  }
}
