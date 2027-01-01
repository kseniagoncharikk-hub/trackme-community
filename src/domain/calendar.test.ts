import { describe, expect, it } from 'vitest'
import { dropOnDayPatch, itemKey, monthWeeks, moveToDayPatch, moveToTimePatch, tasksOnDay, timedBlocks, timeOfDay, weekSpans } from './calendar'
import { toDateKey } from './date'
import type { CalendarEvent } from './ics'
import { makeTask } from './testing'

describe('monthWeeks', () => {
  it('October 2026 starts on Thursday and takes five weeks', () => {
    expect(monthWeeks('2026-10-15')).toEqual(['2026-09-28', '2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26'])
  })

  it('a month spilling into a sixth week gets six', () => {
    // Nov 2026: Sunday the 1st, Monday the 30th.
    expect(monthWeeks('2026-11-03')).toHaveLength(6)
  })
})

describe('weekSpans', () => {
  const week = '2026-10-05'

  it('a period is one bar, cut where it leaves the week', () => {
    const period = makeTask({ id: 'p', startDate: '2026-10-01', dueDate: '2026-10-07' })
    expect(weekSpans([period], week)).toEqual([
      expect.objectContaining({ start: 0, end: 2, lane: 0, continuesBefore: true, continuesAfter: false }),
    ])
  })

  it('periods take the top lanes; single days fill the gaps beside them', () => {
    const single = makeTask({ id: 's', dueDate: '2026-10-05' })
    const period = makeTask({ id: 'p', startDate: '2026-10-06', dueDate: '2026-10-08' })
    const sameDay = makeTask({ id: 'd', dueDate: '2026-10-06' })
    const spans = weekSpans([single, sameDay, period], week)
    const lane = (id: string) => spans.find((s) => itemKey(s.item) === id)?.lane
    expect([lane('p'), lane('s'), lane('d')]).toEqual([0, 0, 1])
  })

  it('leaves out tasks without a date and from other weeks', () => {
    expect(weekSpans([makeTask({}), makeTask({ dueDate: '2026-10-12' })], week)).toEqual([])
  })
})

describe('tasksOnDay', () => {
  it('counts a period on each of its days', () => {
    const period = makeTask({ id: 'p', startDate: '2026-10-06', dueDate: '2026-10-08' })
    expect(tasksOnDay([period], '2026-10-07')).toHaveLength(1)
    expect(tasksOnDay([period], '2026-10-09')).toHaveLength(0)
  })
})

describe('timedBlocks', () => {
  it('overlapping tasks share the width; a later one gets the full width back', () => {
    const blocks = timedBlocks(
      [
        makeTask({ id: 'a', dueDate: '2026-10-06', dueTime: '10:00' }),
        makeTask({ id: 'b', dueDate: '2026-10-06', dueTime: '10:15' }),
        makeTask({ id: 'c', dueDate: '2026-10-06', dueTime: '11:00' }),
      ],
      '2026-10-06',
    )
    expect(blocks.map((b) => [itemKey(b.item), b.column, b.columns])).toEqual([
      ['a', 0, 2],
      ['b', 1, 2],
      ['c', 0, 1],
    ])
  })

  it('a period with a time stays out of the hour grid', () => {
    expect(timedBlocks([makeTask({ startDate: '2026-10-05', dueDate: '2026-10-06', dueTime: '10:00' })], '2026-10-06')).toEqual([])
  })
})

const meeting = (key: string, start: Date, end: Date, allDay = false): CalendarEvent => ({
  key,
  calendarId: 'cal',
  title: key,
  allDay,
  start,
  end,
  firstDay: toDateKey(start),
  lastDay: toDateKey(new Date(end.getTime() - 1)),
})

describe('meetings', () => {
  it('an overnight meeting is two blocks, one on each day, not a bar', () => {
    const night = meeting('night', new Date(2026, 9, 6, 22, 0), new Date(2026, 9, 7, 2, 0))
    expect(timedBlocks([], '2026-10-06', [night]).map((b) => [b.start, b.end])).toEqual([[22 * 60, 24 * 60]])
    expect(timedBlocks([], '2026-10-07', [night]).map((b) => [b.start, b.end])).toEqual([[0, 120]])
  })

  it('a long meeting shares the width with a task inside it', () => {
    const long = meeting('long', new Date(2026, 9, 6, 9, 0), new Date(2026, 9, 6, 12, 0))
    const task = makeTask({ id: 't', dueDate: '2026-10-06', dueTime: '10:00' })
    expect(timedBlocks([task], '2026-10-06', [long]).map((b) => [itemKey(b.item), b.column, b.columns])).toEqual([
      ['long', 0, 2],
      ['t', 1, 2],
    ])
  })

  it('an all-day meeting shares lanes with tasks in the week', () => {
    const trip = meeting('trip', new Date(2026, 9, 5), new Date(2026, 9, 8), true)
    const spans = weekSpans([makeTask({ id: 't', dueDate: '2026-10-05' })], '2026-10-05', [trip])
    expect(spans.map((s) => [itemKey(s.item), s.start, s.end, s.lane])).toEqual([
      ['trip', 0, 2, 0],
      ['t', 0, 0, 1],
    ])
  })
})

describe('moving', () => {
  it('a period keeps its length and its time', () => {
    const period = makeTask({ startDate: '2026-10-06', dueDate: '2026-10-08', dueTime: '18:00' })
    expect(moveToDayPatch(period, '2026-10-12')).toEqual({ startDate: '2026-10-12', dueDate: '2026-10-14' })
  })

  it('a single day just changes its date', () => {
    expect(moveToDayPatch(makeTask({ dueDate: '2026-10-06', dueTime: '09:00' }), '2026-10-09')).toEqual({ dueDate: '2026-10-09' })
  })

  it('dropped on an hour, a period ends that day', () => {
    const period = makeTask({ startDate: '2026-10-06', dueDate: '2026-10-08' })
    expect(moveToTimePatch(period, '2026-10-10', '14:30')).toEqual({ startDate: '2026-10-08', dueDate: '2026-10-10', dueTime: '14:30' })
  })

  it('a period grabbed by its middle lands with that day on the target', () => {
    const period = makeTask({ startDate: '2026-10-06', dueDate: '2026-10-08' })
    expect(dropOnDayPatch(period, '2026-10-07', '2026-10-14')).toEqual({ startDate: '2026-10-13', dueDate: '2026-10-15' })
  })

  it('timeOfDay stays within the day', () => {
    expect([timeOfDay(0), timeOfDay(615), timeOfDay(1500)]).toEqual(['00:00', '10:15', '23:59'])
  })
})

describe('feedName', () => {
  it('takes the calendar name from the file, unfolded and unescaped', async () => {
    const { feedName } = await import('./calendarFeeds')
    expect(feedName('BEGIN:VCALENDAR\r\nX-WR-CALNAME:STUDIO\\, работа\r\nEND:VCALENDAR')).toBe('STUDIO, работа')
    expect(feedName('BEGIN:VCALENDAR\r\nX-WR-CALNAME:Очень дл\r\n инное\r\nEND:VCALENDAR')).toBe('Очень длинное')
    expect(feedName('BEGIN:VCALENDAR\r\nEND:VCALENDAR')).toBeUndefined()
  })
})
