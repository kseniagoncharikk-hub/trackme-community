import { describe, expect, it } from 'vitest'
import { formatDateFull, formatDueDate, formatPeriod, formatWeekdayDate } from './formatDate'

const now = new Date(2026, 9, 6) // Tuesday

describe('formatDueDate', () => {
  it.each([
    ['2026-10-06', 'сегодня'],
    ['2026-10-07', 'завтра'],
    ['2026-10-05', 'вчера'],
    ['2026-10-09', 'пт'],
    ['2026-10-12', 'пн'],
    ['2026-10-13', '13 окт.'],
    ['2026-02-16', '16 февр.'],
    ['1999-02-16', '16.02.1999'],
    ['мусор', ''],
  ])('%s → %s', (key, label) => {
    expect(formatDueDate(key, now)).toBe(label)
  })

  it('formats the full date', () => {
    expect(formatDateFull('1999-02-16')).toBe('16.02.1999')
  })
})

describe('formatWeekdayDate', () => {
  it('capitalizes the weekday', () => {
    expect(formatWeekdayDate('2026-10-08')).toBe('Четверг, 8 окт.')
  })
})

describe('formatPeriod', () => {
  it('says until when once the period is under way', () => {
    expect(formatPeriod('2026-10-05', '2026-10-09', now)).toBe('до пт')
    expect(formatPeriod('2026-10-01', '2026-10-06', now)).toBe('сегодня')
  })

  it('shows both ends while the period is ahead', () => {
    expect(formatPeriod('2026-10-12', '2026-10-15', now)).toBe('12–15 окт.')
    expect(formatPeriod('2026-10-09', '2026-11-03', now)).toBe('пт–3 нояб.')
  })
})
