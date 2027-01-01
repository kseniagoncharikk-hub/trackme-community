import type { Member, Space, User } from '@/domain/types'
import type { AuthError } from '../repositories'
import type { RecordKind } from '../dexie/db'

/** A record as the server stores it; see supabase/schema.sql. */
export interface RemoteRow {
  id: string
  space_id: string
  kind: RecordKind
  /** The app's record as JSON; null for a deletion. */
  data: Record<string, unknown> | null
  deleted: boolean
  /** ISO time. */
  updated_at: string
  /** ISO time the server received it. */
  server_updated_at: string
}

export type PushRow = Omit<RemoteRow, 'server_updated_at'>

export interface SkippedRow {
  space_id: string
  id: string
}

export interface AuthUser {
  id: string
  email: string
  /** As given at sign-up; the profile is only made at the first sign-in, maybe on another device. */
  name?: string
}

export type AuthOutcome = { ok: true; user: AuthUser } | { ok: false; error: AuthError }

export interface Claim {
  /** True when this call created the account from the device's local user and space. */
  created: boolean
  userId: string
  spaceId: string
}

/** Everything the sync engine needs from the server; Supabase in the app, a fake in tests. */
export interface Remote {
  signUp(email: string, password: string, name: string, captchaToken?: string, termsVersion?: string): Promise<AuthOutcome>
  resendConfirmation(email: string, captchaToken?: string): Promise<AuthError | null>
  signIn(email: string, password: string, captchaToken?: string): Promise<AuthOutcome>
  signOut(): Promise<void>
  requestPasswordReset(email: string, redirectTo: string, captchaToken?: string): Promise<AuthError | null>
  /** Takes the session from a reset link's tokens. */
  startRecovery(accessToken: string, refreshToken: string): Promise<AuthOutcome>
  /** For the user of the current session. */
  updatePassword(password: string): Promise<AuthError | null>
  /** Null when there's no valid server session. */
  authUser(): Promise<AuthUser | null>
  claim(user: User, space: Space): Promise<Claim>
  /** Spaces the signed-in user is a member of, and who is in them with what role. One request. */
  membership(): Promise<{ spaces: Space[]; members: Member[] }>
  /** People in those spaces, the user included. */
  profiles(): Promise<User[]>
  /** Rows received after `since` (ISO), oldest first, all pages. */
  pull(spaceId: string, since: string | null): Promise<RemoteRow[]>
  /** Returns the rows the server didn't store: refused, or it has a newer copy. */
  push(rows: PushRow[]): Promise<SkippedRow[]>
}
