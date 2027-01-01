import { useSearchParams } from 'react-router'
import { currentTimer } from '@/domain/focus'
import { useTasksStore } from '@/stores/tasksStore'
import { TimerFace } from './TimerFace'
import { useNow } from './useNow'

/** The running timer wherever you are; opens its task. */
export function ActiveTimer({ className = '' }: { className?: string }) {
  const task = useTasksStore((s) => s.tasks.find((t) => t.timer))
  const [, setParams] = useSearchParams()
  const now = useNow(!!task)
  if (!task?.timer || currentTimer(task.timer, now).phase === 'ready') return null
  return (
    <button
      type="button"
      title={task.title}
      aria-label={`Таймер: ${task.title}. Открыть задачу`}
      onClick={() =>
        setParams((p) => {
          p.set('task', task.id)
          return p
        })
      }
      className={`hover-tint flex items-center rounded-sm px-1 ${className}`}
    >
      <TimerFace timer={task.timer} now={now} />
    </button>
  )
}
