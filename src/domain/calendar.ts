import { differenceInCalendarDays, startOfMonth, startOfWeek } from 'date-fns'
import { addDaysToKey, fromDateKey, toDateKey, type DateKey } from './date'
import { firstDay } from './tasks'
import type { CalendarEvent } from './ics'
import type { Task } from './types'

/** Monday of the week the day is in. */
export function weekStartOf(day: DateKey): DateKey {
  return toDateKey(startOfWeek(fromDateKey(day), { weekStartsOn: 1 }))
}

/** Mondays of the weeks that hold the month of `day`: five or six, never padded to a fixed count. */
export function monthWeeks(day: DateKey): DateKey[] {
  const first = toDateKey(startOfMonth(fromDateKey(day)))
  const month = fromDateKey(first).getMonth()
  const weeks: DateKey[] = []
  for (let week = weekStartOf(first); weekHasMonth(week, month); week = addDaysToKey(week, 7)) weeks.push(week)
  return weeks
}

function weekHasMonth(week: DateKey, month: number): boolean {
  return [0, 6].some((d) => fromDateKey(addDaysToKey(week, d)).getMonth() === month)
}

export function weekDays(week: DateKey): DateKey[] {
  return Array.from({ length: 7 }, (_, i) => addDaysToKey(week, i))
}

/** What the calendar draws: the user's task, or a meeting from a subscribed calendar. */
export type CalendarItem = { kind: 'task'; task: Task } | { kind: 'event'; event: CalendarEvent }

export const itemKey = (item: CalendarItem) => (item.kind === 'task' ? item.task.id : item.event.key)

function itemDays(item: CalendarItem): { from: DateKey; to: DateKey } | null {
  if (item.kind === 'event') return { from: item.event.firstDay, to: item.event.lastDay }
  const from = firstDay(item.task)
  return from && item.task.dueDate ? { from, to: item.task.dueDate } : null
}

const pad = (n: number) => String(n).padStart(2, '0')
const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`

function itemTime(item: CalendarItem): string {
  if (item.kind === 'task') return item.task.dueTime ?? ''
  return item.event.allDay ? '' : clock(item.event.start)
}

/** An item drawn across days of one week: columns 0–6, lane counted from the top. */
export interface WeekSpan {
  item: CalendarItem
  start: number
  end: number
  lane: number
  /** The item goes on before or after this week: the bar is cut, not rounded off. */
  continuesBefore: boolean
  continuesAfter: boolean
}

/** Longest first, so periods keep the top lanes and read as bars; then by day, time and priority. */
function compareForLanes(a: CalendarItem, b: CalendarItem): number {
  const days = (i: CalendarItem) => itemDays(i) ?? { from: '', to: '' }
  const length = (i: CalendarItem) => differenceInCalendarDays(fromDateKey(days(i).to), fromDateKey(days(i).from))
  const task = (i: CalendarItem) => (i.kind === 'task' ? i.task : null)
  return (
    length(b) - length(a) ||
    days(a).from.localeCompare(days(b).from) ||
    itemTime(a).localeCompare(itemTime(b)) ||
    (task(b)?.priority ?? 0) - (task(a)?.priority ?? 0) ||
    (task(a)?.order ?? 0) - (task(b)?.order ?? 0)
  )
}

/** Tasks with a date and meetings in the week, as bars packed into the fewest lanes. */
export function weekSpans(tasks: readonly Task[], week: DateKey, events: readonly CalendarEvent[] = []): WeekSpan[] {
  const end = addDaysToKey(week, 6)
  const items: CalendarItem[] = [
    ...tasks.map((task): CalendarItem => ({ kind: 'task', task })),
    ...events.map((event): CalendarItem => ({ kind: 'event', event })),
  ]
  const lanes: number[][] = []
  return items
    .filter((item) => {
      const days = itemDays(item)
      return days !== null && days.from <= end && days.to >= week
    })
    .sort(compareForLanes)
    .map((item) => {
      const { from, to } = itemDays(item) ?? { from: week, to: week }
      const start = Math.max(0, differenceInCalendarDays(fromDateKey(from), fromDateKey(week)))
      const stop = Math.min(6, differenceInCalendarDays(fromDateKey(to), fromDateKey(week)))
      let lane = lanes.findIndex((used) => used.every((col) => col < start || col > stop))
      if (lane === -1) lane = lanes.push([]) - 1
      for (let col = start; col <= stop; col++) lanes[lane]?.push(col)
      return { item, start, end: stop, lane, continuesBefore: from < week, continuesAfter: to > end }
    })
}

/** Tasks on the day: a period counts on every day it covers. */
export function tasksOnDay(tasks: readonly Task[], day: DateKey): Task[] {
  return tasks.filter((t) => {
    const from = firstDay(t)
    return from !== undefined && from <= day && t.dueDate !== undefined && t.dueDate >= day
  })
}

/** Meetings on the day, in order. */
export function eventsOnDay(events: readonly CalendarEvent[], day: DateKey): CalendarEvent[] {
  return events.filter((e) => e.firstDay <= day && e.lastDay >= day)
}

/** Placed in the hour grid: a single-day task pinned to a time. A period stays in the all-day row. */
export function isTimed(task: Task): boolean {
  return task.dueTime !== undefined && task.startDate === undefined
}

const DAY_MS = 24 * 60 * 60_000

/** A meeting with a time and shorter than a day goes in the hour grid, split at midnight; longer ones are bars. */
export function isTimedEvent(event: CalendarEvent): boolean {
  return !event.allDay && event.end.getTime() - event.start.getTime() < DAY_MS
}

/** Tasks have no length, so a timed one takes this much of the grid; so does a very short meeting. */
export const TIMED_BLOCK_MINUTES = 30

export interface TimedBlock {
  item: CalendarItem
  /** Minutes from midnight of the day, within it. */
  start: number
  end: number
  /** Side-by-side position when blocks overlap. */
  column: number
  columns: number
}

const minutes = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Timed tasks and meetings of one day, with overlapping ones split into columns. */
export function timedBlocks(tasks: readonly Task[], day: DateKey, events: readonly CalendarEvent[] = []): TimedBlock[] {
  const dayStart = fromDateKey(day).getTime()
  const dayEnd = fromDateKey(addDaysToKey(day, 1)).getTime()
  const toMinutes = (ms: number) => Math.round((Math.min(Math.max(ms, dayStart), dayEnd) - dayStart) / 60_000)
  const placed = [
    ...tasks
      .filter((t) => isTimed(t) && t.dueDate === day)
      .map((task) => {
        const start = minutes(task.dueTime ?? '00:00')
        return { item: { kind: 'task', task } as CalendarItem, start, end: start + TIMED_BLOCK_MINUTES }
      }),
    ...events
      .filter((e) => isTimedEvent(e) && e.start.getTime() < dayEnd && e.end.getTime() > dayStart)
      .map((event) => ({ item: { kind: 'event', event } as CalendarItem, start: toMinutes(event.start.getTime()), end: toMinutes(event.end.getTime()) })),
  ].sort((a, b) => a.start - b.start || b.end - a.end)

  const blocks: TimedBlock[] = []
  let cluster: TimedBlock[] = []
  let clusterEnd = -1
  // A block is drawn at least half an hour tall, so that's what it takes up next to others.
  const drawnEnd = (b: { start: number; end: number }) => Math.max(b.end, b.start + TIMED_BLOCK_MINUTES)
  const close = () => {
    const columns = Math.max(...cluster.map((b) => b.column)) + 1
    for (const b of cluster) b.columns = columns
    cluster = []
  }
  for (const { item, start, end } of placed) {
    if (cluster.length && start >= clusterEnd) close()
    const taken = new Set(cluster.filter((b) => drawnEnd(b) > start).map((b) => b.column))
    let column = 0
    while (taken.has(column)) column++
    const block = { item, start, end, column, columns: 1 }
    cluster.push(block)
    blocks.push(block)
    clusterEnd = Math.max(clusterEnd, drawnEnd(block))
  }
  if (cluster.length) close()
  return blocks
}

/** Moves the task so it starts on `day`; a period keeps its length, the time stays. */
export function moveToDayPatch(task: Task, day: DateKey): Partial<Task> {
  if (!task.startDate || !task.dueDate) return { dueDate: day }
  const shift = differenceInCalendarDays(fromDateKey(day), fromDateKey(task.startDate))
  return { startDate: day, dueDate: addDaysToKey(task.dueDate, shift) }
}

/** Puts a single-day task on `day` at `time`; a period ends on that day instead and keeps its length. */
export function moveToTimePatch(task: Task, day: DateKey, time: string): Partial<Task> {
  if (!task.startDate || !task.dueDate) return { dueDate: day, dueTime: time }
  const length = differenceInCalendarDays(fromDateKey(task.dueDate), fromDateKey(task.startDate))
  return { startDate: addDaysToKey(day, -length), dueDate: day, dueTime: time }
}

/** `HH:mm` for minutes from midnight. */
export function timeOfDay(totalMinutes: number): string {
  const clamped = Math.min(Math.max(0, totalMinutes), 24 * 60 - 1)
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`
}

/** Dropped on `target` after being grabbed on `grabbed`: the whole task moves by that many days. */
export function dropOnDayPatch(task: Task, grabbed: DateKey | undefined, target: DateKey): Partial<Task> {
  const from = firstDay(task)
  if (!from) return { dueDate: target }
  const shift = differenceInCalendarDays(fromDateKey(target), fromDateKey(grabbed ?? from))
  return moveToDayPatch(task, addDaysToKey(from, shift))
}
