export type FeedbackCategory = 'bug' | 'idea' | 'impression'
export type FeedbackStatus = 'new' | 'review' | 'planned' | 'in_progress' | 'fixed' | 'declined'
export type FeedbackPriority = 0 | 1 | 2 | 3
export type DeviceType = 'phone' | 'tablet' | 'desktop'

export interface Option<T> {
  value: T
  label: string
}

/** As the person sending chooses. */
export const CATEGORIES: readonly Option<FeedbackCategory>[] = [
  { value: 'bug', label: 'Нашёл баг' },
  { value: 'idea', label: 'Есть идея' },
  { value: 'impression', label: 'Хочу поделиться впечатлениями' },
]

/** As the product owner reads. */
export const CATEGORY_LABEL: Record<FeedbackCategory, string> = { bug: 'Баг', idea: 'Идея', impression: 'Впечатление' }

export const STATUSES: readonly Option<FeedbackStatus>[] = [
  { value: 'new', label: 'Новое' },
  { value: 'review', label: 'На рассмотрении' },
  { value: 'planned', label: 'Запланировано' },
  { value: 'in_progress', label: 'В работе' },
  { value: 'fixed', label: 'Исправлено' },
  { value: 'declined', label: 'Отклонено' },
]

export const PRIORITIES: readonly Option<FeedbackPriority>[] = [
  { value: 3, label: 'Высокий' },
  { value: 2, label: 'Средний' },
  { value: 1, label: 'Низкий' },
  { value: 0, label: 'Не задан' },
]

export const DEVICE_LABEL: Record<DeviceType, string> = { phone: 'телефон', tablet: 'планшет', desktop: 'компьютер' }

export const labelOf = <T>(options: readonly Option<T>[], value: T): string => options.find((o) => o.value === value)?.label ?? ''

/** The server's limit, see supabase/015_feedback.sql. */
export const FEEDBACK_TEXT_MAX = 4000

export interface FeedbackDraft {
  /** Stays the same when sending is retried. */
  id: string
  category: FeedbackCategory
  text: string
  appVersion: string
  device: DeviceType
  browser: string
  /** JPEG in base64. */
  screenshot?: string
}

/** What the product owner changes. */
export interface FeedbackTriage {
  status: FeedbackStatus
  priority: FeedbackPriority
  /** Internal; the author never sees it. */
  note: string
  /** Number of the original when this one repeats it. */
  duplicateOf: number | null
}

export interface Feedback extends FeedbackTriage {
  id: string
  number: number
  category: FeedbackCategory
  text: string
  appVersion: string
  device: DeviceType
  browser: string
  createdAt: Date
  authorId: string
  authorName: string
  authorEmail: string
  hasScreenshot: boolean
  /** How many others repeat this one. */
  duplicates: number
}

export interface FeedbackFilter {
  category: FeedbackCategory | 'any'
  status: FeedbackStatus | 'any'
}

// The first match wins: most browsers also call themselves Chrome or Safari.
const BROWSERS: readonly [RegExp, string][] = [
  [/YaBrowser\/(\d+)/, 'Яндекс Браузер'],
  [/(?:Edg|EdgA|EdgiOS)\/(\d+)/, 'Edge'],
  [/(?:OPR|OPiOS|OPT)\/(\d+)/, 'Opera'],
  [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
  [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/Version\/(\d+)\S* .*Safari/, 'Safari'],
]

const SYSTEMS: readonly [RegExp, string][] = [
  [/iPhone|iPod/, 'iOS'],
  [/iPad/, 'iPadOS'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
]

/** Only the kind of device and «Safari 18, iOS»: enough to repeat a bug, not enough to recognise a person. */
export function describeDevice(userAgent: string, touchPoints = 0): { device: DeviceType; browser: string } {
  // An iPad calls itself a Mac, but no Mac has a touch screen.
  const ua = /Macintosh/.test(userAgent) && touchPoints > 1 ? userAgent.replace('Macintosh', 'iPad') : userAgent
  const device = /iPad/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'tablet' : /iPhone|iPod|Android/.test(ua) ? 'phone' : 'desktop'
  const found = BROWSERS.map(([pattern, name]) => ({ name, version: pattern.exec(ua)?.[1] })).find((b) => b.version)
  const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1]
  const browser = [found ? `${found.name} ${found.version}` : 'другой браузер', system].filter(Boolean).join(', ')
  return { device, browser }
}

/** For a spreadsheet. Without names and addresses: the backlog doesn't need them, and files travel. */
export function feedbackCsv(items: readonly Feedback[]): string {
  const cell = (value: string | number) => {
    const text = String(value)
    // A spreadsheet would run text that starts like a formula; people outside write this text.
    const safe = typeof value === 'string' && /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text
    return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  const header = ['№', 'Дата', 'Категория', 'Текст', 'Статус', 'Приоритет', 'Комментарий', 'Повтор №', 'Повторов', 'Версия', 'Устройство', 'Браузер', 'Скриншот', 'ID автора', 'ID']
  const rows = items.map((f) => [
    f.number,
    f.createdAt.toISOString(),
    CATEGORY_LABEL[f.category],
    f.text,
    labelOf(STATUSES, f.status),
    labelOf(PRIORITIES, f.priority),
    f.note,
    f.duplicateOf ?? '',
    f.duplicates,
    f.appVersion,
    DEVICE_LABEL[f.device],
    f.browser,
    f.hasScreenshot ? 'да' : 'нет',
    f.authorId,
    f.id,
  ])
  // The mark makes Excel read it as UTF-8.
  return `\uFEFF${[header, ...rows].map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`
}
