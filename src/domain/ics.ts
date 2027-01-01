import ICAL from 'ical.js'
import { addDaysToKey, fromDateKey, toDateKey, type DateKey } from './date'

/** An occurrence of a meeting from a subscribed calendar. Read-only: the app never writes back. */
export interface CalendarEvent {
  /** Unique per occurrence: a repeating meeting has one per date. */
  key: string
  calendarId: string
  title: string
  location?: string
  allDay: boolean
  start: Date
  end: Date
  firstDay: DateKey
  /** Inclusive. */
  lastDay: DateKey
}

/** A parsed feed: meetings with their changed and cancelled occurrences attached. */
export type ParsedFeed = ICAL.Event[]

/** Daily meetings from years ago are walked from their first date; this caps a runaway rule. */
const MAX_OCCURRENCES = 20_000

/** Null when the text isn't a calendar. */
export function parseFeed(text: string): ParsedFeed | null {
  let root: ICAL.Component
  try {
    const jcal = ICAL.parse(text)
    if (!Array.isArray(jcal) || jcal[0] !== 'vcalendar') return null
    isolateZones(jcal as Jcal, `feed-${hash(text)}/`)
    root = new ICAL.Component(jcal)
  } catch {
    return null
  }
  // Times carry a TZID; without its definition they would read as local time.
  for (const zone of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(zone)

  const masters = new Map<string, ICAL.Event>()
  const exceptions: ICAL.Event[] = []
  for (const component of root.getAllSubcomponents('vevent')) {
    const event = new ICAL.Event(component)
    if (event.isRecurrenceException()) exceptions.push(event)
    else masters.set(event.uid, event)
  }
  for (const exception of exceptions) {
    const master = masters.get(exception.uid)
    // An exception whose series isn't in the feed still happened: keep it as a meeting of its own.
    if (master) master.relateException(exception)
    else masters.set(`${exception.uid}:${exception.recurrenceId.toString()}`, exception)
  }
  return [...masters.values()]
}

/** jCal: `[name, properties, components]`, a property is `[name, params, type, ...values]`. */
type Jcal = [string, [string, Record<string, unknown>, string, ...unknown[]][], Jcal[]]

/**
 * Zones are registered globally in ical.js. Renaming each feed's own zones with a
 * prefix keeps one calendar from redefining, say, Europe/Moscow for the others.
 * Same text, same prefix: a refresh re-registers the same names instead of piling up new ones.
 */
function isolateZones(root: Jcal, prefix: string) {
  const own = new Set<string>()
  for (const component of root[2]) {
    if (component[0] !== 'vtimezone') continue
    for (const property of component[1]) {
      if (property[0] === 'tzid' && typeof property[3] === 'string') {
        own.add(property[3])
        property[3] = prefix + property[3]
      }
    }
  }
  const walk = (component: Jcal) => {
    for (const property of component[1]) {
      const tzid = property[1].tzid
      if (typeof tzid === 'string' && own.has(tzid)) property[1].tzid = prefix + tzid
    }
    component[2].forEach(walk)
  }
  if (own.size) walk(root)
}

/** FNV-1a: a short stable tag for the feed's text. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

const cancelled = (component: ICAL.Component) => String(component.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED'

/** Occurrences touching the days `from`–`to`, inclusive, in the device's time zone. */
export function eventsBetween(feed: ParsedFeed, calendarId: string, from: DateKey, to: DateKey): CalendarEvent[] {
  const rangeStart = fromDateKey(from).getTime()
  const rangeEnd = fromDateKey(addDaysToKey(to, 1)).getTime()
  const result: CalendarEvent[] = []

  const add = (item: ICAL.Event, startTime: ICAL.Time, endTime: ICAL.Time) => {
    if (cancelled(item.component)) return
    const start = startTime.toJSDate()
    const end = endTime.toJSDate()
    if (start.getTime() >= rangeEnd || Math.max(end.getTime(), start.getTime() + 1) <= rangeStart) return
    result.push(toEvent(item, calendarId, startTime.isDate, start, end))
  }

  for (const event of feed) {
    if (!event.isRecurring()) {
      add(event, event.startDate, event.endDate)
      continue
    }
    const iterator = event.iterator()
    for (let i = 0, next = iterator.next(); next && i < MAX_OCCURRENCES; i++, next = iterator.next()) {
      const details = event.getOccurrenceDetails(next)
      if (details.startDate.toJSDate().getTime() >= rangeEnd) break
      add(details.item, details.startDate, details.endDate)
    }
  }
  return result.sort((a, b) => a.start.getTime() - b.start.getTime())
}

function toEvent(item: ICAL.Event, calendarId: string, allDay: boolean, start: Date, end: Date): CalendarEvent {
  const firstDay = toDateKey(start)
  // The end is exclusive: an all-day meeting on the 5th ends at the start of the 6th, a meeting until 00:00 belongs to the day before.
  const endDay = allDay ? addDaysToKey(toDateKey(end), -1) : toDateKey(new Date(end.getTime() - 1))
  const event: CalendarEvent = {
    key: `${calendarId}:${item.uid}:${start.toISOString()}`,
    calendarId,
    title: item.summary?.trim() || 'Без названия',
    allDay,
    start,
    end: end > start ? end : start,
    firstDay,
    lastDay: endDay > firstDay ? endDay : firstDay,
  }
  const location = item.location?.trim()
  if (location) event.location = location
  return event
}
