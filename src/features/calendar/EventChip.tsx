import type { CSSProperties } from 'react'
import type { CalendarEvent } from '@/domain/ics'
import { formatClock, formatEventWhen } from '@/lib/formatDate'
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/Popover'
import { useCalendarName } from './useCalendarEvents'

interface EventChipProps {
  event: CalendarEvent
  /** Start time before the title; not on all-day meetings. */
  showTime?: boolean
  /** Tall enough to show the place under the title. */
  roomy?: boolean
  cutStart?: boolean
  cutEnd?: boolean
  className?: string
  style?: CSSProperties
}

/** A meeting from another calendar: an outline instead of a fill, since it can't be done or moved here. */
export function EventChip({ event, showTime, roomy, cutStart, cutEnd, className = '', style }: EventChipProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          title={event.title}
          style={style}
          className={`hover-tint flex min-w-0 overflow-hidden border border-rule bg-paper px-1 text-left text-ui text-ink-2 ${
            roomy ? 'flex-col items-start py-0.5' : 'items-center gap-1.5'
          } ${cutStart ? 'border-l-0' : 'rounded-l-sm'} ${cutEnd ? 'border-r-0' : 'rounded-r-sm'} ${className}`}
        >
          <span className={`flex min-w-0 items-center gap-1.5 ${roomy ? 'w-full' : ''}`}>
            {showTime && !event.allDay ? <span className="mono shrink-0 text-mono-s">{formatClock(event.start)}</span> : null}
            <span className="truncate">{event.title}</span>
          </span>
          {roomy && event.location ? <span className="w-full truncate text-ink-3">{event.location}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent>
        <EventDetails event={event} />
      </PopoverContent>
    </Popover>
  )
}

export function EventDetails({ event }: { event: CalendarEvent }) {
  const calendar = useCalendarName(event.calendarId)
  return (
    <div className="w-[260px]">
      <p className="text-body font-medium break-words text-ink">{event.title}</p>
      <p className="mono mt-2 text-mono text-ink-2">{formatEventWhen(event)}</p>
      {event.location ? <p className="mt-1 break-words text-ink-2">{event.location}</p> : null}
      <p className="mt-3 text-ink-3">Из календаря «{calendar}». Изменить встречу можно только там.</p>
    </div>
  )
}
