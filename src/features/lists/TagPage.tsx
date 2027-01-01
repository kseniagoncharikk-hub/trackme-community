import { useMemo } from 'react'
import { Navigate, useParams } from 'react-router'
import type { ViewScope } from '@/domain/smartLists'
import { TaskListScreen } from '@/features/tasks/TaskListScreen'
import { useTagsStore } from '@/stores/tagsStore'

export function TagPage() {
  const { tagId = '' } = useParams()
  const tag = useTagsStore((s) => s.tags.find((t) => t.id === tagId))
  const loaded = useTagsStore((s) => s.loaded)
  const scope = useMemo<ViewScope>(() => ({ kind: 'tag', tagId }), [tagId])

  if (!loaded) return null
  if (!tag) return <Navigate to="/smart/inbox" replace />

  return (
    <TaskListScreen
      scope={scope}
      title={`#${tag.name}`}
      emptyHint="С этим тегом задач нет. Напишите задачу выше — тег поставится сам."
    />
  )
}
