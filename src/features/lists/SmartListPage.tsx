import { useEffect, useMemo } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router'
import { filterTitle, type TaskFilter, type ViewScope } from '@/domain/smartLists'
import { TaskListScreen } from '@/features/tasks/TaskListScreen'
import { useListsStore } from '@/stores/listsStore'
import { useViewer } from '@/stores/sharingStore'
import { FilterMenu } from './FilterMenu'
import { LEGACY_SMART, narrowedTo, readFilter, writeFilter } from './taskFilter'

const INBOX: ViewScope = { kind: 'inbox' }

/** «Сегодня» with its filters, and «Входящие». The other smart lists of before are filters now. */
export function SmartListPage() {
  const { smartId = '' } = useParams()
  if (smartId === 'inbox') {
    return <TaskListScreen scope={INBOX} title="Входящие" emptyHint="Входящие пусты. Сюда попадают задачи, созданные без списка." />
  }
  if (smartId === 'today') return <TodayPage />
  const legacy = LEGACY_SMART[smartId]
  return <Navigate to={legacy ? `/smart/today?${legacy}` : '/smart/inbox'} replace />
}

function TodayPage() {
  const [params, setParams] = useSearchParams()
  const query = params.toString()
  const viewer = useViewer()
  const lists = useListsStore((s) => s.lists)
  const listsLoaded = useListsStore((s) => s.loaded)
  // Keyed by the address text: the params object is new on every render.
  const asked = useMemo(() => readFilter(new URLSearchParams(query)), [query])
  // What the address asks for, minus what can't apply: lists that are gone, and «чьи» without shared lists.
  const filter = useMemo<TaskFilter>(() => {
    const known = listsLoaded ? asked.lists.filter((id) => lists.some((l) => l.id === id)) : asked.lists
    const who = viewer ? asked.who : 'mine'
    return known.length === asked.lists.length && who === asked.who ? asked : { ...asked, lists: known, who }
  }, [asked, lists, listsLoaded, viewer])
  const scope = useMemo<ViewScope>(() => ({ kind: 'tasks', filter }), [filter])

  // The address follows, so the filter shown is the one in effect: values that are gone or unknown
  // (e.g. who=assigned from before «назначено мне» was folded into «мои») drop out of it.
  useEffect(() => {
    const clean = writeFilter(new URLSearchParams(query), filter)
    if (clean.toString() !== query) setParams(clean, { replace: true })
  }, [filter, query, setParams])
  // A new entry per change: Back returns to the filter before.
  const change = (next: TaskFilter) => setParams((p) => writeFilter(p, next))

  return (
    <TaskListScreen
      scope={scope}
      title={filterTitle(filter)}
      emptyHint={emptyHint(filter)}
      extraMeta={narrowedTo(filter, lists)}
      actions={<FilterMenu filter={filter} onChange={change} />}
    />
  )
}

function emptyHint(filter: TaskFilter): string {
  const narrowed = filter.lists.length > 0 ? ' в выбранных списках' : ''
  if (filter.show === 'overdue') return `Просроченных задач нет${narrowed}.`
  if (filter.show === 'waiting') {
    return `Нет задач, которые ждут ответа${narrowed}. Отправить сюда задачу: поле «Статус» в задаче или правый клик (на телефоне — долгое нажатие) по строке.`
  }
  if (filter.when === 'today') return `На сегодня задач нет${narrowed}. Напишите задачу в строке выше — она встанет на сегодня.`
  if (filter.when === 'week') return `На ближайшую неделю задач нет${narrowed}.`
  return `Задач нет${narrowed}.`
}
