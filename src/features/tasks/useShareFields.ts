import type { Task } from '@/domain/types'
import { useCommentsStore } from '@/stores/commentsStore'
import { canEditSpace, isSharedSpace, userById, usePeople } from '@/stores/sharingStore'
import type { RowContext } from './TaskRow'

/** The parts of a row that depend on sharing: who does the task, whether it can be changed, how much was said. */
export function useShareFields(): Pick<RowContext, 'assignee' | 'editable' | 'comments'> {
  const sharing = usePeople()
  const counts = useCommentsStore((s) => s.counts)
  return {
    comments: (taskId: string) => counts.get(taskId) ?? 0,
    assignee: (task: Task) => (isSharedSpace(sharing, task.spaceId) ? (userById(sharing, task.assignedTo) ?? null) : undefined),
    editable: (task: Task) => canEditSpace(task.spaceId),
  }
}
