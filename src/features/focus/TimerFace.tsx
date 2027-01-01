import { formatTimer } from '@/domain/duration'
import { currentTimer, timerReading, type FocusTimer } from '@/domain/focus'
import { useNow } from './useNow'

/**
 * Work: blinking accent dot and time in accent ink. A break is quiet ink-2:
 * DESIGN.md keeps the accent for focus that is actually running.
 */
export function TimerFace({ timer: stored, now }: { timer: FocusTimer; now: Date }) {
  const timer = currentTimer(stored, now)
  if (timer.phase === 'ready') return <span className="mono text-mono text-ink-2">перерыв окончен</span>
  const time = formatTimer(timerReading(timer, now))
  if (timer.phase === 'break') return <span className="mono text-mono whitespace-nowrap text-ink-2">перерыв {time}</span>
  return (
    <span className="mono flex items-center gap-2 text-mono whitespace-nowrap text-accent-ink">
      <span aria-hidden className="size-1.5 shrink-0 bg-accent animate-[blink_2s_ease-in-out_infinite]" />
      {time}
    </span>
  )
}

/** A ticking face for rows and headers; nothing while a pomodoro waits to be continued. */
export function LiveTimer({ timer }: { timer: FocusTimer }) {
  const now = useNow(true)
  return currentTimer(timer, now).phase === 'ready' ? null : <TimerFace timer={timer} now={now} />
}
