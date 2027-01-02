import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { canRemoveColumn, DONE_COLUMN, MAX_COLUMN_NAME, removeColumn, renameColumn, shiftColumn } from '@/domain/board'
import type { BoardColumn, List } from '@/domain/types'
import { pluralRu } from '@/lib/plural'
import { useListsStore } from '@/stores/listsStore'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { InlineInput } from '@/ui/InlineInput'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/ui/Menu'

interface BoardColumnViewProps {
  list: List
  columns: readonly BoardColumn[]
  column: BoardColumn
  count: number
  editable: boolean
  /** A card is over this column. */
  target: boolean
  renaming: boolean
  onRenaming: (on: boolean) => void
  onDragOver: (e: DragEvent) => void
  onDrop: (e: DragEvent) => void
  onAdd: (text: string) => void
  children: ReactNode
}

/** A column: its name and menu, the cards, and the field for a new one. */
export function BoardColumnView(props: BoardColumnViewProps) {
  const { list, columns, column, count, editable, target, renaming, onRenaming, onDragOver, onDrop, onAdd, children } = props
  const updateColumns = useListsStore((s) => s.updateColumns)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const index = columns.findIndex((c) => c.id === column.id)
  const remove = () => void updateColumns(list.id, (c) => removeColumn(c, column.id))
  const firstOpen = columns.find((c) => c.id !== DONE_COLUMN && c.id !== column.id)

  return (
    <section
      aria-label={column.name}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={`flex max-h-full min-w-0 flex-[1_0_236px] snap-start flex-col rounded-md border bg-select p-2 max-md:flex-[0_0_min(306px,calc(100vw-64px))] md:max-w-[300px] ${
        target ? 'border-ink-3' : 'border-transparent'
      }`}
    >
      <div className="flex min-h-7 shrink-0 items-center gap-2 pb-1.5 pl-2 text-ui font-semibold">
        <h2 className="min-w-0 flex-1">
          {renaming ? (
            <InlineInput
              initial={column.name}
              maxLength={MAX_COLUMN_NAME}
              label="Название колонки"
              className="-ml-1.5 h-[26px] rounded-sm border border-ink bg-paper px-1.5 font-semibold"
              onCommit={(name) => {
                onRenaming(false)
                void updateColumns(list.id, (c) => renameColumn(c, column.id, name))
              }}
              onCancel={() => onRenaming(false)}
            />
          ) : editable ? (
            <button
              type="button"
              title="Переименовать колонку"
              onClick={() => onRenaming(true)}
              className="hover-tint -ml-1.5 block h-[26px] max-w-full cursor-text truncate rounded-sm px-1.5 text-left"
            >
              {column.name}
            </button>
          ) : (
            <span className="block truncate">{column.name}</span>
          )}
        </h2>
        <span className="mono text-mono font-normal text-ink-2">{count}</span>
        {editable ? (
          <Menu>
            <MenuTrigger
              aria-label={`Действия с колонкой «${column.name}»`}
              className="hover-tint mono grid size-7 shrink-0 place-items-center rounded-sm text-mono font-normal text-ink-2 max-md:size-9"
            >
              ⋯
            </MenuTrigger>
            <MenuContent align="end">
              <MenuItem handoffFocus onSelect={() => onRenaming(true)}>
                Переименовать
              </MenuItem>
              <MenuItem disabled={index === 0} onSelect={() => void updateColumns(list.id, (c) => shiftColumn(c, column.id, -1))}>
                Сдвинуть влево
              </MenuItem>
              <MenuItem
                disabled={index === columns.length - 1}
                onSelect={() => void updateColumns(list.id, (c) => shiftColumn(c, column.id, 1))}
              >
                Сдвинуть вправо
              </MenuItem>
              {column.id !== DONE_COLUMN ? (
                <MenuItem
                  handoffFocus={count > 0}
                  disabled={!canRemoveColumn(columns, column.id)}
                  onSelect={() => (count > 0 ? setConfirmDelete(true) : remove())}
                >
                  Удалить колонку
                </MenuItem>
              ) : null}
            </MenuContent>
          </Menu>
        ) : null}
      </div>

      <div className="min-h-2 overflow-y-auto [scrollbar-width:thin]">{children}</div>

      {editable ? <AddCard onAdd={onAdd} /> : null}

      <ConfirmDialog
        open={confirmDelete}
        title={`Удалить колонку «${column.name}»?`}
        description={`${count} ${pluralRu(count, ['задача перейдёт', 'задачи перейдут', 'задач перейдут'])} в «${firstOpen?.name ?? ''}».`}
        confirmLabel="Удалить колонку"
        onOpenChange={setConfirmDelete}
        onConfirm={remove}
      />
    </section>
  )
}

/** «+ Задача» turns into a field that stays open, so several cards can be added in a row. */
function AddCard({ onAdd }: { onAdd: (text: string) => void }) {
  const [value, setValue] = useState<string | null>(null)
  const cancelled = useRef(false)
  if (value === null) {
    return (
      <button
        type="button"
        onClick={() => {
          cancelled.current = false
          setValue('')
        }}
        className="hover-tint h-8 shrink-0 rounded-sm px-2 text-left text-ui text-ink-2 max-md:h-11"
      >
        + Задача
      </button>
    )
  }
  const submit = () => {
    if (!cancelled.current && value.trim()) onAdd(value)
  }
  return (
    <input
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        submit()
        setValue(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          submit()
          setValue('')
        }
        if (e.key === 'Escape') {
          // Removing a focused field may still blur it, which would add the text.
          cancelled.current = true
          setValue(null)
        }
      }}
      placeholder="Новая задача, #тег"
      aria-label="Новая задача"
      enterKeyHint="done"
      className="h-[38px] w-full shrink-0 rounded-md border border-ink bg-paper px-3 outline-none placeholder:text-ink-3 max-md:h-11"
    />
  )
}
