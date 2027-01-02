import type { DragEvent } from 'react'
import type { Task } from '@/domain/types'
import { startTaskDrag } from '@/features/calendar/drag'
import { LiveTimer } from '@/features/focus/TimerFace'
import { useTimeSpent } from '@/features/focus/useTimeSpent'
import { Checkbox } from '@/features/tasks/Checkbox'
import { CommentCount } from '@/features/tasks/CommentCount'
import { dateCell } from '@/features/tasks/dateCell'
import { TaskContextMenu } from '@/features/tasks/TaskContextMenu'
import type { RowContext } from '@/features/tasks/TaskRow'
import { useCompleteTask } from '@/features/tasks/useCompleteTask'
import { useSessionStore } from '@/stores/sessionStore'
import { Avatar } from '@/ui/Avatar'

const PRIORITY_LABEL = ['', 'низкий', 'средний', 'высокий'] as const

export type CardContext = Omit<RowContext, 'dayGroup' | 'showList' | 'listName'>

interface BoardCardProps {
  task: Task
  ctx: CardContext
  selected: boolean
  dragging: boolean
  /** False on touch screens, where «⋯» moves cards instead. */
  draggable: boolean
  onSelect: () => void
  onDragStart: () => void
  onDragEnd: () => void
  onMove: () => void
  /** For a card cleared off the board: puts it back. */
  onRestore?: () => void
}

export function BoardCard({ task, ctx, selected, dragging, draggable, onSelect, onDragStart, onDragEnd, onMove, onRestore }: BoardCardProps) {
  const { checked, completing, toggle } = useCompleteTask(task)
  const me = useSessionStore((s) => s.currentUserId)
  const spent = useTimeSpent(task)
  const done = task.status === 'done'
  const waiting = task.status === 'waiting'
  const editable = ctx.editable(task)
  const date = dateCell(task, { today: ctx.today, dayGroup: false })
  const { done: stepsDone, total: steps } = ctx.progress(task.id)
  const tags = task.tags.map(ctx.tagName).filter((n): n is string => !!n)
  const comments = ctx.comments(task.id)
  const assignee = ctx.assignee(task)
  const hasMeta = !!(date.text || steps || spent || task.timer || comments || tags.length || assignee)

  return (
    <TaskContextMenu task={task} disabled={!editable}>
      <article
        draggable={draggable && editable}
        onDragStart={(e: DragEvent) => {
          startTaskDrag(e, task)
          onDragStart()
        }}
        onDragEnd={onDragEnd}
        onClick={onSelect}
        className={`relative flex flex-col gap-2 rounded-md border bg-paper py-2.5 pr-2 pl-[18px] transition-opacity touch-only:[-webkit-touch-callout:none] touch-only:select-none ${
          selected ? 'border-ink' : 'border-rule pointer-fine:hover:border-ink-3'
        } ${dragging ? 'opacity-40' : ''}`}
      >
        {task.priority > 0 && !done ? (
          <span aria-hidden className="absolute top-3 left-1 flex h-4 gap-0.5">
            {Array.from({ length: task.priority }, (_, i) => (
              <span key={i} className="w-0.5 bg-ink" />
            ))}
          </span>
        ) : null}

        <div className="flex items-start gap-2.5">
          <span className="mt-[3px] shrink-0">
            <Checkbox
              checked={checked}
              waiting={waiting}
              label={done ? `Вернуть в работу: ${task.title}` : `Выполнить: ${task.title}`}
              disabled={!editable}
              onToggle={toggle}
            />
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onSelect()
            }}
            className={`min-w-0 flex-1 text-left [overflow-wrap:anywhere] transition-opacity ${completing ? 'opacity-50' : ''} ${
              done ? 'text-ink-3 line-through decoration-1' : waiting ? 'text-ink-2' : ''
            } ${task.priority === 3 && !done ? 'font-semibold' : ''}`}
          >
            {task.title || <span className="text-ink-3">Без названия</span>}
            {task.priority > 0 && !done ? <span className="sr-only">, приоритет {PRIORITY_LABEL[task.priority]}</span> : null}
          </button>
          {editable ? (
            <button
              type="button"
              aria-label={`Переместить: ${task.title}`}
              onClick={(e) => {
                e.stopPropagation()
                onMove()
              }}
              className="mono -my-3 -mr-2 hidden size-11 shrink-0 place-items-center text-mono text-ink-2 touch-only:grid"
            >
              ⋯
            </button>
          ) : null}
        </div>

        {hasMeta ? (
          <div className="mono flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-mono-s text-ink-2">
            {date.text ? <span className={date.className}>{date.text}</span> : null}
            {steps > 0 ? (
              <span aria-label={`Подзадачи: ${stepsDone} из ${steps}`}>
                {stepsDone}/{steps}
              </span>
            ) : null}
            {task.timer ? <LiveTimer timer={task.timer} /> : spent ? <span title={`Затрачено ${spent.total}`}>{spent.total}</span> : null}
            {comments > 0 ? <CommentCount count={comments} /> : null}
            {tags.map((name) => (
              <span key={name} className="max-w-full truncate">
                #{name}
              </span>
            ))}
            {assignee ? (
              <span className="mr-0.5 ml-auto inline-flex" aria-label={`Исполнитель: ${assignee.name}`}>
                <Avatar user={assignee} size={16} mine={assignee.id === me} />
              </span>
            ) : null}
          </div>
        ) : null}

        {onRestore && editable ? (
          <button
            type="button"
            aria-label={`Вернуть на доску: ${task.title}`}
            onClick={(e) => {
              e.stopPropagation()
              onRestore()
            }}
            className="hover-tint -my-1 ml-4.5 h-7 self-start rounded-sm px-1.5 text-ui text-ink-2 max-md:h-9"
          >
            Вернуть
          </button>
        ) : null}
      </article>
    </TaskContextMenu>
  )
}
