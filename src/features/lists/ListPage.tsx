import { useMemo } from 'react'
import { Navigate, useParams } from 'react-router'
import { viewKey, type ViewScope } from '@/domain/smartLists'
import { BoardScreen } from '@/features/board/BoardScreen'
import { ViewSwitch } from '@/features/board/ViewSwitch'
import { SharedMeta } from '@/features/sharing/SharedMeta'
import { TaskListScreen } from '@/features/tasks/TaskListScreen'
import { useListsStore } from '@/stores/listsStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { isSharedSpace, useSharingStore } from '@/stores/sharingStore'

export function ListPage() {
  const { listId = '' } = useParams()
  const list = useListsStore((s) => s.lists.find((l) => l.id === listId))
  const loaded = useListsStore((s) => s.loaded)
  const shared = useSharingStore((s) => !!list && isSharedSpace(s, list.spaceId))
  const scope = useMemo<ViewScope>(() => ({ kind: 'list', listId }), [listId])

  const view = useSettingsStore((s) => s.settings.views[viewKey(scope)] ?? 'list')

  if (!loaded) return null
  if (!list || list.isInbox) return <Navigate to="/smart/inbox" replace />

  const extraMeta = shared ? <SharedMeta list={list} /> : undefined
  const viewSwitch = <ViewSwitch scope={scope} view={view} />

  // Keyed: another list starts with nothing being typed or dragged.
  if (view === 'kanban') return <BoardScreen key={list.id} list={list} extraMeta={extraMeta} actions={viewSwitch} />
  return (
    <TaskListScreen
      scope={scope}
      title={list.name}
      emptyHint="В списке пока нет задач. Напишите первую в строке выше."
      extraMeta={extraMeta}
      actions={viewSwitch}
    />
  )
}
