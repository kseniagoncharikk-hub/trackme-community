import { create } from 'zustand'
import type { AppNotification } from '@/domain/notifications'
import { sound } from '@/lib/sound'
import { repositories } from './repositories'
import { useAccountStore } from './accountStore'
import { useSharingStore } from './sharingStore'

/** After a sync, fetched at most this often; opening the bell fetches right away. */
const MIN_INTERVAL_MS = 30_000

export type { AppNotification } from '@/domain/notifications'

interface NotificationsState {
  items: AppNotification[]
  /**
   * Fetched along with the sync, at most every half a minute and only for someone in a shared list
   * (nothing else makes notifications); `force` when the bell opens. Failures keep the last ones.
   */
  refresh: (options?: { force?: boolean }) => Promise<void>
  read: (ids: string[] | 'all') => Promise<void>
}

export const useNotificationsStore = create<NotificationsState>()((set, get) => {
  const service = repositories.sharing
  /** Unread ones already heard; null before the first fetch, which stays silent. */
  let heard: Set<string> | null = null
  let fetchedAt = 0

  return {
    items: [],

    refresh: async ({ force = false } = {}) => {
      if (!service.available || !useAccountStore.getState().account) return
      if (!force && !useSharingStore.getState().spaces.some((s) => s.type === 'shared')) return
      if (!force && Date.now() - fetchedAt < MIN_INTERVAL_MS) return
      fetchedAt = Date.now()
      try {
        const items = await service.notifications()
        const unread = items.filter((n) => !n.read).map((n) => n.id)
        if (heard && unread.some((id) => !heard?.has(id))) sound.play('notify')
        heard = new Set([...(heard ?? []), ...unread])
        set({ items })
      } catch (error) {
        console.error('Loading notifications failed', error)
      }
    },

    read: async (ids) => {
      const marks = ids === 'all' ? null : new Set(ids)
      const before = get().items
      set({ items: before.map((n) => (!marks || marks.has(n.id) ? { ...n, read: true } : n)) })
      try {
        await service.readNotifications(ids)
      } catch (error) {
        console.error('Marking notifications read failed', error)
        set({ items: before })
      }
    },
  }
})

export const unreadCount = (s: Pick<NotificationsState, 'items'>) => s.items.filter((n) => !n.read).length
