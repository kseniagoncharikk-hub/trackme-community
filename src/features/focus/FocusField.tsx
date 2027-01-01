import { currentTimer } from '@/domain/focus'
import type { Task } from '@/domain/types'
import { useTasksStore } from '@/stores/tasksStore'
import { TimerFace } from './TimerFace'
import { useNow } from './useNow'

/** Timer controls of the task panel. Hidden for a done task: its work is over. */
export function FocusControls({ task }: { task: Task }) {
  const { startTimer, nextPomodoro, stopTimer } = useTasksStore.getState()
  // Live even when waiting: a break turns into «ready» on its own.
  const now = useNow(!!task.timer)

  if (!task.timer) {
    return (
      <div className="flex gap-1">
        <Action onClick={() => void startTimer(task.id, 'pomodoro')}>помодоро</Action>
        <Action onClick={() => void startTimer(task.id, 'stopwatch')}>секундомер</Action>
      </div>
    )
  }
  const timer = currentTimer(task.timer, now)
  return (
    <div className="flex items-center gap-3" aria-live="off">
      <TimerFace timer={task.timer} now={now} />
      <div className="ml-auto flex gap-1">
        {timer.phase === 'break' ? <Action onClick={() => void nextPomodoro(task.id)}>пропустить</Action> : null}
        {timer.phase === 'ready' ? <Action onClick={() => void nextPomodoro(task.id)}>ещё помодоро</Action> : null}
        <Action onClick={() => void stopTimer(task.id)}>стоп</Action>
      </div>
    </div>
  )
}

function Action({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} className="hover-tint h-6 rounded-sm px-1.5 text-ui whitespace-nowrap text-ink-2">
      {children}
    </button>
  )
}
