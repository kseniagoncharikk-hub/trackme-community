import { toDateKey } from '@/domain/date'
import { waitingDays } from '@/domain/tasks'
import type { Task } from '@/domain/types'
import { LiveTimer } from '@/features/focus/TimerFace'
import { useTimeSpent } from '@/features/focus/useTimeSpent'
import { formatClock, formatDueDate, formatPeriod } from '@/lib/formatDate'
import { useSessionStore } from '@/stores/sessionStore'
import { Avatar } from '@/ui/Avatar'
import { Checkbox } from './Checkbox'
import { TaskContextMenu } from './TaskContextMenu'
import { useCompleteTask } from './useCompleteTask'

const PRIORITY_LABEL = ['', 'низкий', 'средний', 'высокий'] as const

export interface RowContext {
  today: string
  /** Inside a group for one specific day the date is implied; show only the time. */
  dayGroup: boolean
  showList: boolean
  listName: (listId: string) => string
  tagName: (tagId: string) => string | undefined
  progress: (taskId: string) => { done: number; total: number }
  /** In a shared list: who does it, null when nobody; undefined outside shared lists. */
  assignee: (task: Task) => { id: string; name: string; avatar?: string } | null | undefined
  /** False in a list shared for viewing only. */
  editable: (task: Task) => boolean
  /** How many comments the task has. */
  comments: (taskId: string) => number
}

interface TaskRowProps {
  task: Task
  ctx: RowContext
  subtask?: boolean
  selected: boolean
  onSelect: (id: string) => void
}

function dateCell(task: Task, ctx: RowContext): { text: string; className: string } {
  if (task.status === 'done') {
    const at = task.completedAt
    if (!at) return { text: '', className: '' }
    const key = toDateKey(at)
    return { text: key === ctx.today ? formatClock(at) : formatDueDate(key), className: 'text-ink-3' }
  }
  const due = task.dueDate
  if (!due) return { text: '', className: '' }
  if (due < ctx.today) return { text: [formatDueDate(due), task.dueTime].filter(Boolean).join(' '), className: 'font-medium text-ink' }
  // Same colour rule as the date: today is accent, every other day quiet.
  const className = due === ctx.today ? 'text-accent-ink' : 'text-ink-2'
  if (task.startDate && due !== ctx.today) return { text: formatPeriod(task.startDate, due), className }
  if (ctx.dayGroup) return { text: task.dueTime ?? '', className }
  return { text: [formatDueDate(due), task.dueTime].filter(Boolean).join(' '), className }
}

function waitingLabel(days: number): string {
  return days === 0 ? 'жду' : `жду ${days} дн.`
}

export function TaskRow({ task, ctx, subtask, selected, onSelect }: TaskRowProps) {
  const { checked, completing, toggle } = useCompleteTask(task)
  const done = task.status === 'done'
  const waiting = task.status === 'waiting'

  const date = dateCell(task, ctx)
  const spent = useTimeSpent(task)
  const { done: stepsDone, total: steps } = ctx.progress(task.id)
  const tags = task.tags.map(ctx.tagName).filter((n): n is string => !!n)
  const assignee = ctx.assignee(task)
  const comments = ctx.comments(task.id)
  const me = useSessionStore((s) => s.currentUserId)
  const editable = ctx.editable(task)

  return (
    <TaskContextMenu task={task} disabled={!editable}>
      <li
        onClick={() => onSelect(task.id)}
        // No iOS text callout on long press: the press opens the row menu.
        className={`hover-tint relative grid touch-only:select-none touch-only:[-webkit-touch-callout:none] h-[38px] items-center max-md:h-11 gap-x-3 border-b border-rule pr-1 has-[.row-title:focus-visible]:outline has-[.row-title:focus-visible]:-outline-offset-1 has-[.row-title:focus-visible]:outline-ink ${
          ctx.showList
            ? 'grid-cols-[14px_minmax(0,1fr)_auto_76px] md:grid-cols-[14px_minmax(0,1fr)_auto_96px_40px_88px]'
            : 'grid-cols-[14px_minmax(0,1fr)_auto_76px] md:grid-cols-[14px_minmax(0,1fr)_auto_40px_88px]'
        } ${subtask ? 'pl-10' : 'pl-4'} ${selected ? 'bg-select' : ''}`}
      >
        {task.priority > 0 && !done ? (
          // One tick per level, like TickTick's «!»: tone alone was too subtle to tell low from medium.
          <span aria-hidden className={`absolute top-1/2 flex h-4 -translate-y-1/2 gap-0.5 ${subtask ? 'left-[26px]' : 'left-0.5'}`}>
            {Array.from({ length: task.priority }, (_, i) => (
              <span key={i} className="w-0.5 bg-ink" />
            ))}
          </span>
        ) : null}

        <Checkbox
          checked={checked}
          waiting={waiting}
          label={done ? `Вернуть в работу: ${task.title}` : `Выполнить: ${task.title}`}
          disabled={!editable}
          onToggle={toggle}
        />

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onSelect(task.id)
          }}
          className={`row-title truncate text-left outline-none transition-opacity duration-150 ${
            completing ? 'opacity-50' : ''
          } ${done ? 'text-ink-3 line-through decoration-1' : ''} ${waiting ? 'text-ink-2' : ''} ${task.priority === 3 && !done ? 'font-semibold' : ''}`}
        >
          {task.title || <span className="text-ink-3">Без названия</span>}
          {task.priority > 0 && !done ? <span className="sr-only">, приоритет {PRIORITY_LABEL[task.priority]}</span> : null}
        </button>

        <span className="flex items-center gap-3 text-ink-2">
          {task.timer ? <LiveTimer timer={task.timer} /> : null}
          {waiting ? (
            <span className="mono text-mono" title={task.waitingFor ? `Жду: ${task.waitingFor}` : undefined}>
              {waitingLabel(waitingDays(task, ctx.today))}
            </span>
          ) : null}
          {tags.map((name) => (
            <span key={name} className="mono hidden text-mono-s md:inline">
              #{name}
            </span>
          ))}
          {steps > 0 ? (
            <span className="mono text-mono">
              {stepsDone}/{steps}
            </span>
          ) : null}
          {comments > 0 ? (
            // A bubble and a number: the words «2 комм.» pushed the title out of a narrow row.
            <span className="mono inline-flex items-center gap-1 text-mono" aria-label={`Комментариев: ${comments}`}>
              <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1">
                <path d="M1.5 2.5h9v6h-5l-2.5 2v-2h-1.5z" strokeLinejoin="round" />
              </svg>
              {comments}
            </span>
          ) : null}
          {assignee ? (
            <span className="inline-flex" aria-label={`Исполнитель: ${assignee.name}`}>
              <Avatar user={assignee} size={16} mine={assignee.id === me} />
            </span>
          ) : null}
        </span>

        {ctx.showList ? (
          <span className="hidden truncate text-ui text-ink-3 md:block">{subtask ? '' : ctx.listName(task.listId)}</span>
        ) : null}
        <span
          title={spent ? `Затрачено ${spent.total}` : undefined}
          className={`mono hidden text-right text-mono md:block ${
            spent?.running ? 'text-accent-ink' : done ? 'text-ink-3' : 'text-ink-2'
          }`}
        >
          {spent?.total ?? ''}
        </span>
        <span className={`mono truncate text-right text-mono ${date.className}`}>{date.text}</span>
      </li>
    </TaskContextMenu>
  )
}
