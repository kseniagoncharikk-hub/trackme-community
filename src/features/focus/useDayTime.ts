import { todayKey } from '@/domain/date'
import { timeByTask } from '@/domain/focus'
import { useTasksStore } from '@/stores/tasksStore'
import { useNow } from './useNow'

/** Time worked today over all tasks, by task. */
export function useDayTime() {
  const tasks = useTasksStore((s) => s.tasks)
  const now = useNow(tasks.some((t) => t.timer))
  // Under a minute rounds to «0м»: a timer just started isn't a result yet.
  const rows = timeByTask(tasks, todayKey(now), now).filter((r) => r.ms >= 60_000)
  return { rows, total: rows.reduce((sum, r) => sum + r.ms, 0) }
}
