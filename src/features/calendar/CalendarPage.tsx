import { addMonths, format } from 'date-fns'
import { ru } from 'date-fns/locale'
import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { weekDays, weekStartOf } from '@/domain/calendar'
import { addDaysToKey, fromDateKey, isDateKey, toDateKey, todayKey, type DateKey } from '@/domain/date'
import { formatDayRange } from '@/lib/formatDate'
import { useCalendarsStore } from '@/stores/calendarsStore'
import { PageHeader } from '@/ui/PageHeader'
import { MonthGrid } from './MonthGrid'
import { PhoneMonth } from './PhoneMonth'
import { WeekGrid } from './WeekGrid'

type CalendarView = 'month' | 'week'

/**
 * The view and the day it's on live in the URL, so reload and «назад» keep them.
 * On a phone the grid is always the month with the picked day's tasks under it.
 */
export function CalendarPage() {
  const [params, setParams] = useSearchParams()
  const today = todayKey()
  const refresh = useCalendarsStore((s) => s.refresh)

  useEffect(() => {
    void refresh({ ifStale: true })
  }, [refresh])
  const view: CalendarView = params.get('view') === 'week' ? 'week' : 'month'
  const day = params.get('d')
  const anchor: DateKey = day && isDateKey(day) ? day : today

  const go = (next: { view?: CalendarView; day?: DateKey }) =>
    setParams((p) => {
      const v = next.view ?? view
      const d = next.day ?? anchor
      if (v === 'week') p.set('view', 'week')
      else p.delete('view')
      if (d === today) p.delete('d')
      else p.set('d', d)
      return p
    })

  const step = (direction: 1 | -1) =>
    go({ day: view === 'week' ? addDaysToKey(anchor, 7 * direction) : toDateKey(addMonths(fromDateKey(anchor), direction)) })
  // On a phone the arrows always turn months: there is no week view there.
  const stepMonth = (direction: 1 | -1) => go({ day: toDateKey(addMonths(fromDateKey(anchor), direction)) })

  const title = capitalize(format(fromDateKey(anchor), 'LLLL', { locale: ru }))
  const meta = [format(fromDateKey(anchor), 'yyyy'), ...(view === 'week' ? [weekRange(anchor)] : [])]

  const control = 'mono hover-tint rounded-sm px-1 text-mono'
  const arrows = (onStep: (d: 1 | -1) => void, className = '') => (
    <span className={`flex items-baseline gap-1 ${className}`}>
      <button type="button" aria-label="Назад" onClick={() => onStep(-1)} className={`${control} text-ink-2`}>
        ‹
      </button>
      <button type="button" onClick={() => go({ day: today })} className={`${control} text-ink-2`}>
        сегодня
      </button>
      <button type="button" aria-label="Вперёд" onClick={() => onStep(1)} className={`${control} text-ink-2`}>
        ›
      </button>
    </span>
  )

  return (
    <>
      <PageHeader
        title={title}
        meta={meta}
        aside={
          <div className="flex items-baseline gap-6">
            <span role="group" aria-label="Вид" className="flex items-baseline gap-1 max-md:hidden">
              {(['month', 'week'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => go({ view: v })}
                  className={`${control} ${view === v ? 'font-medium text-ink' : 'text-ink-2'}`}
                >
                  {v === 'month' ? 'месяц' : 'неделя'}
                </button>
              ))}
            </span>
            {arrows(step, 'max-md:hidden')}
            {arrows(stepMonth, 'md:hidden')}
          </div>
        }
      />
      <div className="max-md:hidden">
        {view === 'week' ? (
          <WeekGrid anchor={anchor} today={today} />
        ) : (
          <MonthGrid anchor={anchor} today={today} onOpenWeek={(d) => go({ view: 'week', day: d })} />
        )}
      </div>
      <div className="md:hidden">
        <PhoneMonth anchor={anchor} today={today} onPick={(d) => go({ day: d })} />
      </div>
    </>
  )
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function weekRange(anchor: DateKey): string {
  const days = weekDays(weekStartOf(anchor))
  return formatDayRange(days[0] ?? anchor, days[6] ?? anchor)
}
