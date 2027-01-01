import { differenceInCalendarDays, format, isSameYear } from 'date-fns'
import { ru } from 'date-fns/locale'
import { fromDateKey, isDateKey, toDateKey, type DateKey } from '@/domain/date'

// Explicit list instead of date-fns/Intl: date-fns gives «фев.», and Intl
// output depends on the engine's ICU version.
const MONTHS_SHORT = [
  'янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.',
  'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.',
]

// Both formatters return '' for a malformed key: date-fns throws on an
// invalid date, and one bad record must not take down the whole list.

/** `16.02.1999` */
export function formatDateFull(key: DateKey): string {
  if (!isDateKey(key)) return ''
  return format(fromDateKey(key), 'dd.MM.yyyy')
}

/**
 * Compact label for task rows: «сегодня», «завтра», «вчера»,
 * weekday («пн») within the coming week, «16 февр.» within the year,
 * full date otherwise.
 */
export function formatDueDate(key: DateKey, now: Date = new Date()): string {
  if (!isDateKey(key)) return ''
  const date = fromDateKey(key)
  const days = differenceInCalendarDays(date, now)

  if (days === 0) return 'сегодня'
  if (days === 1) return 'завтра'
  if (days === -1) return 'вчера'
  if (days > 1 && days < 7) return format(date, 'EEEEEE', { locale: ru })
  if (isSameYear(date, now)) return `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`
  return formatDateFull(key)
}

/**
 * Date column for a period that isn't overdue: «до пт» once under way,
 * «12–15 окт.» or «пт–20 окт.» while ahead.
 */
export function formatPeriod(start: DateKey, due: DateKey, now: Date = new Date()): string {
  if (!isDateKey(start) || !isDateKey(due)) return ''
  const today = toDateKey(now)
  if (due === today) return 'сегодня'
  if (start <= today) return `до ${formatDueDate(due, now)}`
  const a = fromDateKey(start)
  const b = fromDateKey(due)
  if (a.getMonth() === b.getMonth() && isSameYear(a, b) && isSameYear(a, now)) {
    return `${a.getDate()}–${b.getDate()} ${MONTHS_SHORT[b.getMonth()]}`
  }
  return `${formatDueDate(start, now)}–${formatDueDate(due, now)}`
}

/** Header of the «Сегодня» screen: `вт, 06.10.2026`. */
export function formatDayHeader(date: Date): string {
  return format(date, 'EEEEEE, dd.MM.yyyy', { locale: ru })
}

/** Group header for a day within the week: `Четверг, 8 окт.` */
export function formatWeekdayDate(key: DateKey): string {
  if (!isDateKey(key)) return ''
  const date = fromDateKey(key)
  const weekday = format(date, 'EEEE', { locale: ru })
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`
}

/** `HH:mm` of a moment, for completion times. */
export function formatClock(date: Date): string {
  return format(date, 'HH:mm')
}

/** When something happened, for comments and notifications: `сегодня 14:05`, `12 окт. 09:30`. */
export function formatMoment(at: Date, now: Date = new Date()): string {
  return `${formatDueDate(toDateKey(at), now)} ${formatClock(at)}`
}

/** Days of a range regardless of today: `5–11 окт.`, `28 сент.–4 окт.` */
export function formatDayRange(start: DateKey, end: DateKey): string {
  if (!isDateKey(start) || !isDateKey(end)) return ''
  const a = fromDateKey(start)
  const b = fromDateKey(end)
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()}–${b.getDate()} ${MONTHS_SHORT[b.getMonth()]}`
    : `${a.getDate()} ${MONTHS_SHORT[a.getMonth()]}–${b.getDate()} ${MONTHS_SHORT[b.getMonth()]}`
}

/** When a meeting is: `ср, 7 окт., 10:00–11:30`, `7–9 окт., весь день`, `7 окт., 22:00 – 8 окт., 02:00`. */
export function formatEventWhen(event: { allDay: boolean; start: Date; end: Date; firstDay: DateKey; lastDay: DateKey }): string {
  const day = (key: DateKey) => {
    const date = fromDateKey(key)
    return `${format(date, 'EEEEEE', { locale: ru })}, ${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`
  }
  if (event.allDay) return event.firstDay === event.lastDay ? `${day(event.firstDay)}, весь день` : `${formatDayRange(event.firstDay, event.lastDay)}, весь день`
  const from = formatClock(event.start)
  const to = formatClock(event.end)
  return event.firstDay === event.lastDay ? `${day(event.firstDay)}, ${from}–${to}` : `${day(event.firstDay)}, ${from} – ${day(event.lastDay)}, ${to}`
}
