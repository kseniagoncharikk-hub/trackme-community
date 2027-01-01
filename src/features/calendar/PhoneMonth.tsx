import { eventsOnDay, monthWeeks, tasksOnDay, weekDays } from '@/domain/calendar'
import { addDaysToKey, fromDateKey, type DateKey } from '@/domain/date'
import type { CalendarEvent } from '@/domain/ics'
import { compareDone, subtaskProgress } from '@/domain/tasks'
import { QuickAdd } from '@/features/tasks/QuickAdd'
import { TaskRow, type RowContext } from '@/features/tasks/TaskRow'
import { useShareFields } from '@/features/tasks/useShareFields'
import { formatClock, formatWeekdayDate } from '@/lib/formatDate'
import { useListsStore } from '@/stores/listsStore'
import { useTagsStore } from '@/stores/tagsStore'
import { useTasksStore } from '@/stores/tasksStore'
import { EmptyState } from '@/ui/EmptyState'
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/Popover'
import { EventDetails } from './EventChip'
import { useCalendarEvents } from './useCalendarEvents'
import { useCalendarTasks } from './useCalendarTasks'
import { WEEKDAYS } from './weekdays'

/** Marks under a day number: one per task, at most this many. */
const MAX_MARKS = 3

interface PhoneMonthProps {
  anchor: DateKey
  today: DateKey
  onPick: (day: DateKey) => void
}

/** Phone: a compact month to pick the day, the day's tasks below it as ordinary rows. */
export function PhoneMonth({ anchor, today, onPick }: PhoneMonthProps) {
  const { dated, selectedId, select } = useCalendarTasks()
  const tasks = useTasksStore((s) => s.tasks)
  const lists = useListsStore((s) => s.lists)
  const inboxId = useListsStore((s) => s.inboxId)
  const tags = useTagsStore((s) => s.tags)
  const shareFields = useShareFields()
  const month = fromDateKey(anchor).getMonth()
  const weeks = monthWeeks(anchor)
  const events = useCalendarEvents(weeks[0] ?? anchor, addDaysToKey(weeks.at(-1) ?? anchor, 6))
  const dayEvents = eventsOnDay(events, anchor)

  const onDay = tasksOnDay(dated, anchor)
  const active = onDay.filter((t) => t.status !== 'done').sort((a, b) => (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') || b.priority - a.priority || a.order - b.order)
  const done = onDay.filter((t) => t.status === 'done').sort(compareDone)
  const ctx: RowContext = {
    today,
    dayGroup: true,
    showList: true,
    listName: (id) => lists.find((l) => l.id === id)?.name ?? '',
    tagName: (id) => tags.find((t) => t.id === id)?.name,
    progress: (id) => subtaskProgress(tasks, id),
    ...shareFields,
  }

  return (
    <div className="mt-4">
      <div role="grid" aria-label="Месяц" className="grid grid-cols-7">
        {WEEKDAYS.map((d) => (
          <span key={d} role="columnheader" className="mono grid h-6 place-items-center text-mono-s text-ink-3">
            {d}
          </span>
        ))}
        {weeks.flatMap(weekDays).map((day) => {
          const picked = day === anchor
          const isToday = day === today
          const outside = fromDateKey(day).getMonth() !== month
          const count = tasksOnDay(dated, day).filter((t) => t.status !== 'done').length + eventsOnDay(events, day).length
          return (
            <button
              key={day}
              type="button"
              aria-pressed={picked}
              onClick={() => onPick(day)}
              className={`mono flex h-11 flex-col items-center justify-center gap-1 rounded-sm text-mono ${
                picked ? 'bg-ink text-paper' : `hover-tint ${isToday ? 'font-medium text-accent-ink' : outside ? 'text-ink-3' : 'text-ink'}`
              }`}
            >
              {fromDateKey(day).getDate()}
              <span aria-hidden className="flex h-1 gap-0.5">
                {Array.from({ length: Math.min(count, MAX_MARKS) }, (_, i) => (
                  <span key={i} className={`size-1 ${picked ? 'bg-paper' : 'bg-ink-2'}`} />
                ))}
              </span>
            </button>
          )
        })}
      </div>

      <h2 className="mt-6 mb-1 flex items-baseline justify-between pl-4 text-ui font-semibold">
        <span className="flex items-center gap-2">
          {anchor === today ? <span aria-hidden className="size-1.5 bg-accent" /> : null}
          {formatWeekdayDate(anchor)}
        </span>
        <span className="mono pr-1 text-mono font-normal text-ink-2">{active.length || ''}</span>
      </h2>
      {dayEvents.length ? (
        <ul aria-label="Встречи" className="border-b border-rule">
          {dayEvents.map((event) => (
            <li key={event.key}>
              <Popover>
                <PopoverTrigger className="hover-tint grid h-11 w-full grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-x-3 border-t border-rule pr-1 pl-4 text-left">
                  <span aria-hidden />
                  <span className="truncate text-ink-2">{event.title}</span>
                  <span className="mono text-mono text-ink-2">{eventTime(event, anchor)}</span>
                </PopoverTrigger>
                <PopoverContent>
                  <EventDetails event={event} />
                </PopoverContent>
              </Popover>
            </li>
          ))}
        </ul>
      ) : null}
      {inboxId ? <QuickAdd defaults={{ listId: inboxId, dueDate: anchor }} /> : null}
      {onDay.length === 0 && dayEvents.length === 0 ? (
        <EmptyState hint="На этот день задач нет." lines={3} />
      ) : (
        <ul className={inboxId ? '' : 'border-t border-rule'}>
          {[...active, ...done].map((task) => (
            <TaskRow key={task.id} task={task} ctx={ctx} selected={task.id === selectedId} onSelect={select} />
          ))}
        </ul>
      )}
    </div>
  )
}

/** Time of a meeting as seen from one of its days. */
function eventTime(event: CalendarEvent, day: DateKey): string {
  if (event.allDay) return 'весь день'
  if (event.firstDay === event.lastDay) return `${formatClock(event.start)}–${formatClock(event.end)}`
  if (day === event.firstDay) return `с ${formatClock(event.start)}`
  if (day === event.lastDay) return `до ${formatClock(event.end)}`
  return 'весь день'
}
