import { create } from 'zustand'
import { mentionedIds } from '@/domain/comments'
import type { Comment } from '@/domain/types'
import { createLoader } from './loader'
import { repositories } from './repositories'
import { peopleOf, useSharingStore } from './sharingStore'

interface CommentsState {
  comments: Comment[]
  /** Comments per task id, kept with `comments` so task rows don't count them on every render. */
  counts: ReadonlyMap<string, number>
  loaded: boolean
  load: () => Promise<void>
  reload: () => Promise<void>
  add: (taskId: string, text: string) => Promise<void>
  /** The author's own comment only; the server ignores anyone else's change. */
  edit: (id: string, text: string) => Promise<void>
  remove: (id: string) => Promise<void>
}

/** People of the space the text names with «@»; they get a notification. */
function mentionsIn(spaceId: string, text: string): string[] {
  return mentionedIds(text, peopleOf(useSharingStore.getState(), spaceId))
}

function counted(comments: Comment[]): Pick<CommentsState, 'comments' | 'counts'> {
  const counts = new Map<string, number>()
  for (const c of comments) counts.set(c.taskId, (counts.get(c.taskId) ?? 0) + 1)
  return { comments, counts }
}

export const useCommentsStore = create<CommentsState>()((set, get) => {
  const loader = createLoader(async () => {
    set({ ...counted(await repositories.comments.getAll()), loaded: true })
  })

  return {
    comments: [],
    counts: new Map(),
    loaded: false,
    load: loader.load,
    reload: loader.reload,

    add: async (taskId, raw) => {
      await loader.load()
      const text = raw.trim()
      if (!text) return
      const task = await repositories.tasks.getById(taskId)
      if (!task) return
      const comment = await repositories.comments.create({ taskId, text, mentions: mentionsIn(task.spaceId, text) })
      set((s) => counted([...s.comments, comment]))
    },

    edit: async (id, raw) => {
      await loader.load()
      const text = raw.trim()
      const comment = get().comments.find((c) => c.id === id)
      if (!comment || !text || text === comment.text) return
      const editedAt = new Date()
      const mentions = mentionsIn(comment.spaceId, text)
      await repositories.comments.update(id, { text, mentions, editedAt })
      set((s) => ({ comments: s.comments.map((c) => (c.id === id ? { ...c, text, mentions, editedAt } : c)) }))
    },

    remove: async (id) => {
      await loader.load()
      await repositories.comments.delete(id)
      set((s) => counted(s.comments.filter((c) => c.id !== id)))
    },
  }
})
