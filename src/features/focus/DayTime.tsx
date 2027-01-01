import { formatSpent } from '@/domain/duration'
import { useDayTime } from './useDayTime'

export const DAY_TIME_ID = 'day-time'

/** In the «Сегодня» header: the day's total; opens the breakdown at the bottom. */
export function DayTimeSummary({ onOpen }: { onOpen: () => void }) {
  const { total } = useDayTime()
  if (total === 0) return null
  return (
    <button type="button" onClick={onOpen} className="hover-tint -mx-1 rounded-sm px-1 text-ink underline decoration-1 underline-offset-2">
      {formatSpent(total)} за день
    </button>
  )
}

/** Bottom of «Сегодня»: time worked today, opens into a per-task breakdown. */
export function DayTime({ open, onToggle, onSelect }: { open: boolean; onToggle: () => void; onSelect: (taskId: string) => void }) {
  const { rows, total } = useDayTime()
  if (rows.length === 0) return null

  return (
    <section id={DAY_TIME_ID} className="mt-8 scroll-mt-16">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="hover-tint mb-1 flex w-full items-baseline justify-between rounded-sm pl-4 text-left text-ui font-semibold"
        >
          <span className="flex items-center gap-2">
            <span aria-hidden className={`mono text-mono-s text-ink-2 transition-transform ${open ? 'rotate-90' : ''}`}>
              ›
            </span>
            За сегодня
          </span>
          <span className="mono pr-1 text-mono font-normal">{formatSpent(total)}</span>
        </button>
      </h2>
      {open ? (
        <ul className="border-t border-rule">
          {rows.map(({ task, ms }) => (
            <li key={task.id} className="border-b border-rule">
              <button
                type="button"
                onClick={() => onSelect(task.id)}
                className="hover-tint grid h-[38px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 pr-1 pl-4 text-left max-md:h-11"
              >
                <span className={`truncate ${task.status === 'done' ? 'text-ink-3' : ''}`}>{task.title || 'Без названия'}</span>
                <span className="mono text-mono text-ink-2">{formatSpent(ms)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
