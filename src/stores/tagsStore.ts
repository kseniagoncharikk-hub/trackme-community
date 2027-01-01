import { create } from 'zustand'
import type { Tag } from '@/domain/types'
import { createLoader } from './loader'
import { repositories } from './repositories'
import { useTasksStore } from './tasksStore'

interface TagsState {
  tags: Tag[]
  loaded: boolean
  load: () => Promise<void>
  reload: () => Promise<void>
  /** Returns the existing tag when the name is already taken (case-insensitive). */
  createTag: (name: string) => Promise<Tag>
  renameTag: (id: string, name: string) => Promise<void>
  deleteTag: (id: string) => Promise<void>
}

const normalize = (name: string) => name.trim().replace(/^#/, '')

export const useTagsStore = create<TagsState>()((set, get) => {
  const loader = createLoader(async () => {
    set({ tags: await repositories.tags.getAll(), loaded: true })
  })

  return {
    tags: [],
    loaded: false,
    load: loader.load,
    reload: loader.reload,

    createTag: async (raw) => {
      await loader.load()
      const name = normalize(raw)
      const existing = get().tags.find((t) => t.name.toLowerCase() === name.toLowerCase())
      if (existing) return existing
      const tag = await repositories.tags.create({ name })
      set((s) => ({ tags: [...s.tags, tag] }))
      return tag
    },

    renameTag: async (id, raw) => {
      await loader.load()
      const name = normalize(raw)
      await repositories.tags.update(id, { name })
      set((s) => ({ tags: s.tags.map((t) => (t.id === id ? { ...t, name } : t)) }))
    },

    deleteTag: async (id) => {
      await loader.load()
      await repositories.tags.deleteAndDetach(id)
      set((s) => ({ tags: s.tags.filter((t) => t.id !== id) }))
      useTasksStore.getState().forgetTag(id)
    },
  }
})
