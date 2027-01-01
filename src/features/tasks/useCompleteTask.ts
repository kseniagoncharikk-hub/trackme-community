import { useEffect, useRef, useState } from 'react'
import type { Task } from '@/domain/types'
import { sound } from '@/lib/sound'
import { useTasksStore } from '@/stores/tasksStore'

/** Matches the check fill animation, so the task moves only after it lands. */
const COMPLETE_DELAY_MS = 150

/**
 * Completing plays the sound and fills the checkbox on the same frame, then
 * commits. Un-completing is immediate and silent.
 */
export function useCompleteTask(task: Task) {
  const toggleDone = useTasksStore((s) => s.toggleDone)
  const [completing, setCompleting] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const done = task.status === 'done'

  const toggle = () => {
    if (done) {
      void toggleDone(task.id)
      return
    }
    if (completing) return
    sound.play('complete')
    setCompleting(true)
    // Not cleared on unmount: closing the panel right after the click must not
    // drop a completion the user already heard. `completing` stays on until the
    // store reports done, so the checkbox doesn't blink empty in between.
    window.setTimeout(() => {
      toggleDone(task.id)
        .catch((error: unknown) => console.error('Failed to complete task', error))
        .finally(() => {
          if (mounted.current) setCompleting(false)
        })
    }, COMPLETE_DELAY_MS)
  }

  return { checked: done || completing, completing, toggle }
}
