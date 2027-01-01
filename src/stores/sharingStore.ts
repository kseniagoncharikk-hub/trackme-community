import { useMemo } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { IncomingInvite, InviteResult, LinkInvite, OutgoingInvite } from '@/data'
import { canEdit, type InviteRole, type Viewer } from '@/domain/sharing'
import type { Member, Role, Space, User } from '@/domain/types'
import { useAccountStore } from './accountStore'
import { useCommentsStore } from './commentsStore'
import { useListsStore } from './listsStore'
import { repositories } from './repositories'
import { useSessionStore } from './sessionStore'
import { useTasksStore } from './tasksStore'

export type { IncomingInvite, InviteResult, LinkInvite, OutgoingInvite } from '@/data'

interface SharingState {
  /** False without a server: no sharing at all. */
  available: boolean
  spaces: Space[]
  members: Member[]
  users: User[]
  incoming: IncomingInvite[]
  outgoing: OutgoingInvite[]
  /** What the device knows; cheap, no network. */
  load: () => Promise<void>
  /**
   * Invitations live only on the server. After a sync they're fetched at most every few minutes;
   * `force` when someone is looking at them. Failures keep the last ones.
   */
  refreshInvites: (options?: { force?: boolean }) => Promise<void>
  /** Moves a personal list or folder into its own shared space; returns old id → new id of everything moved. */
  share: (kind: 'list' | 'folder', id: string) => Promise<Map<string, string>>
  invite: (spaceId: string, email: string, role: InviteRole, name: string) => Promise<InviteResult>
  /** An invitation shown in «Общие». */
  accept: (id: string) => Promise<void>
  decline: (id: string) => Promise<void>
  /** What an invitation link leads to; null when it isn't for this account. */
  inviteByLink: (token: string) => Promise<LinkInvite | null>
  acceptLink: (token: string) => Promise<void>
  /** Takes back an invitation sent to someone. */
  revoke: (token: string) => Promise<void>
  setRole: (spaceId: string, userId: string, role: InviteRole) => Promise<void>
  /** The owner removes someone; with my own id, I leave. */
  removeMember: (spaceId: string, userId: string) => Promise<void>
  /** Owner only: gone for everyone. */
  deleteSpace: (spaceId: string) => Promise<void>
  updateProfile: (name: string, avatar: string | undefined) => Promise<void>
}

/** Records changed under the other stores: read them again. */
async function reloadData() {
  await Promise.all([useListsStore.getState().reload(), useTasksStore.getState().reload(), useCommentsStore.getState().reload()])
}

/** How often invitations are fetched along with the sync. */
const INVITES_MS = 5 * 60_000

export const useSharingStore = create<SharingState>()((set, get) => {
  const service = repositories.sharing
  let invitesAt = 0

  return {
    available: service.available,
    spaces: [],
    members: [],
    users: [],
    incoming: [],
    outgoing: [],

    load: async () => {
      const [spaces, members, users] = await Promise.all([service.spaces(), service.members(), service.users()])
      set({ spaces, members, users })
    },

    refreshInvites: async ({ force = false } = {}) => {
      if (!service.available || !useAccountStore.getState().account) return
      if (!force && Date.now() - invitesAt < INVITES_MS) return
      invitesAt = Date.now()
      try {
        set(await service.invites())
      } catch (error) {
        console.error('Loading invitations failed', error)
      }
    },

    share: async (kind, id) => {
      const ids = await service.share(kind, id)
      await Promise.all([get().load(), reloadData()])
      return ids
    },

    invite: async (spaceId, email, role, name) => {
      // The space must be on the server before anyone can be invited into it.
      await useAccountStore.getState().syncNow()
      const result = await service.invite(spaceId, email, role, name)
      await get().refreshInvites({ force: true })
      return result
    },

    accept: async (id) => {
      await service.accept(id)
      set((s) => ({ incoming: s.incoming.filter((i) => i.id !== id) }))
      // Brings the new space with its tasks.
      await useAccountStore.getState().syncNow()
    },

    decline: async (id) => {
      await service.decline(id)
      set((s) => ({ incoming: s.incoming.filter((i) => i.id !== id) }))
    },

    inviteByLink: (token) => service.inviteByLink(token),

    acceptLink: async (token) => {
      await service.acceptLink(token)
      await useAccountStore.getState().syncNow()
    },

    revoke: async (token) => {
      await service.revoke(token)
      set((s) => ({ outgoing: s.outgoing.filter((i) => i.token !== token) }))
    },

    setRole: async (spaceId, userId, role) => {
      await service.setRole(spaceId, userId, role)
      await get().load()
    },

    removeMember: async (spaceId, userId) => {
      await service.removeMember(spaceId, userId)
      await get().load()
      if (userId === useSessionStore.getState().currentUserId) await reloadData()
    },

    deleteSpace: async (spaceId) => {
      await service.deleteSpace(spaceId)
      await Promise.all([get().load(), reloadData()])
    },

    updateProfile: async (name, avatar) => {
      await service.updateProfile(name, avatar)
      await get().load()
    },
  }
})

/** Spaces, members and people, without the invitations: re-renders only when these change. */
export function usePeople(): Pick<SharingState, 'spaces' | 'members' | 'users'> {
  return useSharingStore(useShallow((s) => ({ spaces: s.spaces, members: s.members, users: s.users })))
}

// Lookups. Plain functions over the state so components can call them inside selectors.

export function roleIn(state: Pick<SharingState, 'members'>, spaceId: string, userId: string | null): Role | undefined {
  return state.members.find((m) => m.spaceId === spaceId && m.userId === userId)?.role
}

export function isSharedSpace(state: Pick<SharingState, 'spaces'>, spaceId: string): boolean {
  return state.spaces.some((s) => s.id === spaceId && s.type === 'shared')
}

/** Whether the signed-in person may change records in this space. */
export function canEditSpace(spaceId: string): boolean {
  return canEdit(roleIn(useSharingStore.getState(), spaceId, useSessionStore.getState().currentUserId))
}

export function membersOf(state: Pick<SharingState, 'members'>, spaceId: string): Member[] {
  return state.members.filter((m) => m.spaceId === spaceId)
}

/** The people of a space whose profiles the device has. */
export function peopleOf(state: Pick<SharingState, 'members' | 'users'>, spaceId: string): User[] {
  return membersOf(state, spaceId)
    .map((m) => userById(state, m.userId))
    .filter((u) => u !== undefined)
}

export function userById(state: Pick<SharingState, 'users'>, id: string | undefined): User | undefined {
  return id ? state.users.find((u) => u.id === id) : undefined
}

/** For smart lists; undefined until there is anything shared, so nothing is filtered before that. */
export function useViewer(): Viewer | undefined {
  const userId = useSessionStore((s) => s.currentUserId)
  const personalSpaceId = useSessionStore((s) => s.currentSpaceId)
  const anyShared = useSharingStore((s) => s.spaces.some((sp) => sp.type === 'shared'))
  return useMemo(
    () => (anyShared && userId && personalSpaceId ? { userId, personalSpaceId } : undefined),
    [anyShared, userId, personalSpaceId],
  )
}
