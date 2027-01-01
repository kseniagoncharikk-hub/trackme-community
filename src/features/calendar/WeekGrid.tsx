import { useEffect, useRef, useState, type DragEvent } from 'react'
import {
  dropOnDayPatch,
  isTimed,
  isTimedEvent,
  itemKey,
  moveToTimePatch,
  timedBlocks,
  TIMED_BLOCK_MINUTES,
  timeOfDay,
  weekDays,
  weekSpans,
  weekStartOf,
} from '@/domain/calendar'
import { fromDateKey, type DateKey } from '@/domain/date'
import { useNow } from '@/features/focus/useNow'
import { InlineInput } from '@/ui/InlineInput'
import { isTaskDrag } from './drag'
import { EventChip } from './EventChip'
import { TaskChip } from './TaskChip'
import { useCalendarEvents } from './useCalendarEvents'
import { useCalendarTasks } from './useCalendarTasks'
import { WEEKDAYS } from './weekdays'

const HOUR = 48
const LANE_HEIGHT = 22
/** Where the hour grid opens: the morning, not midnight. */
const FIRST_VISIBLE_HOUR = 7
const SNAP_MINUTES = 15

interface WeekGridProps {
  anchor: DateKey
  today: DateKey
}

export function WeekGrid({ anchor, today }: WeekGridProps) {
  const { dated, selectedId, select, create, drop } = useCalendarTasks()
  const days = weekDays(weekStartOf(anchor))
  const events = useCalendarEvents(days[0] ?? anchor, days[6] ?? anchor)
  const allDay = weekSpans(
    dated.filter((t) => !isTimed(t)),
    days[0] ?? anchor,
    events.filter((e) => !isTimedEvent(e)),
  )
  const lanes = Math.max(1, ...allDay.map((s) => s.lane + 1))
  const [creating, setCreating] = useState<{ day: DateKey; time?: string } | null>(null)
  const [dropTarget, setDropTarget] = useState<{ day: DateKey; time?: string } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = FIRST_VISIBLE_HOUR * HOUR
  }, [])

  const dayAtX = (e: { clientX: number; currentTarget: Element }) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return days[Math.min(6, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * 7)))] ?? anchor
  }
  const timeAtY = (e: { clientY: number; currentTarget: Element }, snap: number) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return timeOfDay(Math.floor((((e.clientY - rect.top) / HOUR) * 60) / snap) * snap)
  }

  const input = (day: DateKey, time?: string) => (
    <InlineInput
      placeholder="Новая задача"
      className="text-ui"
      onCommit={(text) => {
        create(text, day, time)
        setCreating(null)
      }}
      onCancel={() => setCreating(null)}
    />
  )

  return (
    <div className="mt-6 select-none">
      <div className="grid grid-cols-[48px_repeat(7,minmax(0,1fr))] border-b border-rule">
        <span />
        {days.map((day, i) => {
          const isToday = day === today
          return (
            <span key={day} className={`mono flex items-baseline gap-1.5 px-2 pb-1 text-mono ${isToday ? 'font-medium text-accent-ink' : 'text-ink-2'}`}>
              {isToday ? <span aria-hidden className="size-1.5 self-center bg-accent" /> : null}
              {WEEKDAYS[i]} {fromDateKey(day).getDate()}
            </span>
          )
        })}
      </div>

      <div className="grid grid-cols-[48px_minmax(0,1fr)] border-b border-rule">
        <span className="mono pt-1 text-mono-s text-ink-3">весь день</span>
        <div
          className="relative"
          style={{ height: lanes * LANE_HEIGHT + 8 }}
          onClick={(e) => setCreating({ day: dayAtX(e) })}
          onDragOver={(e: DragEvent<HTMLDivElement>) => {
            if (!isTaskDrag(e)) return
            e.preventDefault()
            setDropTarget({ day: dayAtX(e) })
          }}
          onDragLeave={() => setDropTarget(null)}
          onDrop={(e) => {
            const day = dayAtX(e)
            setDropTarget(null)
            // Dropped among all-day tasks, a task loses its time.
            drop(e, (task, grabbed) => ({ ...dropOnDayPatch(task, grabbed, day), dueTime: undefined }))
          }}
        >
          <div className="absolute inset-0 grid grid-cols-7">
            {days.map((day) => (
              <div key={day} className={`relative border-l border-rule ${dropTarget?.day === day && !dropTarget.time ? 'bg-select' : ''}`}>
                {creating?.day === day && !creating.time ? (
                  <div className="absolute inset-x-1 bottom-1 z-10 flex h-6 items-center rounded-sm border border-rule bg-paper px-1 select-text" onClick={(e) => e.stopPropagation()}>
                    {input(day)}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          {allDay.map((s) => {
            const cols = s.end - s.start + 1
            const style = {
              top: 4 + s.lane * LANE_HEIGHT,
              left: `calc(${(s.start / 7) * 100}% + ${s.continuesBefore ? 0 : 4}px)`,
              width: `calc(${(cols / 7) * 100}% - ${(s.continuesBefore ? 0 : 4) + (s.continuesAfter ? 0 : 4)}px)`,
            }
            if (s.item.kind === 'event') {
              return <EventChip key={itemKey(s.item)} event={s.item.event} cutStart={s.continuesBefore} cutEnd={s.continuesAfter} className="absolute h-5" style={style} />
            }
            const { task } = s.item
            return (
              <TaskChip
                key={task.id}
                task={task}
                selected={task.id === selectedId}
                onSelect={select}
                time={task.dueTime}
                cutStart={s.continuesBefore}
                cutEnd={s.continuesAfter}
                dayAt={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  return days[s.start + Math.min(cols - 1, Math.floor(((e.clientX - rect.left) / rect.width) * cols))]
                }}
                className="absolute h-5"
                style={style}
              />
            )
          })}
        </div>
      </div>

      <div ref={scroller} className="max-h-[calc(100dvh-320px)] min-h-[288px] overflow-y-auto">
        <div className="relative grid grid-cols-[48px_minmax(0,1fr)]" style={{ height: 24 * HOUR }}>
          <div>
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="mono block -translate-y-2 text-mono-s text-ink-3" style={{ height: HOUR }}>
                {h === 0 ? '' : `${String(h).padStart(2, '0')}:00`}
              </span>
            ))}
          </div>
          <div className="relative grid grid-cols-7">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-rule" style={{ top: h * HOUR }} />
            ))}
            {days.map((day) => {
              const blocks = timedBlocks(dated, day, events)
              const target = dropTarget?.day === day ? dropTarget.time : undefined
              return (
                <div
                  key={day}
                  className="relative border-l border-rule"
                  onClick={(e) => setCreating({ day, time: timeAtY(e, 30) })}
                  onDragOver={(e: DragEvent<HTMLDivElement>) => {
                    if (!isTaskDrag(e)) return
                    e.preventDefault()
                    setDropTarget({ day, time: timeAtY(e, SNAP_MINUTES) })
                  }}
                  onDragLeave={() => setDropTarget(null)}
                  onDrop={(e) => {
                    const time = timeAtY(e, SNAP_MINUTES)
                    setDropTarget(null)
                    drop(e, (task) => moveToTimePatch(task, day, time))
                  }}
                >
                  {target ? (
                    <span aria-hidden className="pointer-events-none absolute inset-x-1 rounded-sm bg-select" style={{ top: minutesOf(target) * (HOUR / 60), height: (TIMED_BLOCK_MINUTES * HOUR) / 60 }} />
                  ) : null}
                  {day === today ? <NowLine /> : null}
                  {blocks.map((b) => {
                    const position = {
                      top: (b.start * HOUR) / 60,
                      left: `calc(${(b.column / b.columns) * 100}% + 2px)`,
                      width: `calc(${100 / b.columns}% - 4px)`,
                    }
                    if (b.item.kind === 'event') {
                      const minutes = Math.max(b.end - b.start, TIMED_BLOCK_MINUTES)
                      return (
                        <EventChip
                          key={itemKey(b.item)}
                          event={b.item.event}
                          showTime
                          roomy={minutes >= 60}
                          className="absolute"
                          style={{ ...position, height: (minutes * HOUR) / 60 - 1 }}
                        />
                      )
                    }
                    const { task } = b.item
                    return (
                      <TaskChip
                        key={task.id}
                        task={task}
                        selected={task.id === selectedId}
                        onSelect={select}
                        time={task.dueTime}
                        dayAt={() => day}
                        className="absolute z-[1] h-6 border border-paper"
                        style={position}
                      />
                    )
                  })}
                  {creating?.day === day && creating.time ? (
                    <div
                      className="absolute inset-x-1 z-10 flex h-6 items-center rounded-sm border border-rule bg-paper px-1 select-text"
                      style={{ top: minutesOf(creating.time) * (HOUR / 60) }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="mono mr-1.5 text-mono-s text-ink-2">{creating.time}</span>
                      {input(day, creating.time)}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Current time across today's column; «сегодня» is what the accent is for. */
function NowLine() {
  const now = useNow(true)
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-x-0 z-[1] h-px bg-accent"
      style={{ top: ((now.getHours() * 60 + now.getMinutes()) * HOUR) / 60 }}
    />
  )
}
