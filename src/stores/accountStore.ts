import { create } from 'zustand'
import { SignedOutError, type Account, type AuthError } from '@/data'
import { emailLinkKind, RESET_PATH } from '@/lib/emailLink'
import { onLocalChange, repositories } from './repositories'
import { useCommentsStore } from './commentsStore'
import { useFeedbackStore } from './feedbackStore'
import { useListsStore } from './listsStore'
import { useNotificationsStore } from './notificationsStore'
import { useSharingStore } from './sharingStore'
import { useTagsStore } from './tagsStore'
import { useTasksStore } from './tasksStore'

export type { Account, AuthError } from '@/data'

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error' | 'signed-out'

/** Push this long after the last local change, so a burst of edits goes in one request. */
const PUSH_DELAY_MS = 1500
/** While the app is open, fetch what other devices changed this often. */
const POLL_MS = 60_000

interface AccountState {
  /** False when the build has no server settings: no sign-in at all. */
  configured: boolean
  account: Account | null
  loaded: boolean
  status: SyncStatus
  lastSyncedAt: Date | null
  /** Signed in, waiting for the user to decide about this device's own tasks. */
  pendingChoice: { deviceTasks: number } | null
  /** Signed in, but the device holds another account with changes that were never sent. */
  otherAccount: { email: string; unsent: number } | null
  /** Opened from a password reset email: the form for a new password shows. */
  recovery: { email: string } | null
  /** The reset link didn't work; the form for a new link shows with this error. */
  recoveryError: AuthError | null
  /** The password was just reset: the sign-in form starts with this address. */
  passwordResetFor: string | null
  /** Opened from a sign-up confirmation email: whether the link worked. */
  confirmation: 'done' | 'failed' | null
  load: () => Promise<void>
  /** Returns the error, or null once the confirmation email is on its way again. */
  resendConfirmation: (email: string, captchaToken?: string) => Promise<AuthError | null>
  /** Returns the error, or null once the email is on its way. */
  requestPasswordReset: (email: string, captchaToken?: string) => Promise<AuthError | null>
  /** Returns the error, or null on success (the app then restarts into the account). */
  setNewPassword: (password: string) => Promise<AuthError | null>
  /** Not my address: back to the sign-in form, the link left unused. */
  cancelRecovery: () => Promise<void>
  /** Returns the error, or null on success (the app then restarts into the account). */
  signIn: (email: string, password: string, captchaToken?: string) => Promise<AuthError | null>
  signUp: (email: string, password: string, name: string, captchaToken?: string, termsVersion?: string) => Promise<AuthError | null>
  /** Returns the error, or null on success (the app then restarts into the account). */
  resolveDeviceData: (keep: boolean) => Promise<AuthError | null>
  /** Leaves the other account's data alone: back to the sign-in form. */
  cancelSignIn: () => Promise<void>
  syncNow: () => Promise<void>
  pendingChanges: () => Promise<number>
  signOut: () => Promise<void>
}

/**
 * Every store is scoped by the session, which sign-in and sign-out replace: start over clean.
 * An invitation link stays open, so the invitation shows right after signing up.
 */
function restart(keepAuthorization = true) {
  const { pathname, search } = window.location
  const target = keepAuthorization && pathname === '/oauth/consent' ? pathname + search
    : pathname.startsWith('/invite/') ? pathname : '/'
  window.location.replace(target)
}

export const useAccountStore = create<AccountState>()((set, get) => {
  const { account: service } = repositories
  let pushTimer: ReturnType<typeof setTimeout> | undefined
  let started = false

  const startAutoSync = () => {
    if (started) return
    started = true
    onLocalChange(() => {
      clearTimeout(pushTimer)
      pushTimer = setTimeout(() => void get().syncNow(), PUSH_DELAY_MS)
    })
    window.addEventListener('online', () => void get().syncNow())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void get().syncNow()
    })
    setInterval(() => {
      if (document.visibilityState === 'visible') void get().syncNow()
    }, POLL_MS)
  }

  /** Network calls after the password check can still fail; the form must hear about it, not hang. */
  const guarded = async (run: () => Promise<AuthError | null>): Promise<AuthError | null> => {
    try {
      return await run()
    } catch {
      return navigator.onLine ? 'unknown' : 'network'
    }
  }

  const afterAuth = (result: Awaited<ReturnType<typeof service.signIn>>): AuthError | null => {
    if (result.ok === false) return result.error
    if (result.ok === 'choose') set({ pendingChoice: { deviceTasks: result.deviceTasks } })
    else if (result.ok === 'other-account') set({ otherAccount: { email: get().account?.email ?? '', unsent: result.unsent } })
    else restart()
    return null
  }

  /** An emailed link brings the user back with tokens in the hash; they must not stay in the address bar. */
  const openEmailLink = async () => {
    const { hash, pathname, search } = window.location
    const kind = emailLinkKind(pathname, hash)
    if (kind === 'none') return
    window.history.replaceState(window.history.state, '', pathname + search)
    // The address is confirmed by now. Signing in stays the user's own step: a link sent by someone
    // else must not pull this device into their account.
    if (kind !== 'recovery') return set({ confirmation: kind === 'confirmed' ? 'done' : 'failed' })
    try {
      const link = await service.openRecoveryLink(hash)
      if (link.kind === 'ready') set({ recovery: { email: link.email } })
      if (link.kind === 'failed') set({ recoveryError: link.error })
    } catch (error) {
      console.error('Opening the reset link failed', error)
      set({ recoveryError: 'unknown' })
    }
  }

  return {
    configured: service.configured,
    account: null,
    loaded: false,
    status: 'idle',
    lastSyncedAt: null,
    pendingChoice: null,
    otherAccount: null,
    recovery: null,
    recoveryError: null,
    passwordResetFor: null,
    confirmation: null,

    load: async () => {
      if (get().loaded) return
      await openEmailLink()
      const account = await service.current()
      set({ account, loaded: true })
      if (account) {
        startAutoSync()
        void get().syncNow()
      }
    },

    resendConfirmation: (email, captchaToken) => guarded(() => service.resendConfirmation(email.trim(), captchaToken)),

    requestPasswordReset: (email, captchaToken) =>
      guarded(() => service.requestPasswordReset(email.trim(), `${window.location.origin}${RESET_PATH}`, captchaToken)),

    setNewPassword: (password) =>
      guarded(async () => {
        const result = await service.setNewPassword(password)
        if (!result.ok) return result.error
        if (result.signedIn) restart()
        else set({ passwordResetFor: get().recovery?.email ?? null, recovery: null })
        return null
      }),

    cancelRecovery: async () => {
      try {
        await service.cancelRecovery()
      } catch (error) {
        console.error('Leaving the reset link failed', error)
      }
      set({ recovery: null })
    },

    signIn: (email, password, captchaToken) => guarded(async () => afterAuth(await service.signIn(email.trim(), password, captchaToken))),

    signUp: (email, password, name, captchaToken, termsVersion) =>
      guarded(async () => afterAuth(await service.signUp(email.trim(), password, name.trim(), captchaToken, termsVersion))),

    resolveDeviceData: (keep) =>
      guarded(async () => {
        await service.resolveDeviceData(keep)
        set({ pendingChoice: null, otherAccount: null })
        restart()
        return null
      }),

    cancelSignIn: async () => {
      try {
        await service.cancelSignIn()
      } catch (error) {
        console.error('Leaving the sign-in failed', error)
      }
      set({ otherAccount: null })
    },

    syncNow: async () => {
      const { account, status } = get()
      if (!account || status === 'signed-out') return
      // Another tab signed out or changed the account: this one still shows the old account's data.
      if ((await service.current())?.userId !== account.userId) return restart(false)
      set({ status: 'syncing' })
      try {
        const { pulled } = await service.sync()
        const sharing = useSharingStore.getState()
        // People and roles can change without any task changing.
        await sharing.load()
        if (pulled > 0) {
          await Promise.all([
            useTasksStore.getState().reload(),
            useListsStore.getState().reload(),
            useTagsStore.getState().reload(),
            useCommentsStore.getState().reload(),
          ])
        }
        void sharing.refreshInvites()
        void useNotificationsStore.getState().refresh()
        void useFeedbackStore.getState().refresh()
        set({ status: 'idle', lastSyncedAt: new Date() })
      } catch (error) {
        if (error instanceof SignedOutError) set({ status: 'signed-out' })
        else if (!navigator.onLine) set({ status: 'offline' })
        else {
          console.error('Sync failed', error)
          set({ status: 'error' })
        }
      }
    },

    pendingChanges: () => service.pendingChanges(),

    signOut: async () => {
      await service.signOut()
      restart(false)
    },
  }
})
