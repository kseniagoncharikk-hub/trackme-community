import type { CSSProperties, DragEvent } from 'react'
import type { Task } from '@/domain/types'
import { TaskContextMenu } from '@/features/tasks/TaskContextMenu'
import { startTaskDrag } from './drag'

interface TaskChipProps {
  task: Task
  selected: boolean
  onSelect: (id: string) => void
  /** Time shown before the title. */
  time?: string
  /** Bar cut at the week edge: square corner on that side. */
  cutStart?: boolean
  cutEnd?: boolean
  /** Day under the pointer when dragging starts; see `startTaskDrag`. */
  dayAt?: (e: DragEvent) => string | undefined
  className?: string
  style?: CSSProperties
}

/** A task on the calendar: tone instead of a card, opens the task panel, drags to another day. */
export function TaskChip({ task, selected, onSelect, time, cutStart, cutEnd, dayAt, className = '', style }: TaskChipProps) {
  const done = task.status === 'done'
  return (
    <TaskContextMenu task={task}>
      <div
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(e) => startTaskDrag(e, task, dayAt?.(e))}
        onClick={(e) => {
          e.stopPropagation()
          onSelect(task.id)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onSelect(task.id)
          }
        }}
        title={task.title}
        style={style}
        className={`hover-tint flex min-w-0 cursor-default items-center gap-1.5 overflow-hidden px-1 text-ui focus-visible:outline focus-visible:-outline-offset-1 focus-visible:outline-ink ${
          cutStart ? '' : 'rounded-l-sm'
        } ${cutEnd ? '' : 'rounded-r-sm'} ${selected ? 'bg-side-active outline outline-1 -outline-offset-1 outline-ink' : 'bg-side'} ${
          done ? 'text-ink-3 line-through' : task.status === 'waiting' ? 'text-ink-2' : 'text-ink'
        } ${task.priority === 3 && !done ? 'font-semibold' : ''} ${className}`}
      >
        {time ? <span className="mono shrink-0 text-mono-s text-ink-2 no-underline">{time}</span> : null}
        <span className="truncate">{task.title}</span>
      </div>
    </TaskContextMenu>
  )
}
