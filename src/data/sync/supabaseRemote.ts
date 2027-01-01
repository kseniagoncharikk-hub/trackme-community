import { createClient, isAuthApiError, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js'
import type { Feedback, FeedbackDraft, FeedbackFilter, FeedbackTriage } from '@/domain/feedback'
import type { InviteRole } from '@/domain/sharing'
import type { Member, Role, Space, SpaceType, User } from '@/domain/types'
import type { AuthError, CalendarError, FeedbackError, FeedbackOutcome, FeedbackService, InviteResult, LinkInvite } from '../repositories'
import type { AccountCalendar, AccountOutcome, CalendarRemote, FeedOutcome, RemoteCalendar, RemoteCalendarAccount } from './calendars'
import type { AuthOutcome, Claim, PushRow, Remote, RemoteRow, SkippedRow } from './remote'
import type { RemoteIncoming, RemoteInvite, RemoteNotification, SharingRemote } from './sharing'

const PAGE = 1000
/** The bell shows this many at most. */
const NOTIFICATIONS = 50

/** The proxy's error codes (api/calendar.ts) as the app's. */
const FEED_ERRORS: Record<string, CalendarError> = {
  'signed-out': 'signed-out',
  'not-allowed': 'not-allowed',
  'not-found': 'feed-gone',
  'feed-gone': 'feed-gone',
  'too-large': 'too-large',
  'not-calendar': 'not-calendar',
  unreachable: 'unreachable',
  'bad-credentials': 'bad-credentials',
  'bad-password': 'bad-password',
  'not-configured': 'not-configured',
}

/** Supabase in the shape the sync engine expects. All server access lives here. */
export class SupabaseRemote implements Remote, CalendarRemote, SharingRemote, FeedbackService {
  private readonly client: SupabaseClient
  /** Where supabase-js keeps the session: its default name, so consent.ts shares it. */
  private readonly storageKey: string

  constructor(url: string, key: string) {
    this.storageKey = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`
    this.client = createClient(url, key, {
      // Redirects come from the reset and confirmation emails; the account store reads them itself.
      // Implicit flow: the link must work on another device than the one that asked for it.
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'implicit', storageKey: this.storageKey },
    })
  }

  async signUp(email: string, password: string, name: string, captchaToken?: string, termsVersion?: string): Promise<AuthOutcome> {
    try {
      const { data, error } = await this.client.auth.signUp({
        email,
        password,
        options: { captchaToken, data: { name, ...(termsVersion ? { terms_version: termsVersion } : {}) }, emailRedirectTo: confirmReturn() },
      })
      if (error) return { ok: false, error: authError(error) }
      // No session means the project still requires confirming the email.
      if (!data.session || !data.user) return { ok: false, error: 'confirm-email' }
      return { ok: true, user: { id: data.user.id, email: data.user.email ?? email } }
    } catch (error) {
      return { ok: false, error: authError(error) }
    }
  }

  async signIn(email: string, password: string, captchaToken?: string): Promise<AuthOutcome> {
    try {
      const { data, error } = await this.client.auth.signInWithPassword({ email, password, options: { captchaToken } })
      if (error) return { ok: false, error: authError(error) }
      const name: unknown = data.user.user_metadata.name
      return { ok: true, user: { id: data.user.id, email: data.user.email ?? email, name: typeof name === 'string' && name ? name : undefined } }
    } catch (error) {
      return { ok: false, error: authError(error) }
    }
  }

  async resendConfirmation(email: string, captchaToken?: string): Promise<AuthError | null> {
    try {
      const { error } = await this.client.auth.resend({ type: 'signup', email, options: { captchaToken, emailRedirectTo: confirmReturn() } })
      return error ? authError(error) : null
    } catch (error) {
      return authError(error)
    }
  }

  async requestPasswordReset(email: string, redirectTo: string, captchaToken?: string): Promise<AuthError | null> {
    try {
      const { error } = await this.client.auth.resetPasswordForEmail(email, { redirectTo, captchaToken })
      return error ? authError(error) : null
    } catch (error) {
      return authError(error)
    }
  }

  async startRecovery(accessToken: string, refreshToken: string): Promise<AuthOutcome> {
    try {
      const { data, error } = await this.client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken })
      if (error) return { ok: false, error: isAuthRetryableFetchError(error) ? 'network' : 'link-expired' }
      if (!data.user) return { ok: false, error: 'link-expired' }
      return { ok: true, user: { id: data.user.id, email: data.user.email ?? '' } }
    } catch (error) {
      return { ok: false, error: authError(error) }
    }
  }

  async updatePassword(password: string): Promise<AuthError | null> {
    try {
      const { error } = await this.client.auth.updateUser({ password })
      return error ? authError(error) : null
    } catch (error) {
      return authError(error)
    }
  }

  async signOut() {
    // Local scope: other devices of the same account stay signed in.
    // Offline it would retry for half a minute, and closing the page meanwhile would leave the session here.
    const offline = globalThis.navigator?.onLine === false
    const { error } = offline ? { error: true } : await this.client.auth.signOut({ scope: 'local' })
    // With an expired session and no network supabase-js gives up before removing it, and the next
    // person at this browser would have its refresh token.
    if (error) for (const suffix of ['', '-user', '-code-verifier']) globalThis.localStorage?.removeItem(this.storageKey + suffix)
  }

  async authUser() {
    const { data, error } = await this.client.auth.getUser()
    if (error) {
      // Offline isn't signed out: let the caller treat it as a failed sync.
      if (isAuthRetryableFetchError(error)) throw error
      return null
    }
    return { id: data.user.id, email: data.user.email ?? '' }
  }

  async claim(user: User, space: Space): Promise<Claim> {
    const { data, error } = await this.client.rpc('claim_account', {
      p_user: { id: user.id, name: user.name, color: user.color },
      p_space: { id: space.id, name: space.name },
    })
    if (error) throw error
    if (!isClaim(data)) throw new Error('Unexpected claim_account response')
    return data
  }

  async membership() {
    // Every member row of my spaces, each with its space: both in one request.
    const { data, error } = await this.client
      .from('space_members')
      .select('space_id, user_id, role, spaces(id, name, type, created_at, updated_at)')
    if (error) throw error
    const rows = data as unknown as { space_id: string; user_id: string; role: Role; spaces: SpaceRow | null }[]
    const spaces = new Map<string, Space>()
    for (const { spaces: r } of rows) {
      if (r && !spaces.has(r.id)) {
        spaces.set(r.id, { id: r.id, name: r.name, type: r.type, createdAt: new Date(r.created_at), updatedAt: new Date(r.updated_at) })
      }
    }
    const members: Member[] = rows.map((r) => ({ spaceId: r.space_id, userId: r.user_id, role: r.role }))
    return { spaces: [...spaces.values()], members }
  }

  async profiles(): Promise<User[]> {
    const { data, error } = await this.client.from('profiles').select('id, name, color, avatar, created_at, updated_at')
    if (error) throw error
    return (data as ProfileRow[]).map((r) => {
      const user: User = { id: r.id, name: r.name, color: r.color, createdAt: new Date(r.created_at), updatedAt: new Date(r.updated_at) }
      if (r.avatar) user.avatar = r.avatar
      return user
    })
  }

  // Sharing

  async createSharedSpace(id: string, name: string) {
    await this.call('create_shared_space', { p_id: id, p_name: name })
  }

  async deleteSharedSpace(id: string) {
    await this.call('delete_shared_space', { p_space: id })
  }

  async invites(): Promise<RemoteInvite[]> {
    const { data, error } = await this.client.from('invites').select('token, space_id, email, role, expires_at')
    if (error) throw error
    return data as RemoteInvite[]
  }

  async myInvites(): Promise<RemoteIncoming[]> {
    return ((await this.call('my_invites', {})) ?? []) as RemoteIncoming[]
  }

  async inviteByToken(token: string): Promise<LinkInvite | null> {
    const data = await this.call('invite_by_token', { p_token: token })
    return typeof data === 'object' && data !== null ? (data as LinkInvite) : null
  }

  async inviteMember(spaceId: string, email: string, role: InviteRole, name: string): Promise<InviteResult> {
    const data = await this.call('invite_member', { p_space: spaceId, p_email: email, p_role: role, p_name: name })
    const v = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
    if (v.alreadyMember === true) return { kind: 'already-member' }
    if (typeof v.token !== 'string') throw new Error('Unexpected invite_member response')
    return { kind: 'sent', token: v.token }
  }

  async acceptInvite(token: string) {
    await this.call('accept_invite', { p_token: token })
  }

  async acceptInviteById(id: string) {
    await this.call('accept_invite_by_id', { p_id: id })
  }

  async declineInvite(id: string) {
    await this.call('decline_invite', { p_id: id })
  }

  async revokeInvite(token: string) {
    await this.call('revoke_invite', { p_token: token })
  }

  async setMemberRole(spaceId: string, userId: string, role: InviteRole) {
    await this.call('set_member_role', { p_space: spaceId, p_user: userId, p_role: role })
  }

  async removeMember(spaceId: string, userId: string) {
    await this.call('remove_member', { p_space: spaceId, p_user: userId })
  }

  async updateProfile(name: string, avatar: string | null) {
    await this.call('update_profile', { p_name: name, p_avatar: avatar })
  }

  async notifications(): Promise<RemoteNotification[]> {
    const { data, error } = await this.client
      .from('notifications')
      .select('id, kind, actor_id, actor_name, space_id, task_id, task_title, text, read, created_at')
      .order('created_at', { ascending: false })
      .limit(NOTIFICATIONS)
    if (error) throw error
    return data as RemoteNotification[]
  }

  async readNotifications(ids: string[] | null) {
    await this.call('read_notifications', { p_ids: ids })
  }

  // Feedback

  async feedbackAccess() {
    const { data, error } = await this.client.rpc('feedback_access')
    // No such function: 015_feedback.sql isn't applied.
    if (error?.code === 'PGRST202') return null
    if (error) throw error
    const v = data as { owner?: unknown; new?: unknown } | null
    return { owner: v?.owner === true, newCount: Number(v?.new ?? 0) }
  }

  async sendFeedback(draft: FeedbackDraft): Promise<FeedbackOutcome> {
    const { data, error } = await this.client.rpc('send_feedback', {
      p_id: draft.id,
      p_category: draft.category,
      p_text: draft.text,
      p_app_version: draft.appVersion,
      p_device: draft.device,
      p_browser: draft.browser,
      p_screenshot: draft.screenshot ?? null,
    })
    if (!error) return { ok: true, screenshotKept: data !== false }
    console.error('Sending feedback failed', error)
    return { ok: false, error: feedbackError(error) }
  }

  async listFeedback(filter: FeedbackFilter, before: number | null, limit: number): Promise<Feedback[]> {
    const data = await this.call('list_feedback', {
      p_category: filter.category === 'any' ? null : filter.category,
      p_status: filter.status === 'any' ? null : filter.status,
      p_before: before,
      p_limit: limit,
    })
    return (data as FeedbackRow[]).map((r) => ({
      id: r.id,
      number: r.number,
      category: r.category,
      text: r.text,
      appVersion: r.app_version,
      device: r.device,
      browser: r.browser,
      createdAt: new Date(r.created_at),
      authorId: r.author_id,
      authorName: r.author_name,
      authorEmail: r.author_email ?? '',
      hasScreenshot: r.has_screenshot,
      duplicates: r.duplicates,
      status: r.status,
      priority: r.priority,
      note: r.note,
      duplicateOf: r.duplicate_of,
    }))
  }

  async feedbackScreenshot(id: string) {
    return (await this.call('feedback_screenshot', { p_id: id })) as string | null
  }

  async updateFeedback(id: string, triage: FeedbackTriage) {
    await this.call('update_feedback', {
      p_id: id,
      p_status: triage.status,
      p_priority: triage.priority,
      p_note: triage.note,
      p_duplicate_of: triage.duplicateOf,
    })
  }

  async deleteFeedback(id: string) {
    await this.call('delete_feedback', { p_id: id })
  }

  private async call(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await this.client.rpc(fn, args)
    if (error) throw error
    return data
  }

  async listCalendars(): Promise<RemoteCalendar[]> {
    const { data, error } = await this.client.from('calendars').select('id, name, url').order('created_at')
    if (error) throw error
    return data as RemoteCalendar[]
  }

  async addCalendar(name: string, url: string): Promise<RemoteCalendar> {
    const { data, error } = await this.client.from('calendars').insert({ name, url }).select('id, name, url').single()
    if (error) throw error
    return data as RemoteCalendar
  }

  async removeCalendar(id: string): Promise<void> {
    const { error } = await this.client.from('calendars').delete().eq('id', id)
    if (error) throw error
  }

  async fetchFeed(id: string): Promise<FeedOutcome> {
    const answer = await this.proxy({ id })
    if (!answer.ok) return answer
    return { ok: true, ics: await answer.response.text() }
  }

  async listAccounts(): Promise<RemoteCalendarAccount[]> {
    const { data, error } = await this.client.from('calendar_accounts').select('id, provider, login').order('created_at')
    if (error) throw error
    return data as RemoteCalendarAccount[]
  }

  async connectICloud(login: string, password: string) {
    const answer = await this.proxy({ connect: 'icloud', login, password })
    if (!answer.ok) return answer
    const body: unknown = await answer.response.json().catch(() => null)
    const id = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).id : undefined
    return typeof id === 'string' ? { ok: true as const, id } : { ok: false as const, error: 'unknown' as const }
  }

  async removeAccount(id: string): Promise<void> {
    const { error } = await this.client.from('calendar_accounts').delete().eq('id', id)
    if (error) throw error
  }

  async fetchAccount(id: string): Promise<AccountOutcome> {
    const answer = await this.proxy({ account: id })
    if (!answer.ok) return answer
    const body: unknown = await answer.response.json().catch(() => null)
    const list = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).calendars : undefined
    if (!Array.isArray(list)) return { ok: false, error: 'unknown' }
    const calendars = list.filter(
      (c): c is AccountCalendar =>
        typeof c === 'object' && c !== null && ['key', 'name', 'ics'].every((k) => typeof (c as Record<string, unknown>)[k] === 'string'),
    )
    return { ok: true, calendars }
  }

  /** A request to the calendar proxy (api/calendar.ts) with the session token; its error codes as the app's. */
  private async proxy(body: Record<string, unknown>): Promise<{ ok: true; response: Response } | { ok: false; error: CalendarError }> {
    const { data } = await this.client.auth.getSession()
    const token = data.session?.access_token
    if (!token) return { ok: false, error: 'signed-out' }
    let response: Response
    try {
      response = await fetch('/api/calendar', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    } catch {
      return { ok: false, error: 'network' }
    }
    if (response.ok) return { ok: true, response }
    const answer: unknown = await response.json().catch(() => null)
    const code = typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>).error : undefined
    return { ok: false, error: FEED_ERRORS[String(code)] ?? 'unknown' }
  }

  async pull(spaceId: string, since: string | null): Promise<RemoteRow[]> {
    const rows: RemoteRow[] = []
    // Keyset, not offsets: a row updated between two pages moves to the end, and an offset
    // would then skip the row that slid into its place.
    let after: { at: string; id: string } | null = null
    for (;;) {
      let query = this.client.from('records').select('*').eq('space_id', spaceId)
      if (after) {
        query = query.or(`server_updated_at.gt."${after.at}",and(server_updated_at.eq."${after.at}",id.gt."${after.id}")`)
      } else if (since) {
        query = query.gt('server_updated_at', since)
      }
      const { data, error } = await query.order('server_updated_at').order('id').limit(PAGE)
      if (error) throw error
      const page = data as RemoteRow[]
      rows.push(...page)
      const last = page.at(-1)
      if (!last || page.length < PAGE) return rows
      after = { at: last.server_updated_at, id: last.id }
    }
  }

  async push(rows: PushRow[]): Promise<SkippedRow[]> {
    const { data, error } = await this.client.rpc('push_records', { p_rows: rows })
    if (error) throw error
    // Null before 006_comments_fixes.sql, when the server didn't report skipped rows.
    return Array.isArray(data) ? (data as SkippedRow[]) : []
  }
}

interface FeedbackRow {
  id: string
  number: number
  category: Feedback['category']
  text: string
  app_version: string
  device: Feedback['device']
  browser: string
  created_at: string
  author_id: string
  author_name: string
  author_email: string | null
  has_screenshot: boolean
  duplicates: number
  status: Feedback['status']
  priority: Feedback['priority']
  note: string
  duplicate_of: number | null
}

function feedbackError(error: { code?: string; message: string }): FeedbackError {
  if (error.message === 'too often') return 'rate-limit'
  // PGRST3xx: the token is missing or expired.
  if (error.message === 'not signed in' || error.code?.startsWith('PGRST3') || error.code === '42501') return 'signed-out'
  // supabase-js reports a request that never arrived as an error without a code.
  return error.code ? 'unknown' : 'network'
}

interface SpaceRow {
  id: string
  name: string
  type: SpaceType
  created_at: string
  updated_at: string
}

interface ProfileRow {
  id: string
  name: string
  color: string
  avatar: string | null
  created_at: string
  updated_at: string
}

function isClaim(value: unknown): value is Claim {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.created === 'boolean' && typeof v.userId === 'string' && typeof v.spaceId === 'string'
}

/** The confirmation link returns to the front page; the reset one to the settings. */
const confirmReturn = () => globalThis.location?.origin

function authError(error: unknown): AuthError {
  if (isAuthRetryableFetchError(error) || error instanceof TypeError) return 'network'
  if (!isAuthApiError(error)) return 'unknown'
  switch (error.code) {
    case 'captcha_failed':
      return 'captcha-failed'
    case 'invalid_credentials':
    case 'user_not_found':
      return 'invalid-credentials'
    case 'user_already_exists':
    case 'email_exists':
      return 'email-taken'
    case 'weak_password':
      return 'weak-password'
    case 'email_address_invalid':
    case 'validation_failed':
      return 'invalid-email'
    case 'email_not_confirmed':
      return 'confirm-email'
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return 'rate-limit'
    case 'signup_disabled':
      return 'signup-closed'
    case 'same_password':
      return 'same-password'
    case 'session_expired':
    case 'session_not_found':
    case 'refresh_token_not_found':
    case 'otp_expired':
      return 'link-expired'
    default:
      return 'unknown'
  }
}
