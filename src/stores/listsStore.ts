import { create } from 'zustand'
import type { Draft } from '@/data'
import { canHaveSubfolders, nextOrder } from '@/domain/lists'
import { columnsOf } from '@/domain/board'
import type { BoardColumn, Folder, List } from '@/domain/types'
import { createLoader } from './loader'
import { repositories } from './repositories'
import { canEditSpace } from './sharingStore'
import { useTasksStore } from './tasksStore'

interface ListsState {
  lists: List[]
  /** Inbox of the current space; set once loaded. */
  inboxId: string | null
  folders: Folder[]
  loaded: boolean
  load: () => Promise<void>
  reload: () => Promise<void>
  createList: (name: string, folderId?: string) => Promise<List>
  renameList: (id: string, name: string) => Promise<void>
  moveList: (id: string, folderId: string | undefined) => Promise<void>
  /** Changes the board's columns, starting from the ones it has now. */
  updateColumns: (id: string, change: (columns: readonly BoardColumn[]) => BoardColumn[]) => Promise<void>
  /** Deletes the list together with its tasks. */
  deleteList: (id: string) => Promise<void>
  createFolder: (name: string, parentId?: string) => Promise<Folder>
  renameFolder: (id: string, name: string) => Promise<void>
  /** Deletes the folder; its contents move up one level. */
  deleteFolder: (id: string) => Promise<void>
}

export const useListsStore = create<ListsState>()((set, get) => {
  const fetchAll = async () => {
    const [lists, folders] = await Promise.all([repositories.lists.getAll(), repositories.folders.getAll()])
    set({ lists, folders, loaded: true })
  }

  const loader = createLoader(async () => {
    const inbox = await repositories.lists.ensureInbox()
    set({ inboxId: inbox.id })
    await fetchAll()
  })

  const isInbox = (id: string) => get().lists.some((l) => l.id === id && l.isInbox)

  const replaceList = (id: string, patch: Partial<List>) =>
    set((s) => ({ lists: s.lists.map((l) => (l.id === id ? { ...l, ...patch } : l)) }))

  return {
    lists: [],
    inboxId: null,
    folders: [],
    loaded: false,
    load: loader.load,
    reload: loader.reload,

    createList: async (name, folderId) => {
      await loader.load()
      const siblings = get().lists.filter((l) => l.folderId === folderId)
      const draft: Draft<List> = { name: name.trim(), defaultView: 'list', order: nextOrder(siblings) }
      if (folderId) draft.folderId = folderId
      const list = await repositories.lists.create(draft)
      set((s) => ({ lists: [...s.lists, list] }))
      return list
    },

    renameList: async (id, name) => {
      await loader.load()
      if (isInbox(id)) return
      await repositories.lists.update(id, { name: name.trim() })
      replaceList(id, { name: name.trim() })
    },

    moveList: async (id, folderId) => {
      await loader.load()
      if (isInbox(id)) return
      await repositories.lists.update(id, { folderId })
      set((s) => ({
        lists: s.lists.map((l) => {
          if (l.id !== id) return l
          const next = { ...l }
          if (folderId) next.folderId = folderId
          else delete next.folderId
          return next
        }),
      }))
    },

    updateColumns: async (id, change) => {
      await loader.load()
      const list = get().lists.find((l) => l.id === id)
      if (!list || !canEditSpace(list.spaceId)) return
      const columns = change(columnsOf(list))
      await repositories.lists.update(id, { columns })
      replaceList(id, { columns })
    },

    deleteList: async (id) => {
      await loader.load()
      if (isInbox(id)) return
      const taskIds = await repositories.lists.deleteWithTasks(id)
      set((s) => ({ lists: s.lists.filter((l) => l.id !== id) }))
      useTasksStore.getState().forgetTasks(taskIds)
    },

    createFolder: async (name, parentId) => {
      await loader.load()
      const parent = parentId ? get().folders.find((f) => f.id === parentId) : undefined
      if (parentId && (!parent || !canHaveSubfolders(parent))) {
        throw new Error('Folders nest at most two levels deep')
      }
      const siblings = get().folders.filter((f) => f.parentId === parentId)
      const draft: Draft<Folder> = { name: name.trim(), order: nextOrder(siblings) }
      if (parentId) draft.parentId = parentId
      const folder = await repositories.folders.create(draft)
      set((s) => ({ folders: [...s.folders, folder] }))
      return folder
    },

    renameFolder: async (id, name) => {
      await loader.load()
      await repositories.folders.update(id, { name: name.trim() })
      set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, name: name.trim() } : f)) }))
    },

    deleteFolder: async (id) => {
      await loader.load()
      await repositories.folders.deleteKeepingContents(id)
      await fetchAll()
    },
  }
})
