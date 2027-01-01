import { describe, expect, it } from 'vitest'
import { formatDuration, formatTimer, parseDuration } from './duration'

describe('duration', () => {
  it.each([
    ['30', 30],
    ['30м', 30],
    ['30 мин', 30],
    ['1ч', 60],
    ['1ч30', 90],
    ['1ч 30м', 90],
    ['1:30', 90],
  ])('parses %s', (text, minutes) => {
    expect(parseDuration(text)).toBe(minutes)
  })

  it.each(['', 'час', '0', '25ч', '1:75'])('rejects %s', (text) => {
    expect(parseDuration(text)).toBeUndefined()
  })

  it('formats compactly', () => {
    expect(formatDuration(30)).toBe('30м')
    expect(formatDuration(60)).toBe('1ч')
    expect(formatDuration(95)).toBe('1ч35')
    expect(formatDuration(65)).toBe('1ч05')
  })

  it('formats a timer face', () => {
    expect(formatTimer(0)).toBe('0:00')
    expect(formatTimer(247_000)).toBe('4:07')
    expect(formatTimer(1_000.5)).toBe('0:02')
    expect(formatTimer(3_723_000)).toBe('1:02:03')
  })
})
