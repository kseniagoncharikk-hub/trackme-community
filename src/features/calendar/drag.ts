import type { DragEvent } from 'react'
import type { Task } from '@/domain/types'

const DRAG_TYPE = 'application/x-trackme-task'

/** Puts the task on the drag; `grabbedDay` is the day the pointer took it from, so a period moves by the right number of days. */
export function startTaskDrag(e: DragEvent, task: Task, grabbedDay?: string) {
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ id: task.id, grabbedDay }))
  e.dataTransfer.effectAllowed = 'move'
}

export function isTaskDrag(e: DragEvent): boolean {
  return e.dataTransfer.types.includes(DRAG_TYPE)
}

export function readTaskDrag(e: DragEvent): { id: string; grabbedDay?: string } | null {
  try {
    const value: unknown = JSON.parse(e.dataTransfer.getData(DRAG_TYPE))
    if (typeof value !== 'object' || value === null) return null
    const { id, grabbedDay } = value as Record<string, unknown>
    if (typeof id !== 'string') return null
    return typeof grabbedDay === 'string' ? { id, grabbedDay } : { id }
  } catch {
    return null
  }
}
