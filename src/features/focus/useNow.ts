import { useSyncExternalStore } from 'react'

const listeners = new Set<() => void>()
let interval: ReturnType<typeof setInterval> | undefined

/** One shared one-second clock for every live timer on screen. */
function subscribe(listener: () => void) {
  listeners.add(listener)
  interval ??= setInterval(() => listeners.forEach((l) => l()), 1000)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      clearInterval(interval)
      interval = undefined
    }
  }
}

const idle = () => () => {}
// Whole seconds: the snapshot stays equal between ticks, as React requires.
const seconds = () => Math.floor(Date.now() / 1000)

/** Current time, re-rendering every second while `live`. */
export function useNow(live: boolean): Date {
  useSyncExternalStore(live ? subscribe : idle, seconds)
  return new Date()
}
