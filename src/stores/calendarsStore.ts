import { create } from 'zustand'
import type { CalendarError, CalendarFeed, CalendarSubscription } from '@/data'
import { parseFeed, type ParsedFeed } from '@/domain/ics'
import { useAccountStore } from './accountStore'
import { repositories } from './repositories'

export type { CalendarError }

/** How often subscribed calendars are downloaded again while the app is open. */
const REFRESH_MS = 15 * 60_000
/** Opening the calendar refreshes only what's older than this. */
const STALE_MS = 5 * 60_000

export interface LoadedCalendar {
  subscription: CalendarSubscription
  /** Null when there's no usable copy yet. */
  feed: ParsedFeed | null
}

interface CalendarsState {
  available: boolean
  calendars: LoadedCalendar[]
  refreshing: boolean
  refreshedAt: number | null
  load: () => Promise<void>
  /** Downloads again; `ifStale` skips a refresh made in the last few minutes. */
  refresh: (options?: { ifStale?: boolean }) => Promise<void>
  add: (name: string, url: string) => Promise<CalendarError | null>
  /** Null when done, else why not. */
  remove: (id: string) => Promise<CalendarError | null>
  /** Apple ID and an app-specific password; null when connected. */
  connectICloud: (login: string, password: string) => Promise<CalendarError | null>
  removeAccount: (id: string) => Promise<CalendarError | null>
}

const loaded = (feeds: CalendarFeed[]): LoadedCalendar[] =>
  feeds.map(({ subscription, ics }) => ({ subscription, feed: ics ? parseFeed(ics) : null }))

const signedIn = () => {
  const { account, status } = useAccountStore.getState()
  return account !== null && status !== 'signed-out'
}

export const useCalendarsStore = create<CalendarsState>()((set, get) => {
  const service = repositories.calendars
  let running: Promise<void> | null = null

  return {
    available: service.available,
    calendars: [],
    refreshing: false,
    refreshedAt: null,

    load: async () => {
      set({ calendars: loaded(await service.cached()) })
    },

    refresh: async ({ ifStale = false } = {}) => {
      if (!service.available || !signedIn()) return
      const { refreshedAt } = get()
      if (ifStale && refreshedAt !== null && Date.now() - refreshedAt < STALE_MS) return
      running ??= (async () => {
        set({ refreshing: true })
        try {
          set({ calendars: loaded(await service.refresh()), refreshedAt: Date.now() })
        } catch {
          // Offline or the server is down: the cached copies stay on screen.
        } finally {
          set({ refreshing: false })
          running = null
        }
      })()
      await running
    },

    add: async (name, url) => {
      const error = await service.add(name, url)
      if (!error) set({ calendars: loaded(await service.cached()) })
      return error
    },

    remove: async (id) => {
      try {
        await service.remove(id)
      } catch {
        return 'network'
      }
      set((s) => ({ calendars: s.calendars.filter((c) => c.subscription.id !== id) }))
      return null
    },

    connectICloud: async (login, password) => {
      const error = await service.connectICloud(login, password)
      if (!error) set({ calendars: loaded(await service.cached()), refreshedAt: Date.now() })
      return error
    },

    removeAccount: async (id) => {
      try {
        await service.removeAccount(id)
      } catch {
        return 'network'
      }
      set((s) => ({ calendars: s.calendars.filter((c) => c.subscription.account?.id !== id) }))
      return null
    },
  }
})

let started = false

/** Shows the cached calendars right away, then keeps them fresh while the app is open. */
export async function startCalendarRefresh() {
  if (started) return
  started = true
  const store = useCalendarsStore.getState()
  await store.load()
  void store.refresh()
  setInterval(() => void useCalendarsStore.getState().refresh(), REFRESH_MS)
}
