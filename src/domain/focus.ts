import { addDaysToKey, fromDateKey, type DateKey } from './date'
import type { Task } from './types'

export type TimerMode = 'pomodoro' | 'stopwatch'

/** A stretch of work on a task. */
export interface TimeEntry {
  start: Date
  end: Date
}

/**
 * The focus timer of a task, stored on the task so it survives a reload and
 * shows on every device. Stored only when the user acts on it: the phases that
 * follow are worked out from the start time (`advanceTimer`), never written.
 * Otherwise a device with a stale copy would write its idea of the phase and,
 * being newer, beat a stop made meanwhile on another device.
 * `ready`: a pomodoro break is over and the next pomodoro waits to be started.
 */
export interface FocusTimer {
  mode: TimerMode
  phase: 'work' | 'break' | 'ready'
  /** Start of the current phase. */
  startedAt: Date
  /** Pomodoros finished in this series; every `longEvery`-th break is long. */
  round: number
  /** Lengths the pomodoro was started with, so every device works out the same phases. Absent: defaults. */
  lengths?: PomodoroLengths
}

/** In minutes; `longEvery` is the number of pomodoros before a long break. */
export interface PomodoroLengths {
  work: number
  shortBreak: number
  longBreak: number
  longEvery: number
}

export const DEFAULT_POMODORO: PomodoroLengths = { work: 25, shortBreak: 5, longBreak: 15, longEvery: 4 }

/** What the settings accept: [min, max] for each length. */
export const POMODORO_LIMITS: Record<keyof PomodoroLengths, readonly [number, number]> = {
  work: [1, 180],
  shortBreak: [1, 60],
  longBreak: [1, 90],
  longEvery: [2, 12],
}

const MINUTE = 60_000
/** Shorter stretches are accidental starts, not work. */
const MIN_ENTRY = MINUTE

export function newTimer(mode: TimerMode, now: Date, round = 0, lengths?: PomodoroLengths): FocusTimer {
  const timer: FocusTimer = { mode, phase: 'work', startedAt: now, round }
  if (mode === 'pomodoro' && lengths) timer.lengths = lengths
  return timer
}

/** Length of the current phase in ms; null when it has no end (stopwatch, waiting). */
export function phaseLength(timer: FocusTimer): number | null {
  if (timer.mode === 'stopwatch' || timer.phase === 'ready') return null
  const l = timer.lengths ?? DEFAULT_POMODORO
  if (timer.phase === 'work') return l.work * MINUTE
  return (timer.round % l.longEvery === 0 ? l.longBreak : l.shortBreak) * MINUTE
}

export function phaseEnd(timer: FocusTimer): Date | null {
  const length = phaseLength(timer)
  return length === null ? null : new Date(timer.startedAt.getTime() + length)
}

/** What the timer shows: time left in a pomodoro phase, time passed on a stopwatch. */
export function timerReading(timer: FocusTimer, now: Date): number {
  const end = phaseEnd(timer)
  if (end) return Math.max(0, end.getTime() - now.getTime())
  return Math.max(0, now.getTime() - timer.startedAt.getTime())
}

export interface Advance {
  timer: FocusTimer
  logged: TimeEntry[]
  /** Phases that ended, with when; the caller decides whether a signal is still timely. */
  ended: { phase: 'work' | 'break'; at: Date }[]
}

/**
 * Where a pomodoro is by `now`: every phase that has ended, the work they hold,
 * and the current phase. Gives the same answer after the app was closed for hours.
 */
export function advanceTimer(timer: FocusTimer, now: Date): Advance {
  const result: Advance = { timer, logged: [], ended: [] }
  for (;;) {
    const t = result.timer
    const end = phaseEnd(t)
    if (!end || end > now) return result
    if (t.phase === 'work') {
      result.logged.push({ start: t.startedAt, end })
      result.ended.push({ phase: 'work', at: end })
      result.timer = { ...t, phase: 'break', startedAt: end, round: t.round + 1 }
    } else {
      result.ended.push({ phase: 'break', at: end })
      result.timer = { ...t, phase: 'ready', startedAt: end }
    }
  }
}

/** The phase the timer is in by `now`. */
export function currentTimer(timer: FocusTimer, now: Date): FocusTimer {
  return advanceTimer(timer, now).timer
}

/** What stopping the timer at `now` adds to the log: finished pomodoros and the work in progress. */
export function stopEntries(timer: FocusTimer, now: Date): TimeEntry[] {
  const { timer: current, logged } = advanceTimer(timer, now)
  const inProgress = current.phase === 'work' && now.getTime() - current.startedAt.getTime() >= MIN_ENTRY
  return inProgress ? [...logged, { start: current.startedAt, end: now }] : logged
}

/** Work of a task including what its timer holds, as entries. */
export function workEntries(task: Task, now: Date): TimeEntry[] {
  const entries = task.timeLog ?? []
  if (!task.timer) return entries
  const { timer, logged } = advanceTimer(task.timer, now)
  const running = timer.phase === 'work' ? [{ start: timer.startedAt, end: now }] : []
  return [...entries, ...logged, ...running]
}

/** Total ms of the entries, or only of their part within `day`. */
export function totalTime(entries: readonly TimeEntry[], day?: DateKey): number {
  const from = day ? fromDateKey(day).getTime() : -Infinity
  const to = day ? fromDateKey(addDaysToKey(day, 1)).getTime() : Infinity
  return entries.reduce((sum, e) => {
    const ms = Math.min(e.end.getTime(), to) - Math.max(e.start.getTime(), from)
    return sum + Math.max(0, ms)
  }, 0)
}

/** Tasks worked on during `day` with their time, most time first. */
export function timeByTask(tasks: readonly Task[], day: DateKey, now: Date): { task: Task; ms: number }[] {
  return tasks
    .map((task) => ({ task, ms: totalTime(workEntries(task, now), day) }))
    .filter((r) => r.ms > 0)
    .sort((a, b) => b.ms - a.ms)
}

const MODES: readonly TimerMode[] = ['pomodoro', 'stopwatch']
const PHASES: readonly FocusTimer['phase'][] = ['work', 'break', 'ready']

const toDate = (v: unknown) => {
  const d = v instanceof Date ? v : typeof v === 'string' ? new Date(v) : null
  return d && !Number.isNaN(d.getTime()) ? d : null
}

/** A time log from outside (the server): drops whatever isn't a valid entry. */
export function readTimeLog(value: unknown): TimeEntry[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.flatMap((e: unknown) => {
    if (typeof e !== 'object' || e === null) return []
    const { start, end } = e as Record<string, unknown>
    const s = toDate(start)
    const f = toDate(end)
    return s && f && s <= f ? [{ start: s, end: f }] : []
  })
}

/** A timer from outside (the server), or undefined when it isn't a valid one. */
export function readTimer(value: unknown): FocusTimer | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  const mode = MODES.find((m) => m === v.mode)
  const phase = PHASES.find((p) => p === v.phase)
  const startedAt = toDate(v.startedAt)
  const round = v.round
  if (!mode || !phase || !startedAt || typeof round !== 'number' || !Number.isInteger(round) || round < 0) return undefined
  const lengths = readPomodoroLengths(v.lengths)
  return lengths ? { mode, phase, startedAt, round, lengths } : { mode, phase, startedAt, round }
}

/** Lengths from outside (the server, saved settings), or undefined when any is out of its limits. */
export function readPomodoroLengths(value: unknown): PomodoroLengths | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  const keys = Object.keys(POMODORO_LIMITS) as (keyof PomodoroLengths)[]
  const valid = keys.every((k) => {
    const n = v[k]
    const [min, max] = POMODORO_LIMITS[k]
    return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max
  })
  return valid ? { work: v.work, shortBreak: v.shortBreak, longBreak: v.longBreak, longEvery: v.longEvery } as PomodoroLengths : undefined
}
