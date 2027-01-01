import { useState, type DragEvent, type MouseEvent } from 'react'
import { dropOnDayPatch, itemKey, monthWeeks, weekDays, weekSpans, type WeekSpan } from '@/domain/calendar'
import { addDaysToKey, fromDateKey, type DateKey } from '@/domain/date'
import { InlineInput } from '@/ui/InlineInput'
import { isTaskDrag } from './drag'
import { EventChip } from './EventChip'
import { TaskChip } from './TaskChip'
import { useCalendarEvents } from './useCalendarEvents'
import { useCalendarTasks } from './useCalendarTasks'
import { WEEKDAYS } from './weekdays'

/** Lanes a day cell shows; the rest is «ещё N». */
const LANES = 3
const LANE_HEIGHT = 22
const FIRST_LANE_TOP = 28

interface MonthGridProps {
  anchor: DateKey
  today: DateKey
  /** Opens the week of the day: the number in the cell and «ещё N». */
  onOpenWeek: (day: DateKey) => void
}

export function MonthGrid({ anchor, today, onOpenWeek }: MonthGridProps) {
  const { dated, selectedId, select, create, drop } = useCalendarTasks()
  const [creating, setCreating] = useState<DateKey | null>(null)
  const [dropDay, setDropDay] = useState<DateKey | null>(null)
  const month = fromDateKey(anchor).getMonth()
  const weeks = monthWeeks(anchor)
  const events = useCalendarEvents(weeks[0] ?? anchor, addDaysToKey(weeks.at(-1) ?? anchor, 6))

  return (
    <div role="grid" aria-label="Месяц" className="mt-6 select-none">
      <div role="row" className="grid grid-cols-7 border-b border-rule">
        {WEEKDAYS.map((d) => (
          <span key={d} role="columnheader" className="mono px-2 pb-1 text-mono-s text-ink-3">
            {d}
          </span>
        ))}
      </div>
      {weeks.map((week) => {
        const days = weekDays(week)
        const spans = weekSpans(dated, week, events)
        const dayAtX = (e: { clientX: number; currentTarget: Element }) => {
          const rect = e.currentTarget.getBoundingClientRect()
          return days[Math.min(6, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * 7)))] ?? week
        }
        return (
          <div
            key={week}
            role="row"
            className="relative h-[120px] border-b border-rule"
            onClick={(e: MouseEvent<HTMLDivElement>) => setCreating(dayAtX(e))}
            onDragOver={(e: DragEvent<HTMLDivElement>) => {
              if (!isTaskDrag(e)) return
              e.preventDefault()
              setDropDay(dayAtX(e))
            }}
            onDragLeave={() => setDropDay(null)}
            onDrop={(e) => {
              const day = dayAtX(e)
              setDropDay(null)
              drop(e, (task, grabbed) => dropOnDayPatch(task, grabbed, day))
            }}
          >
            <div className="grid h-full grid-cols-7">
              {days.map((day, i) => {
                const isToday = day === today
                const outside = fromDateKey(day).getMonth() !== month
                const hidden = spans.filter((s) => s.lane >= LANES && s.start <= i && s.end >= i).length
                return (
                  <div
                    key={day}
                    role="gridcell"
                    className={`relative ${i > 0 ? 'border-l border-rule' : ''} ${dropDay === day ? 'bg-select' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onOpenWeek(day)
                      }}
                      aria-label={`Неделя с ${fromDateKey(day).getDate()}`}
                      className={`mono hover-tint mt-1 ml-1 flex h-5 items-center gap-1.5 rounded-sm px-1 text-mono ${
                        isToday ? 'font-medium text-accent-ink' : outside ? 'text-ink-3' : 'text-ink'
                      }`}
                    >
                      {isToday ? <span aria-hidden className="size-1.5 bg-accent" /> : null}
                      {fromDateKey(day).getDate()}
                    </button>
                    {hidden > 0 ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onOpenWeek(day)
                        }}
                        className="mono hover-tint absolute bottom-1 left-1 rounded-sm px-1 text-mono-s whitespace-nowrap text-ink-2"
                      >
                        ещё {hidden}
                      </button>
                    ) : null}
                    {creating === day ? (
                      <div className="absolute inset-x-1 bottom-1 z-10 flex h-6 items-center rounded-sm border border-rule bg-paper px-1 select-text" onClick={(e) => e.stopPropagation()}>
                        <InlineInput
                          placeholder="Новая задача"
                          className="text-ui"
                          onCommit={(text) => {
                            create(text, day)
                            setCreating(null)
                          }}
                          onCancel={() => setCreating(null)}
                        />
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
            {spans
              .filter((s) => s.lane < LANES)
              .map((s) => (
                <SpanChip key={itemKey(s.item)} span={s} days={days} selectedId={selectedId} onSelect={select} />
              ))}
          </div>
        )
      })}
    </div>
  )
}

function SpanChip({ span, days, selectedId, onSelect }: { span: WeekSpan; days: DateKey[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const cols = span.end - span.start + 1
  const style = {
    top: FIRST_LANE_TOP + span.lane * LANE_HEIGHT,
    left: `calc(${(span.start / 7) * 100}% + ${span.continuesBefore ? 0 : 4}px)`,
    width: `calc(${(cols / 7) * 100}% - ${(span.continuesBefore ? 0 : 4) + (span.continuesAfter ? 0 : 4)}px)`,
  }
  if (span.item.kind === 'event') {
    const { event } = span.item
    return <EventChip event={event} showTime={cols === 1} cutStart={span.continuesBefore} cutEnd={span.continuesAfter} className="absolute h-5" style={style} />
  }
  const { task } = span.item
  return (
    <TaskChip
      task={task}
      selected={task.id === selectedId}
      onSelect={onSelect}
      time={!task.startDate && task.dueTime ? task.dueTime : undefined}
      cutStart={span.continuesBefore}
      cutEnd={span.continuesAfter}
      dayAt={(e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        return days[span.start + Math.min(cols - 1, Math.floor(((e.clientX - rect.left) / rect.width) * cols))]
      }}
      className="absolute h-5"
      style={style}
    />
  )
}
