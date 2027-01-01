import { create } from 'zustand'
import type { FeedbackDraft } from '@/domain/feedback'
import type { FeedbackOutcome } from '@/data'
import { useAccountStore } from './accountStore'
import { repositories } from './repositories'

/** Asked along with the sync, at most this often. */
const MIN_INTERVAL_MS = 5 * 60_000
/** With every sync for the owner, who waits for new ones. */
const OWNER_INTERVAL_MS = 30_000

export type { FeedbackError } from '@/data'

interface FeedbackState {
  /** The form shows only once the server says it takes feedback. */
  available: boolean
  /** Only shows the page; the server checks the role again on every request. */
  owner: boolean
  /** Waiting for the owner. */
  newCount: number
  /** Changes when the owner's list may have something new to read. */
  revision: number
  /** Whether the server has answered yet. */
  loaded: boolean
  refresh: (options?: { force?: boolean }) => Promise<void>
  send: (draft: FeedbackDraft) => Promise<FeedbackOutcome>
}

export const useFeedbackStore = create<FeedbackState>()((set, get) => {
  const service = repositories.feedback
  let askedAt = 0

  return {
    available: false,
    owner: false,
    newCount: 0,
    revision: 0,
    loaded: false,

    refresh: async ({ force = false } = {}) => {
      if (!service || !useAccountStore.getState().account) return
      if (!force && Date.now() - askedAt < (get().owner ? OWNER_INTERVAL_MS : MIN_INTERVAL_MS)) return
      askedAt = Date.now()
      try {
        const access = await service.feedbackAccess()
        const newCount = access?.newCount ?? 0
        set((s) => ({
          available: access !== null,
          owner: access?.owner ?? false,
          newCount,
          revision: s.revision + (newCount > s.newCount ? 1 : 0),
          loaded: true,
        }))
      } catch (error) {
        // Ask again with the next sync.
        askedAt = 0
        console.error('Asking about feedback failed', error)
      }
    },

    send: async (draft) => {
      if (!service) return { ok: false, error: 'unknown' }
      const outcome = await service.sendFeedback(draft)
      if (outcome.ok && get().owner) {
        // Counted here at once, so the answer from the server doesn't make the list load twice.
        set((s) => ({ newCount: s.newCount + 1, revision: s.revision + 1 }))
        void get().refresh({ force: true })
      }
      return outcome
    },
  }
})
