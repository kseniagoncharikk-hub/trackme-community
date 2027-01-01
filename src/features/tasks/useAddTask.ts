import { extractTags, type NewTaskInput } from '@/domain/tasks'
import type { Task } from '@/domain/types'
import { useTagsStore } from '@/stores/tagsStore'
import { useTasksStore } from '@/stores/tasksStore'

/** Creates a task from typed text: `#тег` words become tags, created when new. Null when only tags were typed. */
export function useAddTask() {
  const createTask = useTasksStore((s) => s.createTask)
  const createTag = useTagsStore((s) => s.createTag)

  return async (text: string, defaults: Omit<NewTaskInput, 'title'>): Promise<Task | null> => {
    const parsed = extractTags(text)
    if (!parsed.title) return null
    // createTag returns the existing tag when the name is taken.
    const typed = await Promise.all(parsed.tags.map((name) => createTag(name)))
    const tags = [...new Set([...(defaults.tags ?? []), ...typed.map((t) => t.id)])]
    return createTask({ ...defaults, title: parsed.title, tags })
  }
}
