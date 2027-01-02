import { DONE_COLUMN } from '@/domain/board'
import type { Task } from '@/domain/types'
import { sound } from '@/lib/sound'
import { useTasksStore } from '@/stores/tasksStore'

/** Moves a card; into the done column it sounds the same as ticking the task off. */
export function useMoveCard() {
  const placeOnBoard = useTasksStore((s) => s.placeOnBoard)
  return (task: Task, columnId: string, beforeId: string | null = null) => {
    if (columnId === DONE_COLUMN && task.status !== 'done') sound.play('complete')
    void placeOnBoard(task.id, columnId, beforeId)
  }
}
