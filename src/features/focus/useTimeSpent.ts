import { todayKey } from '@/domain/date'
import { formatSpent } from '@/domain/duration'
import { currentTimer, totalTime, workEntries } from '@/domain/focus'
import type { Task } from '@/domain/types'
import { useNow } from './useNow'

interface TimeSpent {
  total: string
  /** Only when it differs from the total. */
  today: string | null
  /** The timer is in a work phase right now. */
  running: boolean
}

/** Time spent on the task in total and today; null when there's none yet. */
export function useTimeSpent(task: Task): TimeSpent | null {
  const now = useNow(!!task.timer)
  const entries = workEntries(task, now)
  const total = totalTime(entries)
  if (total < 60_000) return null
  const today = totalTime(entries, todayKey(now))
  return {
    total: formatSpent(total),
    today: today > 0 && today < total ? formatSpent(today) : null,
    running: !!task.timer && currentTimer(task.timer, now).phase === 'work',
  }
}
