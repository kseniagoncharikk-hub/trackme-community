/**
 * Calendar day without time or timezone, `YYYY-MM-DD`.
 * A `Date` would pin the day to a timezone and could shift it by one
 * when read elsewhere; a plain string also sorts and indexes correctly.
 */
export type DateKey = string

const pad = (n: number) => String(n).padStart(2, '0')

export function toDateKey(date: Date): DateKey {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Local midnight of the given day. */
export function fromDateKey(key: DateKey): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y ?? NaN, (m ?? NaN) - 1, d ?? NaN)
}

export function isDateKey(value: unknown): value is DateKey {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return toDateKey(fromDateKey(value)) === value
}

export function todayKey(now: Date = new Date()): DateKey {
  return toDateKey(now)
}

export function addDaysToKey(key: DateKey, days: number): DateKey {
  const date = fromDateKey(key)
  date.setDate(date.getDate() + days)
  return toDateKey(date)
}

export function isTimeOfDay(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}
