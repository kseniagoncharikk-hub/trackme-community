import { create } from 'zustand'
import type { Space, User } from '@/domain/types'
import { setDataContext } from './context'
import { repositories } from './repositories'

interface SessionState {
  currentSpaceId: string | null
  currentUserId: string | null
  space: Space | null
  user: User | null
  load: () => Promise<void>
}

let loading: Promise<void> | null = null

export const useSessionStore = create<SessionState>()((set) => ({
  currentSpaceId: null,
  currentUserId: null,
  space: null,
  user: null,

  load: () => {
    loading ??= repositories.session.ensureLocal().then(
      ({ space, user }) => {
        setDataContext({ spaceId: space.id, userId: user.id })
        set({ currentSpaceId: space.id, currentUserId: user.id, space, user })
      },
      (error: unknown) => {
        loading = null
        throw error
      },
    )
    return loading
  },
}))
