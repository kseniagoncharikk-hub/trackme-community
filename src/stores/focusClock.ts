import { advanceTimer } from '@/domain/focus'
import { sound } from '@/lib/sound'
import { useTasksStore } from './tasksStore'

/** A signal for a phase that ended longer ago than this would only confuse. */
const STALE_MS = 60_000

let started = false

/**
 * Rings when a pomodoro phase ends. Only listens: phases are worked out from
 * the timer's start, nothing is written. A hidden tab may be woken less often,
 * so the signal can come late or not at all.
 */
export function startFocusClock() {
  // The app shell may load twice in development; one clock is enough.
  if (started) return
  started = true
  let last = new Date()
  const tick = () => {
    const now = new Date()
    const ended = useTasksStore
      .getState()
      .tasks.flatMap((t) => (t.timer ? advanceTimer(t.timer, now).ended : []))
      .filter((e) => e.at > last && now.getTime() - e.at.getTime() < STALE_MS)
    last = now
    const latest = ended.sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1)
    if (latest) sound.play(latest.phase === 'work' ? 'focusEnd' : 'breakEnd')
  }
  setInterval(tick, 1000)
  document.addEventListener('visibilitychange', tick)
}
