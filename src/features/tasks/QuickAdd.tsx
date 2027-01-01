import { useState } from 'react'
import { extractTags, type NewTaskInput } from '@/domain/tasks'
import { useAddTask } from './useAddTask'

interface QuickAddProps {
  /** Defaults from the current view: list, date. */
  defaults: Omit<NewTaskInput, 'title'>
}

/** Title with `#тег` words; the rest of the parsing (`завтра`, `!!`) comes in stage 3. */
export function QuickAdd({ defaults }: QuickAddProps) {
  const addTask = useAddTask()
  const [title, setTitle] = useState('')
  const parsed = extractTags(title)

  const submit = async () => {
    if (!parsed.title) return
    setTitle('')
    await addTask(title, defaults)
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="grid h-[38px] grid-cols-[14px_minmax(0,1fr)_auto] max-md:h-11 items-center gap-x-3 border-b border-rule pl-4 has-[input:focus-visible]:bg-select"
    >
      <span aria-hidden className="relative size-3.5">
        <span className="absolute top-px left-1.5 h-3 w-px bg-ink-3" />
        <span className="absolute top-1.5 left-px h-px w-3 bg-ink-3" />
      </span>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
        placeholder="Новая задача, #тег"
        aria-label="Новая задача"
        enterKeyHint="done"
        className="min-w-0 bg-transparent outline-none placeholder:text-ink-3 focus-visible:outline-none"
      />
      {parsed.title || parsed.tags.length ? (
        <span className="mr-1 flex items-center gap-2">
          {parsed.tags.map((name) => (
            <span key={name} className="mono text-mono-s text-ink-2">
              #{name}
            </span>
          ))}
          {parsed.title ? (
            // On a phone the keyboard's own return key does this; a hint chip there reads like a button.
            <kbd className="mono rounded-sm touch-only:hidden border border-rule px-1 text-mono-s text-ink-2">Enter</kbd>
          ) : null}
        </span>
      ) : null}
    </form>
  )
}
