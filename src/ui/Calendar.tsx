import { addMonths, format, startOfMonth, startOfWeek } from 'date-fns'
import { ru } from 'date-fns/locale'
import { useState } from 'react'
import { addDaysToKey, fromDateKey, toDateKey, type DateKey } from '@/domain/date'

const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'] as const

interface CalendarProps {
  value: DateKey | undefined
  today: DateKey
  onChange: (key: DateKey) => void
  /** Days of a period, shaded. */
  range?: { from: DateKey; to: DateKey }
  /** Last day that can be picked. */
  max?: DateKey
}

/** Month grid, always six weeks so the popover doesn't jump between months. */
export function Calendar({ value, today, onChange, range, max }: CalendarProps) {
  const [month, setMonth] = useState(() => startOfMonth(fromDateKey(value ?? today)))
  const first = toDateKey(startOfWeek(month, { weekStartsOn: 1 }))
  const days = Array.from({ length: 42 }, (_, i) => addDaysToKey(first, i))
  const monthIndex = month.getMonth()
  const title = format(month, 'LLLL yyyy', { locale: ru })

  return (
    <div className="w-[238px]">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label="Предыдущий месяц"
          onClick={() => setMonth((m) => addMonths(m, -1))}
          className="hover-tint mono grid size-7 place-items-center rounded-sm text-mono"
        >
          ‹
        </button>
        <span className="font-medium">{title.charAt(0).toUpperCase() + title.slice(1)}</span>
        <button
          type="button"
          aria-label="Следующий месяц"
          onClick={() => setMonth((m) => addMonths(m, 1))}
          className="hover-tint mono grid size-7 place-items-center rounded-sm text-mono"
        >
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 gap-px" role="grid">
        {WEEKDAYS.map((d) => (
          <span key={d} className="mono grid h-6 place-items-center text-mono-s text-ink-3">
            {d}
          </span>
        ))}
        {days.map((key) => {
          const date = fromDateKey(key)
          const selected = key === value
          const isToday = key === today
          const outside = date.getMonth() !== monthIndex
          const inRange = !!range && key >= range.from && key <= range.to
          const disabled = !!max && key > max
          return (
            <button
              key={key}
              type="button"
              disabled={disabled}
              onClick={() => onChange(key)}
              aria-pressed={selected}
              aria-label={format(date, 'd MMMM yyyy', { locale: ru })}
              className={`mono grid h-8 place-items-center rounded-sm text-mono ${
                selected
                  ? 'bg-ink text-paper'
                  : `hover-tint ${inRange ? 'bg-select' : ''} ${isToday ? 'font-medium text-accent-ink' : outside ? 'text-ink-3' : 'text-ink'}`
              } disabled:cursor-not-allowed disabled:text-ink-3`}
            >
              {date.getDate()}
            </button>
          )
        })}
      </div>
    </div>
  )
}
