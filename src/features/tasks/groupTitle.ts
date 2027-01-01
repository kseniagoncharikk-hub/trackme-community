import { addDaysToKey, type DateKey } from '@/domain/date'
import type { GroupKey } from '@/domain/grouping'
import { formatWeekdayDate } from '@/lib/formatDate'

const PRIORITY_TITLES = ['Без приоритета', 'Низкий приоритет', 'Средний приоритет', 'Высокий приоритет'] as const

export function groupTitle(key: GroupKey, today: DateKey, tagName: (id: string) => string | undefined): string {
  switch (key.kind) {
    case 'overdue':
      return 'Просрочено'
    case 'day':
      if (key.date === today) return 'Сегодня'
      if (key.date === addDaysToKey(today, 1)) return 'Завтра'
      return formatWeekdayDate(key.date)
    case 'later':
      return 'Позже'
    case 'nodate':
      return 'Без даты'
    case 'priority':
      return PRIORITY_TITLES[key.priority]
    case 'tag':
      return `#${tagName(key.tagId) ?? ''}`
    case 'notag':
      return 'Без тега'
    case 'all':
      return ''
  }
}
