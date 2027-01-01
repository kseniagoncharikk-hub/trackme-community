import { namesIn } from '@/domain/comments'
import { assignmentRecipient, commentRecipients, type NotificationKind } from '@/domain/notifications'
import type { Feedback, FeedbackDraft, FeedbackFilter, FeedbackTriage } from '@/domain/feedback'
import type { InviteRole } from '@/domain/sharing'
import type { Member, Space, User } from '@/domain/types'
import type { FeedbackOutcome, FeedbackService, InviteResult, LinkInvite } from '../repositories'
import type { AuthOutcome, AuthUser, Claim, PushRow, Remote, RemoteRow, SkippedRow } from './remote'
import type { AccountOutcome, CalendarRemote, RemoteCalendar, RemoteCalendarAccount } from './calendars'
import type { RemoteIncoming, RemoteInvite, RemoteNotification, SharingRemote } from './sharing'

/** What the server keeps about an invitation; see the invites table in 004_sharing.sql. */
export interface FakeInvite extends RemoteInvite {
  id: string
  /** Who may answer inside the app, fixed when first sent; null without an account then. */
  invited_user: string | null
  invited_by: string
  inviter_name: string
  space_name: string
  /** ISO time. */
  created_at: string
}

export interface FakeNotification extends RemoteNotification {
  user_id: string
}

/**
 * Test-only server with the rules of supabase/schema.sql, 004_sharing.sql and 005_comments.sql:
 * membership and role checks, last write wins, client times capped by server time.
 */
export class FakeServer {
  accounts = new Map<string, { authId: string; password: string; name: string; confirmed: boolean }>()
  /** As in production: a new account signs in only after its email is confirmed. */
  confirmEmail = false
  profiles: (User & { authId: string })[] = []
  spaces: Space[] = []
  members: Member[] = []
  invites: FakeInvite[] = []
  notifications: FakeNotification[] = []
  /** Connected iCloud accounts, by auth id; any account answers with the demo calendars below. */
  calendarAccounts: (RemoteCalendarAccount & { authId: string })[] = []
  /** Dates as ISO, as the dev server keeps them. */
  feedback: (Omit<Feedback, 'createdAt' | 'duplicates' | 'authorName' | 'authorEmail'> & { createdAt: string; screenshot?: string })[] = []
  /** Auth ids. */
  productOwners: string[] = []
  records = new Map<string, RemoteRow>()
  /** Reset emails sent: the link's address hash, as the server appends it. */
  mail: { email: string; redirectTo: string; hash: string }[] = []
  /** Reset tokens not used yet, to the account they open. */
  resetTokens = new Map<string, string>()
  /** Lets a test pretend the server clock is behind or ahead of the devices. */
  offsetMs = 0
  private tick = 0

  now() {
    return new Date(Date.now() + this.offsetMs)
  }

  /** Strictly increasing, like clock_timestamp() across requests. */
  received() {
    return new Date(this.now().getTime() + ++this.tick).toISOString()
  }

  userIdOf(authId: string) {
    return this.profiles.find((p) => p.authId === authId)?.id
  }

  isMember(authId: string, spaceId: string) {
    return this.roleOf(authId, spaceId) !== undefined
  }

  roleOf(authId: string, spaceId: string) {
    const userId = this.userIdOf(authId)
    return this.members.find((m) => m.spaceId === spaceId && m.userId === userId)?.role
  }

  /** 011_invite_access.sql: who may send invitations, and see the ones sent. */
  mayInvite(spaceId: string, userId: string | undefined) {
    return this.members.some((m) => m.spaceId === spaceId && m.userId === userId && m.role !== 'viewer')
  }

  membersOf(spaceId: string) {
    return new Set(this.members.filter((m) => m.spaceId === spaceId).map((m) => m.userId))
  }

  emailOf(authId: string) {
    return [...this.accounts].find(([, a]) => a.authId === authId)?.[0] ?? ''
  }
}

export class FakeRemote implements Remote, SharingRemote, CalendarRemote, FeedbackService {
  private readonly server: FakeServer
  /** The signed-in account; public so the dev server can keep it across reloads. */
  authId: string | null = null
  online = true

  constructor(server: FakeServer) {
    this.server = server
  }

  private check() {
    if (!this.online) throw new TypeError('Failed to fetch')
  }

  private me(): string {
    if (!this.authId) throw new Error('not signed in')
    return this.authId
  }

  async signUp(email: string, password: string, name: string): Promise<AuthOutcome> {
    this.check()
    if (this.server.accounts.has(email)) return { ok: false, error: 'email-taken' }
    if (password.length < 6) return { ok: false, error: 'weak-password' }
    const authId = crypto.randomUUID()
    this.server.accounts.set(email, { authId, password, name, confirmed: !this.server.confirmEmail })
    if (this.server.confirmEmail) return { ok: false, error: 'confirm-email' }
    this.authId = authId
    return { ok: true, user: { id: authId, email } }
  }

  async signIn(email: string, password: string): Promise<AuthOutcome> {
    this.check()
    const account = this.server.accounts.get(email)
    if (!account || account.password !== password) return { ok: false, error: 'invalid-credentials' }
    if (!account.confirmed) return { ok: false, error: 'confirm-email' }
    this.authId = account.authId
    return { ok: true, user: { id: account.authId, email, name: account.name } }
  }

  async resendConfirmation() {
    this.check()
    return null
  }

  async signOut() {
    this.authId = null
  }

  async requestPasswordReset(email: string, redirectTo: string) {
    this.check()
    const account = this.server.accounts.get(email)
    // Like Supabase: an unknown address looks the same, so it can't be probed.
    if (!account) return null
    const token = fakeJwt(account.authId)
    this.server.resetTokens.set(token, account.authId)
    this.server.mail.push({ email, redirectTo, hash: `#access_token=${token}&refresh_token=r-${token}&type=recovery` })
    return null
  }

  async startRecovery(accessToken: string): Promise<AuthOutcome> {
    this.check()
    const authId = this.server.resetTokens.get(accessToken)
    if (!authId) return { ok: false, error: 'link-expired' }
    this.server.resetTokens.delete(accessToken)
    this.authId = authId
    const email = [...this.server.accounts].find(([, a]) => a.authId === authId)?.[0] ?? ''
    return { ok: true, user: { id: authId, email } }
  }

  async updatePassword(password: string) {
    this.check()
    const entry = [...this.server.accounts].find(([, a]) => a.authId === this.me())
    if (!entry) return 'unknown' as const
    if (password.length < 6) return 'weak-password' as const
    if (entry[1].password === password) return 'same-password' as const
    entry[1].password = password
    return null
  }

  /** Simulates the server dropping this device's session. */
  expireSession() {
    this.authId = null
  }

  async authUser(): Promise<AuthUser | null> {
    this.check()
    if (!this.authId) return null
    const email = [...this.server.accounts].find(([, a]) => a.authId === this.authId)?.[0] ?? ''
    return { id: this.authId, email }
  }

  async claim(user: User, space: Space): Promise<Claim> {
    this.check()
    const authId = this.me()
    const { server } = this
    const existing = server.userIdOf(authId)
    if (existing) {
      const personal = server.spaces.find(
        (s) => s.type === 'personal' && server.members.some((m) => m.spaceId === s.id && m.userId === existing),
      )
      return { created: false, userId: existing, spaceId: personal?.id ?? '' }
    }
    const now = server.now()
    server.profiles.push({ ...user, authId, createdAt: now, updatedAt: now })
    server.spaces.push({ ...space, type: 'personal', createdAt: now, updatedAt: now })
    server.members.push({ spaceId: space.id, userId: user.id, role: 'owner' })
    return { created: true, userId: user.id, spaceId: space.id }
  }

  private mySpaces() {
    const authId = this.me()
    return this.server.spaces.filter((s) => this.server.isMember(authId, s.id))
  }

  async membership() {
    this.check()
    const spaces = this.mySpaces()
    const ids = new Set(spaces.map((s) => s.id))
    return { spaces, members: this.server.members.filter((m) => ids.has(m.spaceId)).map((m) => ({ ...m })) }
  }

  async profiles() {
    this.check()
    const authId = this.me()
    const mySpaces = new Set(this.mySpaces().map((s) => s.id))
    const people = new Set(this.server.members.filter((m) => mySpaces.has(m.spaceId)).map((m) => m.userId))
    return this.server.profiles
      .filter((p) => p.authId === authId || people.has(p.id))
      .map((p): User => {
        const user: User = { id: p.id, name: p.name, color: p.color, createdAt: p.createdAt, updatedAt: p.updatedAt }
        if (p.avatar) user.avatar = p.avatar
        return user
      })
  }

  async pull(spaceId: string, since: string | null) {
    this.check()
    if (!this.server.isMember(this.me(), spaceId)) return []
    return [...this.server.records.values()]
      .filter((r) => r.space_id === spaceId && (!since || r.server_updated_at > since))
      .sort((a, b) => a.server_updated_at.localeCompare(b.server_updated_at))
      .map((r) => structuredClone(r))
  }

  async push(rows: PushRow[]): Promise<SkippedRow[]> {
    this.check()
    const authId = this.me()
    const { server } = this
    const me = server.userIdOf(authId) ?? ''
    for (const row of rows) {
      if (!server.isMember(authId, row.space_id)) throw new Error(`not a member of space ${row.space_id}`)
    }
    const skipped: SkippedRow[] = []
    const skip = (row: PushRow) => skipped.push({ space_id: row.space_id, id: row.id })
    for (let row of rows) {
      const role = server.roleOf(authId, row.space_id)
      // Keyed by space and id, as in supabase/002_records_key_per_space.sql.
      const key = `${row.space_id}:${row.id}`
      const existing = server.records.get(key)
      if (existing && existing.kind !== row.kind) {
        skip(row)
        continue
      }
      if (row.kind === 'comment') {
        if (existing?.deleted) {
          skip(row)
          continue
        }
        const author = existing?.data?.createdBy ?? me
        const mine = author === me || (row.deleted && role === 'owner')
        const task = row.data ? server.records.get(`${row.space_id}:${String(row.data.taskId)}`) : undefined
        const text = String(row.data?.text ?? '')
        const valid = row.deleted || (text.length >= 1 && text.length <= 5000 && task?.kind === 'task' && !task.deleted)
        if (!mine || !valid) {
          skip(row)
          continue
        }
        if (row.data) row = { ...row, data: this.rebuildComment(row.space_id, row.data, existing?.data ?? null, me, text) }
      } else if (role === 'viewer') {
        skip(row)
        continue
      }
      const at = new Date(Math.min(new Date(row.updated_at).getTime(), server.now().getTime())).toISOString()
      if (existing && existing.updated_at > at) {
        skip(row)
        continue
      }
      server.records.set(key, {
        ...structuredClone(row),
        data: row.deleted ? null : structuredClone(row.data),
        updated_at: at,
        server_updated_at: server.received(),
      })
      if (!row.deleted && row.data) this.notify(row.space_id, row.id, row.kind, row.data, existing, me)
    }
    return skipped
  }

  /** As 006_comments_fixes.sql stores it: the sender is the author, mentions only of people named in the text. */
  private rebuildComment(spaceId: string, data: Record<string, unknown>, before: Record<string, unknown> | null, me: string, text: string) {
    const { server } = this
    const sent = new Set(Array.isArray(data.mentions) ? data.mentions : [])
    const members = server.membersOf(spaceId)
    const mentions = server.profiles
      .filter((p) => sent.has(p.id) && members.has(p.id) && namesIn(text, p.name))
      .map((p) => p.id)
    const now = server.now().toISOString()
    const rebuilt: Record<string, unknown> = { taskId: data.taskId, text, mentions, createdBy: me, createdAt: before?.createdAt ?? now }
    if (before && before.text !== text) rebuilt.editedAt = now
    else if (before?.editedAt) rebuilt.editedAt = before.editedAt
    return rebuilt
  }

  private notify(spaceId: string, id: string, kind: string, data: Record<string, unknown>, existing: RemoteRow | undefined, me: string) {
    const { server } = this
    const before = existing?.data ?? null
    const members = server.membersOf(spaceId)
    const text = (v: unknown) => (typeof v === 'string' ? v : undefined)
    const add = (userId: string, what: NotificationKind, taskId: string, title: string, comment?: string) =>
      server.notifications.push({
        id: crypto.randomUUID(),
        user_id: userId,
        kind: what,
        actor_id: me,
        actor_name: server.profiles.find((p) => p.id === me)?.name ?? '',
        space_id: spaceId,
        task_id: taskId,
        task_title: title.slice(0, 200),
        text: comment?.slice(0, 300) ?? null,
        read: false,
        created_at: server.received(),
      })
    // A task moved from another space: its assignee already knew about it.
    if (kind === 'task' && (existing || !('movedFrom' in data))) {
      const to = assignmentRecipient(text(before?.assignedTo), text(data.assignedTo), me, members)
      if (to) add(to, 'assigned', id, text(data.title) ?? '')
    }
    if (kind === 'comment') {
      const taskId = text(data.taskId) ?? ''
      const task = server.records.get(`${spaceId}:${taskId}`)?.data
      if (!task) return
      const mentions = Array.isArray(data.mentions) ? data.mentions.filter((m): m is string => typeof m === 'string') : []
      const earlier = existing ? (Array.isArray(before?.mentions) ? before.mentions.filter((m): m is string => typeof m === 'string') : []) : undefined
      const recipients = commentRecipients(mentions, { createdBy: text(task.createdBy) ?? '', assignedTo: text(task.assignedTo) }, me, members, earlier)
      for (const r of recipients) add(r.userId, r.kind, taskId, text(task.title) ?? '', text(data.text))
    }
  }

  // Sharing

  async createSharedSpace(id: string, name: string) {
    this.check()
    const userId = this.server.userIdOf(this.me())
    if (!userId) throw new Error('not signed in')
    const now = this.server.now()
    this.server.spaces.push({ id, name, type: 'shared', createdAt: now, updatedAt: now })
    this.server.members.push({ spaceId: id, userId, role: 'owner' })
  }

  async deleteSharedSpace(id: string) {
    this.check()
    if (this.server.roleOf(this.me(), id) !== 'owner') throw new Error('only the owner deletes')
    const { server } = this
    server.spaces = server.spaces.filter((s) => s.id !== id)
    server.members = server.members.filter((m) => m.spaceId !== id)
    server.invites = server.invites.filter((i) => i.space_id !== id)
    server.notifications = server.notifications.filter((n) => n.space_id !== id)
    for (const [key, row] of server.records) if (row.space_id === id) server.records.delete(key)
  }

  async invites(): Promise<RemoteInvite[]> {
    this.check()
    const me = this.server.userIdOf(this.me())
    return this.server.invites
      .filter((i) => this.server.mayInvite(i.space_id, me))
      .map(({ token, space_id, email, role, expires_at }) => ({ token, space_id, email, role, expires_at }))
  }

  /** Inside the app only the account the invitation was bound to when first sent may answer it. */
  private answerable(invite: FakeInvite, authId: string) {
    const userId = this.server.userIdOf(authId)
    return !!userId && this.server.mayInvite(invite.space_id, invite.invited_by) && invite.invited_user === userId && invite.expires_at > this.server.now().toISOString()
  }

  async myInvites(): Promise<RemoteIncoming[]> {
    this.check()
    const authId = this.me()
    return this.server.invites
      .filter((i) => this.answerable(i, authId))
      .map((i) => ({ id: i.id, space_name: i.space_name, inviter_name: i.inviter_name, role: i.role }))
  }

  async inviteByToken(token: string): Promise<LinkInvite | null> {
    this.check()
    const { server } = this
    const invite = server.invites.find((i) => i.token === token && i.email === server.emailOf(this.me()).toLowerCase() && server.mayInvite(i.space_id, i.invited_by))
    return invite ? { spaceName: invite.space_name, inviterName: invite.inviter_name, role: invite.role } : null
  }

  async inviteMember(spaceId: string, email: string, role: InviteRole, name: string): Promise<InviteResult> {
    this.check()
    const authId = this.me()
    const { server } = this
    const myRole = server.roleOf(authId, spaceId)
    if (myRole !== 'owner' && myRole !== 'editor') throw new Error('only owners and editors invite')
    const address = email.trim().toLowerCase()
    const account = server.accounts.get(address)
    const invitedId = account ? server.userIdOf(account.authId) : undefined
    if (invitedId && server.members.some((m) => m.spaceId === spaceId && m.userId === invitedId)) return { kind: 'already-member' }
    const earlier = server.invites.find((i) => i.space_id === spaceId && i.email === address)
    server.invites = server.invites.filter((i) => i !== earlier)
    const token = crypto.randomUUID()
    const inviter = server.profiles.find((p) => p.authId === authId)?.name ?? ''
    const expires = new Date(server.now().getTime() + 7 * 86_400_000).toISOString()
    server.invites.push({
      token,
      id: earlier?.id ?? crypto.randomUUID(),
      invited_user: earlier ? earlier.invited_user : (invitedId ?? null),
      invited_by: server.userIdOf(authId) ?? '',
      space_id: spaceId,
      email: address,
      role,
      inviter_name: inviter,
      space_name: name,
      created_at: server.received(),
      expires_at: expires,
    })
    return { kind: 'sent', token }
  }

  private join(invite: FakeInvite, authId: string) {
    const { server } = this
    const userId = server.userIdOf(authId)
    if (!userId) throw new Error('not signed in')
    if (!server.isMember(authId, invite.space_id)) server.members.push({ spaceId: invite.space_id, userId, role: invite.role })
    server.invites = server.invites.filter((i) => i.token !== invite.token)
  }

  async acceptInvite(token: string) {
    this.check()
    const authId = this.me()
    const { server } = this
    const invite = server.invites.find(
      (i) => i.token === token && i.email === server.emailOf(authId).toLowerCase() && i.expires_at > server.now().toISOString() && server.mayInvite(i.space_id, i.invited_by),
    )
    if (!invite) throw new Error('invite not found')
    this.join(invite, authId)
  }

  async acceptInviteById(id: string) {
    this.check()
    const authId = this.me()
    const invite = this.server.invites.find((i) => i.id === id && this.answerable(i, authId))
    if (!invite) throw new Error('invite not found')
    this.join(invite, authId)
  }

  async declineInvite(id: string) {
    this.check()
    const email = this.server.emailOf(this.me()).toLowerCase()
    this.server.invites = this.server.invites.filter((i) => !(i.id === id && i.email === email))
  }

  async revokeInvite(token: string) {
    this.check()
    const authId = this.me()
    const { server } = this
    server.invites = server.invites.filter((i) => {
      const role = server.roleOf(authId, i.space_id)
      return !(i.token === token && (role === 'owner' || role === 'editor'))
    })
  }

  async setMemberRole(spaceId: string, userId: string, role: InviteRole) {
    this.check()
    if (this.server.roleOf(this.me(), spaceId) !== 'owner') throw new Error('only the owner changes roles')
    for (const m of this.server.members) if (m.spaceId === spaceId && m.userId === userId && m.role !== 'owner') m.role = role
    this.dropInvitesOf(spaceId, userId)
  }

  private dropInvitesOf(spaceId: string, userId: string) {
    const { server } = this
    if (!server.mayInvite(spaceId, userId)) server.invites = server.invites.filter((i) => i.space_id !== spaceId || i.invited_by !== userId)
  }

  async removeMember(spaceId: string, userId: string) {
    this.check()
    const authId = this.me()
    const { server } = this
    if (server.roleOf(authId, spaceId) !== 'owner' && server.userIdOf(authId) !== userId) throw new Error('not allowed')
    server.members = server.members.filter((m) => !(m.spaceId === spaceId && m.userId === userId && m.role !== 'owner'))
    this.dropInvitesOf(spaceId, userId)
  }

  async notifications(): Promise<RemoteNotification[]> {
    this.check()
    const authId = this.me()
    const { server } = this
    const me = server.userIdOf(authId)
    return server.notifications
      .filter((n) => n.user_id === me && server.isMember(authId, n.space_id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 50)
      .map((n): RemoteNotification => {
        const copy: Partial<FakeNotification> = { ...n }
        delete copy.user_id
        return copy as RemoteNotification
      })
  }

  async readNotifications(ids: string[] | null) {
    this.check()
    const me = this.server.userIdOf(this.me())
    for (const n of this.server.notifications) if (n.user_id === me && (!ids || ids.includes(n.id))) n.read = true
  }

  // Calendars: no links, and iCloud that takes the password 'abcd-efgh-ijkl-mnop'.

  async listCalendars(): Promise<RemoteCalendar[]> {
    return []
  }

  async addCalendar(): Promise<RemoteCalendar> {
    throw new Error('Links are not supported by the test server')
  }

  async removeCalendar() {}

  async fetchFeed() {
    return { ok: false as const, error: 'unreachable' as const }
  }

  async listAccounts(): Promise<RemoteCalendarAccount[]> {
    this.check()
    const authId = this.me()
    return this.server.calendarAccounts.filter((a) => a.authId === authId).map(({ id, provider, login }) => ({ id, provider, login }))
  }

  async connectICloud(login: string, password: string) {
    this.check()
    const authId = this.me()
    if (password.trim() !== FAKE_APPLE_PASSWORD) return { ok: false as const, error: 'bad-credentials' as const }
    const address = login.trim().toLowerCase()
    const existing = this.server.calendarAccounts.find((a) => a.authId === authId && a.login === address)
    if (existing) return { ok: true as const, id: existing.id }
    const id = crypto.randomUUID()
    this.server.calendarAccounts.push({ id, provider: 'icloud', login: address, authId })
    return { ok: true as const, id }
  }

  async removeAccount(id: string) {
    this.check()
    const authId = this.me()
    this.server.calendarAccounts = this.server.calendarAccounts.filter((a) => !(a.id === id && a.authId === authId))
  }

  async fetchAccount(id: string): Promise<AccountOutcome> {
    this.check()
    const authId = this.me()
    if (!this.server.calendarAccounts.some((a) => a.id === id && a.authId === authId)) return { ok: false, error: 'feed-gone' }
    const day = this.server.now()
    const at = (offsetDays: number, hour: number) => {
      const d = new Date(day.getFullYear(), day.getMonth(), day.getDate() + offsetDays, hour)
      return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}T${String(hour).padStart(2, '0')}0000`
    }
    const ics = (events: [string, number, number][]) =>
      ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap(([title, offset, hour]) => [
        'BEGIN:VEVENT', `UID:${title}-${offset}`, `SUMMARY:${title}`, `DTSTART:${at(offset, hour)}`, `DTEND:${at(offset, hour + 1)}`, 'END:VEVENT',
      ]), 'END:VCALENDAR'].join('\r\n')
    return {
      ok: true,
      calendars: [
        { key: '/demo/home/', name: 'Личное', ics: ics([['Йога', 0, 9], ['Врач', 2, 15]]) },
        { key: '/demo/family/', name: 'Семейное', ics: ics([['Ужин у мамы', 1, 19]]) },
        { key: '/demo/project/', name: 'Проект', ics: ics([['Созвон Проект', 0, 12]]) },
      ],
    }
  }

  // Feedback, with the main rules of 015_feedback.sql.

  private isProductOwner() {
    return this.server.productOwners.includes(this.me())
  }

  private ownerOnly() {
    this.check()
    if (!this.isProductOwner()) throw new Error('not allowed')
  }

  async feedbackAccess() {
    this.check()
    const owner = this.isProductOwner()
    return { owner, newCount: owner ? this.server.feedback.filter((f) => f.status === 'new').length : 0 }
  }

  async sendFeedback(draft: FeedbackDraft): Promise<FeedbackOutcome> {
    if (!this.online) return { ok: false, error: 'network' }
    const { server } = this
    const authorId = server.userIdOf(this.me())
    if (!authorId) return { ok: false, error: 'signed-out' }
    if (server.feedback.some((f) => f.id === draft.id)) return { ok: true, screenshotKept: true }
    const hourAgo = new Date(server.now().getTime() - 3_600_000).toISOString()
    if (server.feedback.filter((f) => f.authorId === authorId && f.createdAt > hourAgo).length >= 5) return { ok: false, error: 'rate-limit' }
    server.feedback.push({
      ...draft,
      number: Math.max(0, ...server.feedback.map((f) => f.number)) + 1,
      authorId,
      createdAt: server.now().toISOString(),
      hasScreenshot: draft.screenshot !== undefined,
      status: 'new',
      priority: 0,
      note: '',
      duplicateOf: null,
    })
    return { ok: true, screenshotKept: true }
  }

  async listFeedback(filter: FeedbackFilter, before: number | null, limit: number): Promise<Feedback[]> {
    this.ownerOnly()
    const { server } = this
    return server.feedback
      .filter((f) => (filter.category === 'any' || f.category === filter.category) && (filter.status === 'any' || f.status === filter.status))
      .filter((f) => before === null || f.number < before)
      .sort((a, b) => b.number - a.number)
      .slice(0, limit)
      .map((f) => {
        const author = server.profiles.find((p) => p.id === f.authorId)
        return {
          ...f,
          createdAt: new Date(f.createdAt),
          authorName: author?.name ?? '',
          authorEmail: server.emailOf(author?.authId ?? ''),
          duplicates: server.feedback.filter((d) => d.duplicateOf === f.number).length,
        }
      })
  }

  async feedbackScreenshot(id: string) {
    this.ownerOnly()
    return this.server.feedback.find((f) => f.id === id)?.screenshot ?? null
  }

  async updateFeedback(id: string, triage: FeedbackTriage) {
    this.ownerOnly()
    const item = this.server.feedback.find((f) => f.id === id)
    if (!item) return
    let duplicateOf = triage.duplicateOf
    if (duplicateOf !== null) {
      const original = this.server.feedback.find((f) => f.number === duplicateOf)
      duplicateOf = original?.duplicateOf ?? original?.number ?? null
      if (duplicateOf === null || duplicateOf === item.number) throw new Error('bad original')
      for (const f of this.server.feedback) if (f.duplicateOf === item.number) f.duplicateOf = duplicateOf
    }
    Object.assign(item, triage, { duplicateOf })
  }

  async deleteFeedback(id: string) {
    this.ownerOnly()
    this.server.feedback = this.server.feedback.filter((f) => f.id !== id)
  }

  async updateProfile(name: string, avatar: string | null) {
    this.check()
    const profile = this.server.profiles.find((p) => p.authId === this.me())
    if (!profile) return
    profile.name = name
    if (avatar) profile.avatar = avatar
    else delete profile.avatar
  }
}

/** The app-specific password the test server's iCloud takes. */
export const FAKE_APPLE_PASSWORD = 'abcd-efgh-ijkl-mnop'

/** Shaped like a real session token: the engine reads the user id from its middle part. */
export function fakeJwt(sub: string): string {
  const part = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${part({ alg: 'none' })}.${part({ sub, n: crypto.randomUUID() })}.sig`
}
