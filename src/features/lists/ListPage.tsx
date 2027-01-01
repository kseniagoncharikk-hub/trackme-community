import { useMemo } from 'react'
import { Navigate, useParams } from 'react-router'
import type { ViewScope } from '@/domain/smartLists'
import { SharedMeta } from '@/features/sharing/SharedMeta'
import { TaskListScreen } from '@/features/tasks/TaskListScreen'
import { useListsStore } from '@/stores/listsStore'
import { isSharedSpace, useSharingStore } from '@/stores/sharingStore'

export function ListPage() {
  const { listId = '' } = useParams()
  const list = useListsStore((s) => s.lists.find((l) => l.id === listId))
  const loaded = useListsStore((s) => s.loaded)
  const shared = useSharingStore((s) => !!list && isSharedSpace(s, list.spaceId))
  const scope = useMemo<ViewScope>(() => ({ kind: 'list', listId }), [listId])

  if (!loaded) return null
  if (!list || list.isInbox) return <Navigate to="/smart/inbox" replace />

  return (
    <TaskListScreen
      scope={scope}
      title={list.name}
      emptyHint="В списке пока нет задач. Напишите первую в строке выше."
      extraMeta={shared ? <SharedMeta list={list} /> : undefined}
    />
  )
}
