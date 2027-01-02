import * as RadixDialog from '@radix-ui/react-dialog'
import type { BoardColumn, Task } from '@/domain/types'

interface MoveSheetProps {
  task: Task
  columns: readonly BoardColumn[]
  current: string
  onMove: (columnId: string) => void
  onClose: () => void
}

/** Where to move a card on a touch screen, from the bottom edge: dragging there would fight with scrolling. */
export function MoveSheet({ task, columns, current, onMove, onClose }: MoveSheetProps) {
  return (
    <RadixDialog.Root open onOpenChange={(open) => !open && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/20 animate-[fade-in_150ms_ease-out]" />
        <RadixDialog.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[80dvh] overflow-y-auto border-t border-rule-strong bg-paper px-4 pt-4 pb-[calc(20px+env(safe-area-inset-bottom))] outline-none animate-[fade-in_150ms_ease-out]">
          <RadixDialog.Title className="truncate font-semibold">{task.title || 'Без названия'}</RadixDialog.Title>
          <RadixDialog.Description className="mt-1 mb-2 text-ui text-ink-2">Переместить в колонку</RadixDialog.Description>
          {columns.map((c) => {
            const here = c.id === current
            return (
              <button
                key={c.id}
                type="button"
                aria-current={here || undefined}
                onClick={() => {
                  if (!here) onMove(c.id)
                  onClose()
                }}
                className={`flex h-12 w-full items-center justify-between gap-3 border-t border-rule text-left ${here ? 'font-semibold' : ''}`}
              >
                <span className="truncate">{c.name}</span>
                {here ? <span className="shrink-0 text-mono font-normal text-ink-2">сейчас здесь</span> : null}
              </button>
            )
          })}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}
