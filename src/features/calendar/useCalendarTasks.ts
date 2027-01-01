import { useMemo, type DragEvent } from 'react'
import { useSearchParams } from 'react-router'
import type { DateKey } from '@/domain/date'
import { isMine } from '@/domain/sharing'
import type { Task } from '@/domain/types'
import { useAddTask } from '@/features/tasks/useAddTask'
import { useListsStore } from '@/stores/listsStore'
import { canEditSpace, useViewer } from '@/stores/sharingStore'
import { useTasksStore } from '@/stores/tasksStore'
import { readTaskDrag } from './drag'

/** What every calendar grid needs: dated tasks, the open task, creating and moving. */
export function useCalendarTasks() {
  const tasks = useTasksStore((s) => s.tasks)
  const updateTask = useTasksStore((s) => s.updateTask)
  const inboxId = useListsStore((s) => s.inboxId)
  const addTask = useAddTask()
  const [params, setParams] = useSearchParams()
  const viewer = useViewer()

  // Like «Сегодня»: from shared lists only what is assigned to me.
  const dated = useMemo(() => tasks.filter((t) => t.dueDate && (!viewer || isMine(t, viewer))), [tasks, viewer])
  const selectedId = params.get('task')

  const select = (id: string) =>
    setParams((p) => {
      p.set('task', id)
      return p
    })

  /** New task on the day, into Inbox, as if typed there. */
  const create = (text: string, dueDate: DateKey, dueTime?: string) => {
    if (!inboxId) return
    void addTask(text, dueTime ? { listId: inboxId, dueDate, dueTime } : { listId: inboxId, dueDate })
  }

  /** Applies a drop: `patch` gets the dragged task and the day it was grabbed on. */
  const drop = (e: DragEvent, patch: (task: Task, grabbedDay: DateKey | undefined) => Partial<Task>) => {
    e.preventDefault()
    const data = readTaskDrag(e)
    const task = data && tasks.find((t) => t.id === data.id)
    if (task && canEditSpace(task.spaceId)) void updateTask(task.id, patch(task, data.grabbedDay))
  }

  return { dated, selectedId, select, create, drop }
}
