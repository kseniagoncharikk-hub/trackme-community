import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { todayKey } from '@/domain/date'
import { groupTasks } from '@/domain/grouping'
import { defaultGroupBy, selectView, viewKey, type ViewScope } from '@/domain/smartLists'
import { compareDone, subtaskProgress, type NewTaskInput } from '@/domain/tasks'
import type { GroupBy, Task } from '@/domain/types'
import { DAY_TIME_ID, DayTime, DayTimeSummary } from '@/features/focus/DayTime'
import { formatDayHeader } from '@/lib/formatDate'
import { pluralRu } from '@/lib/plural'
import { useListsStore } from '@/stores/listsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { canEditSpace, useViewer } from '@/stores/sharingStore'
import { useTagsStore } from '@/stores/tagsStore'
import { useTasksStore } from '@/stores/tasksStore'
import { EmptyState } from '@/ui/EmptyState'
import { Menu, MenuContent, MenuRadio, MenuTrigger } from '@/ui/Menu'
import { PageHeader } from '@/ui/PageHeader'
import { groupTitle } from './groupTitle'
import { QuickAdd } from './QuickAdd'
import { TaskRow, type RowContext } from './TaskRow'
import { useShareFields } from './useShareFields'

const GROUP_OPTIONS: readonly { value: GroupBy; label: string }[] = [
  { value: 'date', label: 'По дате' },
  { value: 'priority', label: 'По приоритету' },
  { value: 'tag', label: 'По тегу' },
  { value: 'none', label: 'Без группировки' },
]

interface TaskListScreenProps {
  scope: ViewScope
  title: string
  emptyHint: string
  /** More of the meta line, e.g. who a shared list is shared with. */
  extraMeta?: ReactNode
  /** Before the grouping at the right of the meta line, e.g. the filter of «Сегодня». */
  actions?: ReactNode
}

export function TaskListScreen({ scope, title, emptyHint, extraMeta, actions }: TaskListScreenProps) {
  const tasks = useTasksStore((s) => s.tasks)
  const lists = useListsStore((s) => s.lists)
  const inboxId = useListsStore((s) => s.inboxId)
  const tags = useTagsStore((s) => s.tags)
  const savedGroupBy = useSettingsStore((s) => s.settings.groupBy[viewKey(scope)])
  const setGroupBy = useSettingsStore((s) => s.setGroupBy)
  const [params, setParams] = useSearchParams()
  const [showDone, setShowDone] = useState(false)
  const [showTime, setShowTime] = useState(false)
  const viewer = useViewer()
  const shareFields = useShareFields()

  const today = todayKey()
  const groupBy = savedGroupBy ?? defaultGroupBy(scope)
  const selectedId = params.get('task')

  const { active, done } = useMemo(
    () => selectView(tasks, scope, { today, inboxListId: inboxId ?? undefined, viewer }),
    [tasks, scope, today, inboxId, viewer],
  )
  const tagOrder = useMemo(() => [...tags].sort((a, b) => a.name.localeCompare(b.name, 'ru')).map((t) => t.id), [tags])
  const groups = useMemo(() => groupTasks(active, groupBy, { today, tagOrder }), [active, groupBy, today, tagOrder])

  const listName = (id: string) => lists.find((l) => l.id === id)?.name ?? ''
  const tagName = (id: string) => tags.find((t) => t.id === id)?.name
  const baseCtx: Omit<RowContext, 'dayGroup'> = {
    today,
    showList: scope.kind !== 'list',
    listName,
    tagName,
    progress: (id) => subtaskProgress(tasks, id),
    ...shareFields,
  }

  const select = (id: string) =>
    setParams((p) => {
      p.set('task', id)
      return p
    })

  // The day itself: its date in the header and the time spent on it.
  const todayView = scope.kind === 'tasks' && scope.filter.show === 'any' && scope.filter.when === 'today'
  const openDayTime = () => {
    setShowTime(true)
    requestAnimationFrame(() => document.getElementById(DAY_TIME_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const meta = [
    ...(todayView ? [formatDayHeader(new Date())] : []),
    `${active.length} ${pluralRu(active.length, ['задача', 'задачи', 'задач'])}`,
    ...(todayView ? [<DayTimeSummary key="time" onOpen={openDayTime} />] : []),
    ...(extraMeta ? [extraMeta] : []),
  ]

  const target = quickAddFor(scope, inboxId, today)
  const targetList = target ? lists.find((l) => l.id === target.listId) : undefined
  // Only into a list that exists and may be changed.
  const quickAddDefaults = target && targetList && canEditSpace(targetList.spaceId) ? target : null

  const renderRows = (rows: { task: Task; children: Task[] }[], dayGroup: boolean) =>
    rows.map(({ task, children }) => (
      <Fragment key={task.id}>
        <TaskRow task={task} ctx={{ ...baseCtx, dayGroup }} selected={task.id === selectedId} onSelect={select} />
        {children.map((child) => (
          <TaskRow key={child.id} task={child} subtask ctx={{ ...baseCtx, dayGroup }} selected={child.id === selectedId} onSelect={select} />
        ))}
      </Fragment>
    ))

  return (
    <>
      <PageHeader
        title={title}
        meta={meta}
        aside={
          <span className="flex items-baseline gap-4">
            {actions}
            <Menu>
              <MenuTrigger className="mono hover-tint rounded-sm px-1 text-mono text-ink-2">
                {GROUP_OPTIONS.find((o) => o.value === groupBy)?.label.toLowerCase()}
              </MenuTrigger>
              <MenuContent align="end">
                <MenuRadio value={groupBy} options={GROUP_OPTIONS} onChange={(g) => void setGroupBy(viewKey(scope), g)} />
              </MenuContent>
            </Menu>
          </span>
        }
      />

      {quickAddDefaults ? <QuickAdd defaults={quickAddDefaults} /> : null}

      {active.length === 0 && done.length === 0 ? <EmptyState hint={emptyHint} /> : null}

      {groups.map((group) => {
        const heading = groupTitle(group.key, today, tagName)
        const isToday = group.key.kind === 'day' && group.key.date === today
        return (
          <section key={group.id} className={heading ? 'mt-8' : ''} aria-label={heading || undefined}>
            {heading ? (
              <h2 className="mb-1 flex items-baseline justify-between pl-4 text-ui font-semibold">
                <span className="flex items-center gap-2">
                  {isToday ? <span aria-hidden className="size-1.5 bg-accent" /> : null}
                  {heading}
                </span>
                <span className="mono pr-1 text-mono font-normal text-ink-2">{countNodes(group.nodes)}</span>
              </h2>
            ) : null}
            <ul className="border-t border-rule">{renderRows(group.nodes, group.key.kind === 'day')}</ul>
          </section>
        )
      })}

      {done.length > 0 ? (
        <section className="mt-8">
          <h2>
            <button
              type="button"
              aria-expanded={showDone}
              onClick={() => setShowDone((v) => !v)}
              className="hover-tint mb-1 flex w-full items-baseline justify-between rounded-sm pl-4 text-left text-ui font-semibold text-ink-2"
            >
              <span className="flex items-center gap-2">
                <span aria-hidden className={`mono text-mono-s transition-transform ${showDone ? 'rotate-90' : ''}`}>
                  ›
                </span>
                Выполнено
              </span>
              <span className="mono pr-1 text-mono font-normal">{done.length}</span>
            </button>
          </h2>
          {showDone ? (
            <ul className="border-t border-rule">
              {[...done].sort(compareDone).map((task) => (
                <TaskRow key={task.id} task={task} ctx={{ ...baseCtx, dayGroup: false }} selected={task.id === selectedId} onSelect={select} />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {todayView ? <DayTime open={showTime} onToggle={() => setShowTime((v) => !v)} onSelect={select} /> : null}
    </>
  )
}

function countNodes(nodes: { children: Task[] }[]): number {
  return nodes.reduce((n, node) => n + 1 + node.children.length, 0)
}

/** Where a task typed into this view goes; null hides the field. */
function quickAddFor(scope: ViewScope, inboxId: string | null, today: string): Omit<NewTaskInput, 'title'> | null {
  if (scope.kind === 'list') return { listId: scope.listId }
  if (!inboxId) return null
  if (scope.kind === 'tag') return { listId: inboxId, tags: [scope.tagId] }
  if (scope.kind === 'inbox') return { listId: inboxId }
  const { filter } = scope
  // A task added here wouldn't belong here.
  if (filter.show !== 'any') return null
  // With one list chosen, a new task goes there; with several, nowhere obvious.
  if (filter.lists.length > 1) return null
  const listId = filter.lists[0] ?? inboxId
  return filter.when === 'all' ? { listId } : { listId, dueDate: today }
}
