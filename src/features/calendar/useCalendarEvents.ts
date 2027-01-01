import { useMemo } from 'react'
import type { DateKey } from '@/domain/date'
import { eventsBetween, type CalendarEvent } from '@/domain/ics'
import { useCalendarsStore } from '@/stores/calendarsStore'

/** Meetings from the subscribed calendars touching `from`–`to`. */
export function useCalendarEvents(from: DateKey, to: DateKey): CalendarEvent[] {
  const calendars = useCalendarsStore((s) => s.calendars)
  return useMemo(
    () =>
      calendars
        .flatMap(({ subscription, feed }) => (feed ? eventsBetween(feed, subscription.id, from, to) : []))
        .sort((a, b) => a.start.getTime() - b.start.getTime()),
    [calendars, from, to],
  )
}

/** Name of the calendar a meeting comes from. */
export function useCalendarName(id: string): string {
  return useCalendarsStore((s) => s.calendars.find((c) => c.subscription.id === id)?.subscription.name ?? '')
}
