import { viewKey, type ViewScope } from '@/domain/smartLists'
import type { ListView } from '@/domain/types'
import { useSettingsStore } from '@/stores/settingsStore'

const VIEWS: readonly { value: ListView; label: string }[] = [
  { value: 'list', label: 'список' },
  { value: 'kanban', label: 'доска' },
]

/** «список / доска» at the right of a list's meta line. Remembered on this device, like the grouping. */
export function ViewSwitch({ scope, view }: { scope: ViewScope; view: ListView }) {
  const setView = useSettingsStore((s) => s.setView)
  return (
    <span role="radiogroup" aria-label="Вид списка" className="inline-flex gap-1">
      {VIEWS.map(({ value, label }) => {
        const on = value === view
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => !on && void setView(viewKey(scope), value)}
            className={`mono h-6 rounded-sm px-2 text-mono max-md:h-8 ${on ? 'bg-ink text-paper' : 'hover-tint text-ink-2'}`}
          >
            {label}
          </button>
        )
      })}
    </span>
  )
}
