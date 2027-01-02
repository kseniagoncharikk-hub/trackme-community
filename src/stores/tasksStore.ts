import { create } from 'zustand'
import type { Draft } from '@/data'
import { currentTimer, newTimer, stopEntries, type TimerMode } from '@/domain/focus'
import { boardCards, clearMark, columnsOf, DONE_COLUMN, isCleared, placeCard } from '@/domain/board'
import { completionPatch, createTaskDraft, waitingPatch, type NewTaskInput } from '@/domain/tasks'
import type { Task } from '@/domain/types'
import { createLoader } from './loader'
import { useListsStore } from './listsStore'
import { useSettingsStore } from './settingsStore'
import { canEditSpace } from './sharingStore'
import { repositories } from './repositories'

type TaskPatch = Partial<Omit<Draft<Task>, 'listId' | 'parentId' | 'status' | 'completedAt'>>

interface TasksState {
  tasks: Task[]
  loaded: boolean
  load: () => Promise<void>
  reload: () => Promise<void>
  createTask: (input: NewTaskInput) => Promise<Task>
  updateTask: (id: string, patch: TaskPatch) => Promise<void>
  /** Moves the task with its subtasks; returns its id, which changes when the list is in another space. */
  moveTask: (id: string, listId: string) => Promise<string>
  /** Completing a parent completes its open subtasks too. */
  toggleDone: (id: string) => Promise<void>
  /** Sends the task to «жду ответа» or back to work. Subtasks stay as they are. */
  toggleWaiting: (id: string) => Promise<void>
  /**
   * Puts a card into a column of its list's board, before another card or at the end (null).
   * The done column completes the task, any other brings it back to work.
   */
  placeOnBoard: (id: string, columnId: string, beforeId: string | null) => Promise<void>
  /** Takes the done cards of a list off its board; the tasks themselves stay. */
  clearDone: (listId: string) => Promise<void>
  /** Puts cleared cards back into the done column. */
  restoreCleared: (ids: string[]) => Promise<void>
  /** Deletes the task with its subtasks. */
  deleteTask: (id: string) => Promise<void>
  /** Starts the focus timer on a task; a timer running on another task stops first. */
  startTimer: (id: string, mode: TimerMode) => Promise<void>
  /** The next pomodoro of the same series, after or instead of the break. */
  nextPomodoro: (id: string) => Promise<void>
  /** Logs the work the timer holds and removes it. */
  stopTimer: (id: string) => Promise<void>
  /** Local cleanup after cascades done by other stores. */
  forgetTasks: (ids: string[]) => void
  forgetTag: (tagId: string) => void
}

const childrenOf = (tasks: Task[], id: string) => tasks.filter((t) => t.parentId === id)

const pomodoroLengths = () => useSettingsStore.getState().settings.pomodoro

/** Stops the task's timer: the work in progress goes to the log. */
function stopPatch(task: Task, now: Date): Partial<Task> {
  const entries = task.timer ? stopEntries(task.timer, now) : []
  return entries.length ? { timer: undefined, timeLog: [...(task.timeLog ?? []), ...entries] } : { timer: undefined }
}

function applyPatch(tasks: Task[], ids: Set<string>, patch: Partial<Task>): Task[] {
  return tasks.map((t) => {
    if (!ids.has(t.id)) return t
    // Mirror the storage: an undefined value removes the field.
    return Object.fromEntries(Object.entries({ ...t, ...patch }).filter(([, v]) => v !== undefined)) as unknown as Task
  })
}

export const useTasksStore = create<TasksState>()((set, get) => {
  const loader = createLoader(async () => {
    set({ tasks: await repositories.tasks.getAll(), loaded: true })
  })

  /** Tasks this person may change; the server would ignore the rest anyway. */
  const editable = (ids: string[]) =>
    ids.filter((id) => {
      const task = get().tasks.find((t) => t.id === id)
      return !task || canEditSpace(task.spaceId)
    })

  const patchMany = async (all: string[], patch: Partial<Draft<Task>>) => {
    const ids = editable(all)
    if (!ids.length) return
    await repositories.tasks.updateMany(ids, patch)
    set((s) => ({ tasks: applyPatch(s.tasks, new Set(ids), { ...patch, updatedAt: new Date() }) }))
  }

  return {
    tasks: [],
    loaded: false,
    load: loader.load,
    reload: loader.reload,

    createTask: async (input) => {
      await loader.load()
      const siblings = get().tasks.filter((t) => t.listId === input.listId && t.parentId === input.parentId)
      const task = await repositories.tasks.create(createTaskDraft(input, siblings))
      set((s) => ({ tasks: [...s.tasks, task] }))
      return task
    },

    updateTask: async (id, patch) => {
      await loader.load()
      await patchMany([id], patch)
    },

    moveTask: async (id, listId) => {
      await loader.load()
      const task = get().tasks.find((t) => t.id === id)
      const target = useListsStore.getState().lists.find((l) => l.id === listId)
      if (!task || !target || !canEditSpace(task.spaceId) || !canEditSpace(target.spaceId)) return id
      const ids = [id, ...childrenOf(get().tasks, id).map((t) => t.id)]
      if (target.spaceId === task.spaceId) {
        await patchMany(ids, { listId })
        return id
      }
      const moved = await repositories.tasks.moveAcross(ids, listId)
      await loader.reload()
      return moved.get(id) ?? id
    },

    toggleDone: async (id) => {
      await loader.load()
      const task = get().tasks.find((t) => t.id === id)
      if (!task) return
      const now = new Date()
      const patch = completionPatch(task, now)
      const ids = [id]
      if (patch.status === 'done') {
        const closing = [task, ...childrenOf(get().tasks, id).filter((t) => t.status !== 'done')]
        // Done means the work on it is over.
        for (const t of closing.filter((t) => t.timer)) await patchMany([t.id], stopPatch(t, now))
        ids.push(...closing.slice(1).map((t) => t.id))
      }
      await patchMany(ids, patch)
    },

    toggleWaiting: async (id) => {
      await loader.load()
      const task = get().tasks.find((t) => t.id === id)
      if (!task) return
      await patchMany([id], waitingPatch(task, new Date()))
    },

    placeOnBoard: async (id, columnId, beforeId) => {
      await loader.load()
      const task = get().tasks.find((t) => t.id === id)
      const list = useListsStore.getState().lists.find((l) => l.id === task?.listId)
      if (!task || !list || !editable([id]).length) return
      if (columnId === DONE_COLUMN) {
        // Done cards stand by the time they were completed, so there is no place to keep.
        if (task.status !== 'done') await get().toggleDone(id)
        return
      }
      const column = boardCards(get().tasks, list.id, columnsOf(list)).get(columnId)
      if (!column) return
      const back = task.status === 'done' ? completionPatch(task, new Date()) : {}
      for (const [cardId, boardOrder] of placeCard(column, id, beforeId)) {
        await patchMany([cardId], cardId === id ? { ...back, columnId, boardOrder } : { boardOrder })
      }
    },

    clearDone: async (listId) => {
      await loader.load()
      const list = useListsStore.getState().lists.find((l) => l.id === listId)
      if (!list) return
      const done = boardCards(get().tasks, listId, columnsOf(list)).get(DONE_COLUMN) ?? []
      const shown = done.filter((t) => !isCleared(t))
      await patchMany(shown.map((t) => t.id), { clearedAt: clearMark(shown, new Date()) })
    },

    restoreCleared: async (ids) => {
      await loader.load()
      await patchMany(ids, { clearedAt: undefined })
    },

    startTimer: async (id, mode) => {
      await loader.load()
      const now = new Date()
      for (const t of get().tasks.filter((t) => t.timer && t.id !== id)) await patchMany([t.id], stopPatch(t, now))
      const task = get().tasks.find((t) => t.id === id)
      if (!task) return
      await patchMany([id], { ...stopPatch(task, now), timer: newTimer(mode, now, 0, pomodoroLengths()) })
    },

    nextPomodoro: async (id) => {
      await loader.load()
      const task = get().tasks.find((t) => t.id === id)
      if (!task?.timer) return
      const now = new Date()
      // The finished pomodoros go to the log; the series and its count go on.
      const { round } = currentTimer(task.timer, now)
      await patchMany([id], { ...stopPatch(task, now), timer: newTimer('pomodoro', now, round, pomodoroLengths()) })
    },

    stopTimer: async (id) => {
      await loader.load()
      const task = get().tasks.find((t) => t.id === id)
      if (task?.timer) await patchMany([id], stopPatch(task, new Date()))
    },

    deleteTask: async (id) => {
      await loader.load()
      if (!editable([id]).length) return
      const ids = [id, ...childrenOf(get().tasks, id).map((t) => t.id)]
      await repositories.tasks.deleteMany(ids)
      get().forgetTasks(ids)
    },

    forgetTasks: (ids) => {
      const gone = new Set(ids)
      set((s) => ({ tasks: s.tasks.filter((t) => !gone.has(t.id)) }))
    },

    forgetTag: (tagId) => {
      set((s) => ({
        tasks: s.tasks.map((t) => (t.tags.includes(tagId) ? { ...t, tags: t.tags.filter((id) => id !== tagId) } : t)),
      }))
    },
  }
})
