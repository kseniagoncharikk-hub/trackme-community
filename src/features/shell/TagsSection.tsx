import { useState } from 'react'
import { todayKey } from '@/domain/date'
import { countActive } from '@/domain/smartLists'
import type { Tag } from '@/domain/types'
import { pluralRu } from '@/lib/plural'
import { useListsStore } from '@/stores/listsStore'
import { useTagsStore } from '@/stores/tagsStore'
import { useTasksStore } from '@/stores/tasksStore'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { InlineInput } from '@/ui/InlineInput'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/ui/Menu'
import { RowActionsButton, SidebarItem } from '@/ui/SidebarItem'

/** Every tag with its tasks across lists. Tags are created where they're used: in a task or `#тег` in quick add. */
export function TagsSection() {
  const tags = useTagsStore((s) => s.tags)
  const { renameTag, deleteTag } = useTagsStore.getState()
  const tasks = useTasksStore((s) => s.tasks)
  const inboxListId = useListsStore((s) => s.inboxId) ?? undefined
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Tag | null>(null)

  if (tags.length === 0) return null

  const ctx = { today: todayKey(), inboxListId }
  const sorted = [...tags].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  const used = deleting ? tasks.filter((t) => t.tags.includes(deleting.id)).length : 0

  return (
    <section className="flex flex-col">
      <h2 className="mt-6 mb-1 flex h-6 items-center pl-5 text-mono text-ink-3">Теги</h2>

      {sorted.map((tag) =>
        renaming === tag.id ? (
          <div key={tag.id} className="flex h-[30px] items-center rounded-sm bg-select pr-2 pl-2">
            <span className="w-3 shrink-0" />
            <InlineInput
              className="text-ui"
              initial={tag.name}
              onCommit={(name) => {
                setRenaming(null)
                void renameTag(tag.id, name)
              }}
              onCancel={() => setRenaming(null)}
            />
          </div>
        ) : (
          <SidebarItem
            key={tag.id}
            to={`/tag/${tag.id}`}
            label={`#${tag.name}`}
            count={countActive(tasks, { kind: 'tag', tagId: tag.id }, ctx)}
            actions={
              <Menu>
                <MenuTrigger asChild>
                  <RowActionsButton label={`Действия с тегом «${tag.name}»`} />
                </MenuTrigger>
                <MenuContent align="end">
                  <MenuItem handoffFocus onSelect={() => setRenaming(tag.id)}>
                    Переименовать
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem handoffFocus onSelect={() => setDeleting(tag)}>
                    Удалить тег
                  </MenuItem>
                </MenuContent>
              </Menu>
            }
          />
        ),
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={`Удалить тег «${deleting?.name ?? ''}»?`}
        description={
          used
            ? `Тег снимется с ${used} ${pluralRu(used, ['задачи', 'задач', 'задач'])}. Сами задачи останутся.`
            : undefined
        }
        confirmLabel="Удалить тег"
        onConfirm={() => deleting && void deleteTag(deleting.id)}
        onOpenChange={(open) => !open && setDeleting(null)}
      />
    </section>
  )
}
