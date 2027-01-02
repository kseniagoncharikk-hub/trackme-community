import type { ReactNode } from 'react'

interface DoneToolbarProps {
  /** Done cards on the board and off it. */
  done: number
  cleared: number
  /** The column shows the cleared cards now. */
  viewing: boolean
  editable: boolean
  onView: (on: boolean) => void
  onClear: () => void
  onRestoreAll: () => void
}

/** Clears the done column and brings cleared cards back; there is no confirmation because nothing is lost. */
export function DoneToolbar({ done, cleared, viewing, editable, onView, onClear, onRestoreAll }: DoneToolbarProps) {
  if (!cleared && !(done && editable)) return null
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 pb-1.5">
      {viewing ? (
        <>
          <Action onClick={() => onView(false)}>← Назад</Action>
          {editable ? <Action onClick={onRestoreAll}>Вернуть все</Action> : null}
        </>
      ) : (
        <>
          {done && editable ? (
            <Action title="Убрать готовые задачи с доски. Они не удалятся" onClick={onClear}>
              Очистить
            </Action>
          ) : null}
          {cleared ? (
            <Action onClick={() => onView(true)}>
              Очищенные <span className="mono text-mono">{cleared}</span>
            </Action>
          ) : null}
        </>
      )}
    </div>
  )
}

function Action({ children, title, onClick }: { children: ReactNode; title?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="hover-tint h-7 rounded-sm px-2 text-ui whitespace-nowrap text-ink-2 max-md:h-11"
    >
      {children}
    </button>
  )
}
