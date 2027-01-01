import { describe, expect, it } from 'vitest'
import { addDaysToKey, fromDateKey, isDateKey, isTimeOfDay, toDateKey } from './date'

describe('date keys', () => {
  it('round-trips a local date', () => {
    expect(toDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(fromDateKey('2026-01-05').getDate()).toBe(5)
  })

  it('adds days across month and year boundaries', () => {
    expect(addDaysToKey('2026-01-31', 1)).toBe('2026-02-01')
    expect(addDaysToKey('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDaysToKey('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('validates keys and times', () => {
    expect(isDateKey('2026-02-28')).toBe(true)
    expect(isDateKey('2026-02-30')).toBe(false)
    expect(isDateKey('06.10.2026')).toBe(false)
    expect(isTimeOfDay('09:05')).toBe(true)
    expect(isTimeOfDay('24:00')).toBe(false)
  })
})
