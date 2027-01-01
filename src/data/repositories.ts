import type { BackupData } from '@/domain/backup'
import type { Session } from '@/domain/session'
import type { Feedback, FeedbackDraft, FeedbackFilter, FeedbackTriage } from '@/domain/feedback'
import type { InviteRole } from '@/domain/sharing'
import type { AppNotification } from '@/domain/notifications'
import type { Comment, Folder, List, Member, OwnedKeys, Settings, Space, Tag, Task, User } from '@/domain/types'

/** Who is writing, and their personal space: where new records go unless their parent is shared. */
export interface DataContext {
  spaceId: string
  userId: string
}

/** What callers provide; ownership and timestamps are stamped by the repository. */
export type Draft<T> = Omit<T, 'id' | OwnedKeys>

export interface Repository<T extends { id: string }> {
  /** Records of every space the user is in. */
  getAll(): Promise<T[]>
  getById(id: string): Promise<T | undefined>
  create(draft: Draft<T>): Promise<T>
  /** Bumps `updatedAt`. `undefined` values in the patch remove the field. */
  update(id: string, patch: Partial<Draft<T>>): Promise<void>
  delete(id: string): Promise<void>
}

export interface TaskRepository extends Repository<Task> {
  updateMany(ids: string[], patch: Partial<Draft<Task>>): Promise<void>
  deleteMany(ids: string[]): Promise<void>
  /**
   * Moves tasks into a list of another space (personal ↔ shared). They get new ids there;
   * returns old id → new id.
   */
  moveAcross(ids: string[], listId: string): Promise<Map<string, string>>
}

export interface ListRepository extends Repository<List> {
  /** Returns the space's Inbox, creating it if missing. */
  ensureInbox(): Promise<List>
  /** Deletes the list and all its tasks; returns ids of deleted tasks. */
  deleteWithTasks(id: string): Promise<string[]>
}

export interface FolderRepository extends Repository<Folder> {
  /** Deletes the folder; its lists and subfolders move up one level. */
  deleteKeepingContents(id: string): Promise<void>
}

export interface TagRepository extends Repository<Tag> {
  /** Deletes the tag and removes it from every task. */
  deleteAndDetach(id: string): Promise<void>
}

export interface SessionRepository {
  /** The local user and their current space; created on first run. */
  ensureLocal(): Promise<Session>
}

export interface SettingsRepository {
  /** Stored settings may predate newer fields, hence Partial. */
  load(): Promise<Partial<Settings> | undefined>
  save(settings: Settings): Promise<void>
}

export interface BackupRepository {
  /** The current space with everything in it, plus all known users. */
  exportAll(): Promise<{ space: Space; data: BackupData }>
  /** Replaces the current space's tasks, lists, folders and tags in one transaction; upserts users. */
  replaceAll(data: BackupData): Promise<void>
}

export interface Account {
  email: string
  userId: string
}

export type AuthError =
  | 'captcha-failed'
  | 'invalid-credentials'
  | 'email-taken'
  | 'weak-password'
  | 'invalid-email'
  | 'confirm-email'
  | 'network'
  | 'not-configured'
  | 'unknown'
  /** Too many emails: the server limits how often it sends them. */
  | 'rate-limit'
  | 'same-password'
  /** A password reset link that is used up, too old or broken. */
  | 'link-expired'
  /** A reset link for another account than the one signed in on this device. */
  | 'other-account'
  | 'signup-closed'

/** What a page load found in its address after following a reset link from an email. */
export type RecoveryLink = { kind: 'none' } | { kind: 'ready'; email: string } | { kind: 'failed'; error: AuthError }

export type SignInResult =
  | { ok: true }
  /** Signed in, but this device has its own tasks: the caller asks what to do and calls `resolveDeviceData`. */
  | { ok: 'choose'; deviceTasks: number }
  /**
   * The device still holds another account, with changes its server never got. They can't go into
   * this one: `resolveDeviceData(false)` drops them and signs in, `cancelSignIn` leaves them alone.
   */
  | { ok: 'other-account'; unsent: number }
  | { ok: false; error: AuthError }

export interface SyncResult {
  pushed: number
  /** Records that changed locally because of the pull; 0 means the stores don't need a reload. */
  pulled: number
}

/** Thrown by `sync` when the server no longer accepts this device's sign-in. */
export class SignedOutError extends Error {
  constructor() {
    super('Signed out on the server')
    this.name = 'SignedOutError'
  }
}

/**
 * Sign-in and sync. The local database stays the source of truth for the UI;
 * the account only adds a copy on the server and other devices.
 */
export interface AccountService {
  /** False when the app was built without server settings: everything stays local. */
  readonly configured: boolean
  current(): Promise<Account | null>
  signUp(email: string, password: string, name: string, captchaToken?: string, termsVersion?: string): Promise<SignInResult>
  signIn(email: string, password: string, captchaToken?: string): Promise<SignInResult>
  /** Sends the confirmation email of a new account once more. */
  resendConfirmation(email: string, captchaToken?: string): Promise<AuthError | null>
  /** After `choose`: add this device's tasks to the account, or drop them. */
  resolveDeviceData(keep: boolean): Promise<void>
  /** After `other-account`: back to the sign-in form, the device's account untouched. */
  cancelSignIn(): Promise<void>
  /** Changes made here that the server doesn't have yet. */
  pendingChanges(): Promise<number>
  /** Sends what's pending, then fetches what others changed. */
  sync(): Promise<SyncResult>
  /** Wipes this device's copy of the account; settings stay. */
  signOut(): Promise<void>
  /** Emails a link that brings the user back to `returnTo` to set a new password. */
  requestPasswordReset(email: string, returnTo: string, captchaToken?: string): Promise<AuthError | null>
  /** Reads the reset link from the URL hash; on `ready` the user can set a new password. */
  openRecoveryLink(hash: string): Promise<RecoveryLink>
  /**
   * After `openRecoveryLink`: saves the new password. Signs in only a device already in
   * that account; anywhere else the user signs in as usual, so a link sent by someone
   * else can't pull this device into their account.
   */
  setNewPassword(password: string): Promise<{ ok: true; signedIn: boolean } | { ok: false; error: AuthError }>
  /** Leaves the reset link unused and drops its session, unless this device is in that account. */
  cancelRecovery(): Promise<void>
}

/** Why a calendar subscription couldn't be added or refreshed. */
export type CalendarError =
  /** Not a Google, iCloud or Outlook calendar link. */
  | 'not-allowed'
  /** The service answered that the link no longer works: changed, reset or made private. */
  | 'feed-gone'
  /** The link opens something else, like a sign-in page. */
  | 'not-calendar'
  | 'too-large'
  | 'unreachable'
  | 'network'
  | 'signed-out'
  /** Apple didn't take the Apple ID with this password, or no longer does (the password was deleted). */
  | 'bad-credentials'
  /** Not an app-specific password. */
  | 'bad-password'
  /** The server isn't set up to keep passwords; see DEPLOY.md. */
  | 'not-configured'
  | 'unknown'

/** A subscribed calendar as the device knows it; the secret link stays on the server. */
export interface CalendarSubscription {
  id: string
  name: string
  /** Which service, for showing: `calendar.google.com`. */
  host: string
  /** Set for a calendar that came with a connected account. */
  account?: { id: string; login: string }
  /** Last successful download. */
  fetchedAt?: Date
  /** Why the last refresh failed; the previous download stays in use. */
  error?: CalendarError
}

export interface CalendarFeed {
  subscription: CalendarSubscription
  /** The calendar file from the last successful download. */
  ics?: string
}

/**
 * Meetings from the user's other calendars, read-only. The list lives with the
 * account; the downloaded files are cached on the device so they show offline.
 */
export interface CalendarService {
  /** False without a server: subscriptions need the proxy and an account. */
  readonly available: boolean
  /** What the device has, without the network. */
  cached(): Promise<CalendarFeed[]>
  /** Takes the list from the server and downloads every calendar; on failure keeps the last copy. */
  refresh(): Promise<CalendarFeed[]>
  /** Saves the subscription only if the calendar downloads. */
  add(name: string, url: string): Promise<CalendarError | null>
  remove(id: string): Promise<void>
  /** Connects iCloud with an Apple ID and an app-specific password; all its calendars come at once. */
  connectICloud(login: string, password: string): Promise<CalendarError | null>
  /** Forgets the account and its calendars. */
  removeAccount(id: string): Promise<void>
}

/** An invitation to someone else's list or folder, waiting for an answer inside the app. */
export interface IncomingInvite {
  id: string
  spaceName: string
  inviterName: string
  role: InviteRole
}

/** Someone invited to a shared space who hasn't answered yet. */
export interface OutgoingInvite {
  token: string
  spaceId: string
  email: string
  role: InviteRole
}

/** What a link invites to. */
export interface LinkInvite {
  spaceName: string
  inviterName: string
  role: InviteRole
}

export type InviteResult = { kind: 'sent'; token: string } | { kind: 'already-member' }

/** People, roles and invitations. Everything here needs the server, except reading what the device knows. */
export interface SharingService {
  /** False without a server. */
  readonly available: boolean
  /** As of the last sync. */
  spaces(): Promise<Space[]>
  members(): Promise<Member[]>
  users(): Promise<User[]>
  invites(): Promise<{ incoming: IncomingInvite[]; outgoing: OutgoingInvite[] }>
  /**
   * Moves a personal list or folder, with everything in it, into a new shared space.
   * Records get new ids there; returns old id → new id for the folder, its lists and tasks.
   */
  share(kind: 'list' | 'folder', id: string): Promise<Map<string, string>>
  /** `name` is shown to the invited person. */
  invite(spaceId: string, email: string, role: InviteRole, name: string): Promise<InviteResult>
  /** Null when the link isn't for this account or is gone. */
  inviteByLink(token: string): Promise<LinkInvite | null>
  acceptLink(token: string): Promise<void>
  /** An invitation shown inside the app. */
  accept(id: string): Promise<void>
  decline(id: string): Promise<void>
  /** Takes back an invitation sent to someone. */
  revoke(token: string): Promise<void>
  setRole(spaceId: string, userId: string, role: InviteRole): Promise<void>
  /** The owner removes someone; anyone else may remove only themselves (leave). */
  removeMember(spaceId: string, userId: string): Promise<void>
  /** Owner only: the shared list or folder disappears for everyone. */
  deleteSpace(spaceId: string): Promise<void>
  updateProfile(name: string, avatar: string | undefined): Promise<void>
  /** The newest ones for the signed-in person, newest first. */
  notifications(): Promise<AppNotification[]>
  /** `all` marks every one of mine as read. */
  readNotifications(ids: string[] | 'all'): Promise<void>
}

export type FeedbackError = 'rate-limit' | 'signed-out' | 'network' | 'unknown'

/** `screenshotKept` is false when the server had no room for the picture. */
export type FeedbackOutcome = { ok: true; screenshotKept: boolean } | { ok: false; error: FeedbackError }

/** Messages to the people who make TrackMe. Lives only on the server. */
export interface FeedbackService {
  /** Null when the server doesn't take feedback (no 015_feedback.sql). */
  feedbackAccess(): Promise<{ owner: boolean; newCount: number } | null>
  sendFeedback(draft: FeedbackDraft): Promise<FeedbackOutcome>
  // The rest is for the product owner; the server refuses anyone else.
  /** Newest first; the next page is `before` the last number. */
  listFeedback(filter: FeedbackFilter, before: number | null, limit: number): Promise<Feedback[]>
  /** JPEG in base64. */
  feedbackScreenshot(id: string): Promise<string | null>
  updateFeedback(id: string, triage: FeedbackTriage): Promise<void>
  deleteFeedback(id: string): Promise<void>
}

export interface Repositories {
  tasks: TaskRepository
  lists: ListRepository
  folders: FolderRepository
  tags: TagRepository
  /** In shared spaces only; the author is `createdBy`. */
  comments: Repository<Comment>
  session: SessionRepository
  settings: SettingsRepository
  backup: BackupRepository
  account: AccountService
  calendars: CalendarService
  sharing: SharingService
  /** Null without a server. */
  feedback: FeedbackService | null
}
