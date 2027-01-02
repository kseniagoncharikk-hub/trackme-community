import { columnOf, columnsOf } from '@/domain/board'
import { viewKey } from '@/domain/smartLists'
import type { List, Task } from '@/domain/types'
import { useSettingsStore } from '@/stores/settingsStore'
import { useMoveCard } from './useMoveCard'

/** «Колонка» in the task panel: moves the card without dragging. Only for a list shown as a board. */
export function ColumnField({ task, list }: { task: Task; list: List }) {
  const view = useSettingsStore((s) => s.settings.views[viewKey({ kind: 'list', listId: list.id })])
  const move = useMoveCard()
  if (view !== 'kanban' || list.isInbox) return null

  const columns = columnsOf(list)
  const current = columnOf(task, columns)
  return (
    <div className="grid min-h-[38px] grid-cols-[104px_minmax(0,1fr)] items-baseline border-b border-rule">
      <dt className="text-ui text-ink-2">Колонка</dt>
      <dd className="min-w-0 py-1.5">
        <div role="radiogroup" aria-label="Колонка" className="flex flex-wrap gap-1">
          {columns.map((c) => {
            const on = c.id === current
            return (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => !on && move(task, c.id)}
                className={`min-h-6 max-w-full truncate rounded-sm px-1.5 text-ui ${on ? 'bg-ink text-paper' : 'hover-tint text-ink-2'}`}
              >
                {c.name}
              </button>
            )
          })}
        </div>
      </dd>
    </div>
  )
}
