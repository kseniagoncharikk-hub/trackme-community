import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import type { Priority, Task } from '@/domain/types'
import { useListsStore } from '@/stores/listsStore'
import { canEditSpace } from '@/stores/sharingStore'
import { useTagsStore } from '@/stores/tagsStore'
import { useTasksStore } from '@/stores/tasksStore'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import {
  ContextMenu,
  ContextMenuCheckbox,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadio,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuTrigger,
} from '@/ui/ContextMenu'

const PRIORITY_OPTIONS: readonly { value: `${Priority}`; label: string }[] = [
  { value: '3', label: 'Высокий' },
  { value: '2', label: 'Средний' },
  { value: '1', label: 'Низкий' },
  { value: '0', label: 'Без приоритета' },
]

/** Row actions on right click or long press; `children` is the row itself. None when `disabled` (read-only). */
export function TaskContextMenu({ task, disabled, children }: { task: Task; disabled?: boolean; children: ReactNode }) {
  if (disabled) return children
  return <RowMenu task={task}>{children}</RowMenu>
}

function RowMenu({ task, children }: { task: Task; children: ReactNode }) {
  const { updateTask, moveTask, toggleWaiting, deleteTask } = useTasksStore.getState()
  const subtaskCount = useTasksStore((s) => s.tasks.filter((t) => t.parentId === task.id).length)
  const lists = useListsStore((s) => s.lists).filter((l) => canEditSpace(l.spaceId))
  const tags = useTagsStore((s) => s.tags)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [params, setParams] = useSearchParams()

  /** Into another space the task gets a new id; an open panel follows it there. */
  const move = async (listId: string) => {
    const newId = await moveTask(task.id, listId)
    if (newId !== task.id && params.get('task') === task.id) {
      setParams((p) => {
        p.set('task', newId)
        return p
      })
    }
  }

  const done = task.status === 'done'
  const sortedLists = [...lists].sort((a, b) => Number(!!b.isInbox) - Number(!!a.isInbox) || a.order - b.order)
  const sortedTags = [...tags].sort((a, b) => a.name.localeCompare(b.name, 'ru'))

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger>{children}</ContextMenuTrigger>
        <ContextMenuContent>
          {!done ? (
            <ContextMenuItem onSelect={() => void toggleWaiting(task.id)}>
              {task.status === 'waiting' ? 'Вернуть в работу' : 'Жду ответа'}
            </ContextMenuItem>
          ) : null}
          {!done ? (
            <ContextMenuSub label="Приоритет">
              <ContextMenuRadio
                value={`${task.priority}`}
                options={PRIORITY_OPTIONS}
                onChange={(v) => void updateTask(task.id, { priority: Number(v) as Priority })}
              />
            </ContextMenuSub>
          ) : null}
          {sortedTags.length > 0 ? (
            <ContextMenuSub label="Теги">
              {sortedTags.map((t) => (
                <ContextMenuCheckbox
                  key={t.id}
                  checked={task.tags.includes(t.id)}
                  onChange={(on) => {
                    // Read fresh: the menu stays open while several tags are toggled.
                    const current = useTasksStore.getState().tasks.find((x) => x.id === task.id)?.tags ?? []
                    void updateTask(task.id, { tags: on ? [...current, t.id] : current.filter((id) => id !== t.id) })
                  }}
                >
                  <span className="mono text-mono">#{t.name}</span>
                </ContextMenuCheckbox>
              ))}
            </ContextMenuSub>
          ) : null}
          {!task.parentId ? (
            <ContextMenuSub label="Переместить в список">
              {sortedLists.map((l) => (
                <ContextMenuItem key={l.id} disabled={l.id === task.listId} onSelect={() => void move(l.id)}>
                  {l.name}
                </ContextMenuItem>
              ))}
            </ContextMenuSub>
          ) : null}
          <ContextMenuSeparator />
          <ContextMenuItem handoffFocus onSelect={() => setConfirmDelete(true)}>
            Удалить задачу
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <ConfirmDialog
        open={confirmDelete}
        title={`Удалить задачу «${task.title}»?`}
        description={subtaskCount ? 'Подзадачи удалятся вместе с ней.' : undefined}
        confirmLabel="Удалить задачу"
        onOpenChange={setConfirmDelete}
        onConfirm={() => void deleteTask(task.id)}
      />
    </>
  )
}
