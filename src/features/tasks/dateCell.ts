import { toDateKey } from '@/domain/date'
import type { Task } from '@/domain/types'
import { formatClock, formatDueDate, formatPeriod } from '@/lib/formatDate'

/** The date of a task in a row or on a card: due date, or when it was completed. */
export function dateCell(task: Task, ctx: { today: string; dayGroup: boolean }): { text: string; className: string } {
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
