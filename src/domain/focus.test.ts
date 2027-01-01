import { describe, expect, it } from 'vitest'
import { advanceTimer, readPomodoroLengths, newTimer, stopEntries, timeByTask, timerReading, totalTime, workEntries } from './focus'
import { makeTask } from './testing'

const at = (h: number, m = 0, d = 7) => new Date(2026, 9, d, h, m)
const MIN = 60_000

describe('focus timer', () => {
  it('counts a pomodoro down and a stopwatch up', () => {
    expect(timerReading(newTimer('pomodoro', at(10)), at(10, 5))).toBe(20 * MIN)
    expect(timerReading(newTimer('stopwatch', at(10)), at(10, 5))).toBe(5 * MIN)
  })

  it('logs the work and starts the break when a pomodoro ends', () => {
    const { timer, logged, ended } = advanceTimer(newTimer('pomodoro', at(10)), at(10, 26))
    expect(logged).toEqual([{ start: at(10), end: at(10, 25) }])
    expect(ended).toEqual([{ phase: 'work', at: at(10, 25) }])
    expect(timer).toMatchObject({ phase: 'break', startedAt: at(10, 25), round: 1 })
    expect(timerReading(timer, at(10, 26))).toBe(4 * MIN)
  })

  it('waits after the break and gives every fourth break the long length', () => {
    const fourth = newTimer('pomodoro', at(10), 3)
    const { timer, ended } = advanceTimer(fourth, at(12))
    expect(ended.map((e) => e.phase)).toEqual(['work', 'break'])
    expect(timer).toMatchObject({ phase: 'ready', startedAt: at(10, 40), round: 4 })
  })

  it('runs on the lengths it was started with', () => {
    const lengths = { work: 50, shortBreak: 10, longBreak: 30, longEvery: 2 }
    const { timer, logged } = advanceTimer(newTimer('pomodoro', at(10), 1, lengths), at(11))
    expect(logged).toEqual([{ start: at(10), end: at(10, 50) }])
    expect(timer).toMatchObject({ phase: 'break', round: 2 })
    // Second pomodoro of two: the long break.
    expect(timerReading(timer, at(11))).toBe(20 * MIN)
  })

  it('reads lengths only when all are within limits', () => {
    expect(readPomodoroLengths({ work: 50, shortBreak: 10, longBreak: 30, longEvery: 2 })).toEqual({ work: 50, shortBreak: 10, longBreak: 30, longEvery: 2 })
    expect(readPomodoroLengths({ work: 0, shortBreak: 10, longBreak: 30, longEvery: 2 })).toBeUndefined()
    expect(readPomodoroLengths({ work: 25 })).toBeUndefined()
  })

  it('leaves a running stopwatch alone', () => {
    const timer = newTimer('stopwatch', at(10))
    expect(advanceTimer(timer, at(18))).toEqual({ timer, logged: [], ended: [] })
  })

  it('logs work in progress on stop, but not an accidental start', () => {
    expect(stopEntries(newTimer('stopwatch', at(10)), at(10, 40))).toEqual([{ start: at(10), end: at(10, 40) }])
    expect(stopEntries(newTimer('pomodoro', at(10)), new Date(at(10).getTime() + 30_000))).toEqual([])
    expect(stopEntries({ ...newTimer('pomodoro', at(10)), phase: 'break' }, at(10, 3))).toEqual([])
  })

  it('never logs a pomodoro longer than its length', () => {
    expect(stopEntries(newTimer('pomodoro', at(10)), at(11))).toEqual([{ start: at(10), end: at(10, 25) }])
  })
})

describe('time totals', () => {
  it('splits an entry across midnight between the two days', () => {
    const entries = [{ start: at(23, 30, 6), end: at(0, 45, 7) }]
    expect(totalTime(entries, '2026-10-06')).toBe(30 * MIN)
    expect(totalTime(entries, '2026-10-07')).toBe(45 * MIN)
    expect(totalTime(entries)).toBe(75 * MIN)
  })

  it('counts the running stretch of a task', () => {
    const task = makeTask({ timeLog: [{ start: at(9), end: at(9, 30) }], timer: newTimer('stopwatch', at(11)) })
    expect(totalTime(workEntries(task, at(11, 10)))).toBe(40 * MIN)
    expect(totalTime(workEntries({ ...task, timer: { ...newTimer('pomodoro', at(11)), phase: 'break' } }, at(11, 10)))).toBe(30 * MIN)
  })

  it('lists the day by task, most time first, skipping idle tasks', () => {
    const small = makeTask({ timeLog: [{ start: at(9), end: at(9, 10) }] })
    const big = makeTask({ timeLog: [{ start: at(10), end: at(11) }] })
    const yesterday = makeTask({ timeLog: [{ start: at(10, 0, 6), end: at(11, 0, 6) }] })
    expect(timeByTask([small, big, yesterday, makeTask()], '2026-10-07', at(12)).map((r) => [r.task.id, r.ms])).toEqual([
      [big.id, 60 * MIN],
      [small.id, 10 * MIN],
    ])
  })
})
