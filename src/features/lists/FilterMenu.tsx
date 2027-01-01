import { useMemo } from 'react'
import { DEFAULT_FILTER, type Show, type TaskFilter, type When, type Who } from '@/domain/smartLists'
import type { Folder, List } from '@/domain/types'
import { useListsStore } from '@/stores/listsStore'
import { useSessionStore } from '@/stores/sessionStore'
import { useViewer } from '@/stores/sharingStore'
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/Popover'

const SHOW: readonly { value: Show; label: string }[] = [
  { value: 'any', label: 'все' },
  { value: 'overdue', label: 'просрочено' },
  { value: 'waiting', label: 'жду ответа' },
]
const WHEN: readonly { value: When; label: string }[] = [
  { value: 'today', label: 'сегодня' },
  { value: 'week', label: '7 дней' },
  { value: 'all', label: 'все' },
]
const WHO: readonly { value: Who; label: string }[] = [
  { value: 'mine', label: 'мои' },
  { value: 'everyone', label: 'все в общих' },
]

/** How many choices differ from a clean «Сегодня»; the button shows it. */
function changed(filter: TaskFilter): number {
  return [
    filter.show !== DEFAULT_FILTER.show,
    filter.show === 'any' && filter.when !== DEFAULT_FILTER.when,
    filter.who !== DEFAULT_FILTER.who,
    filter.lists.length > 0,
  ].filter(Boolean).length
}

/**
 * «фильтр» next to the grouping, opening every choice at once: what to show, period, whose and where.
 * Quiet on the screen, like a view menu; the title says what is shown.
 */
export function FilterMenu({ filter, onChange }: { filter: TaskFilter; onChange: (filter: TaskFilter) => void }) {
  const viewer = useViewer()
  const set = (patch: Partial<TaskFilter>) => onChange({ ...filter, ...patch })
  const count = changed(filter)

  return (
    <Popover>
      <PopoverTrigger
        aria-label={count ? `Фильтр, изменено: ${count}` : 'Фильтр'}
        className="mono hover-tint rounded-sm px-1 text-mono text-ink-2"
      >
        {count ? <span className="text-ink">фильтр: {count}</span> : 'фильтр'}
      </PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[min(560px,75vh)] w-[min(320px,calc(100vw-32px))] flex-col">
          <div className="flex flex-col gap-3 overflow-y-auto p-3">
            <Choice label="Показать" value={filter.show} options={SHOW} onChange={(show) => set({ show })} />
            {/* Overdue and waiting are a state, not a day: the period doesn't apply to them. */}
            {filter.show === 'any' ? <Choice label="Срок" value={filter.when} options={WHEN} onChange={(when) => set({ when })} /> : null}
            {viewer ? <Choice label="Чьи" value={filter.who} options={WHO} onChange={(who) => set({ who })} /> : null}
            <div>
              <p className="mb-1 text-ink-2">Где</p>
              <ListsChoice selected={filter.lists} onChange={(lists) => set({ lists })} />
            </div>
          </div>
          {count ? (
            <div className="border-t border-rule p-2">
              <button
                type="button"
                onClick={() => onChange(DEFAULT_FILTER)}
                className="hover-tint h-7 rounded-sm px-1 text-ink-2 underline decoration-1 underline-offset-2"
              >
                Сбросить
              </button>
            </div>
          ) : null}
      </PopoverContent>
    </Popover>
  )
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div>
      <p className="mb-1 text-ink-2">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
        {options.map((o) => {
          const on = o.value === value
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(o.value)}
              className={`h-7 rounded-sm px-2 whitespace-nowrap ${on ? 'bg-ink text-paper' : 'hover-tint border border-rule text-ink-2'}`}
            >
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

const INDENT = ['pl-2', 'pl-6', 'pl-10'] as const

/** Lists by folder, with a check box each; a folder's box takes all its lists at once. */
function ListsChoice({ selected, onChange }: { selected: readonly string[]; onChange: (ids: string[]) => void }) {
  const lists = useListsStore((s) => s.lists)
  const folders = useListsStore((s) => s.folders)
  const personal = useSessionStore((s) => s.currentSpaceId)
  const chosen = new Set(selected)
  const tree = useMemo(() => {
    const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order
    const listsBy = new Map<string | undefined, List[]>()
    // Shared spaces keep an Inbox of their own that nobody sees; only mine is offered.
    for (const l of lists) if (!l.isInbox || l.spaceId === personal) listsBy.set(l.folderId, [...(listsBy.get(l.folderId) ?? []), l])
    for (const group of listsBy.values()) group.sort((a, b) => Number(!!b.isInbox) - Number(!!a.isInbox) || byOrder(a, b))
    const foldersBy = new Map<string | undefined, Folder[]>()
    for (const f of folders) foldersBy.set(f.parentId, [...(foldersBy.get(f.parentId) ?? []), f])
    for (const group of foldersBy.values()) group.sort(byOrder)
    return { listsBy, foldersBy }
  }, [lists, folders, personal])
  const listsIn = (folderId: string | undefined) => tree.listsBy.get(folderId) ?? []
  const foldersIn = (parentId: string | undefined) => tree.foldersBy.get(parentId) ?? []
  /** Every list under a folder, its subfolders included. */
  const allIn = (folder: Folder): string[] => [...listsIn(folder.id).map((l) => l.id), ...foldersIn(folder.id).flatMap(allIn)]
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(chosen)
    for (const id of ids) if (on) next.add(id)
    else next.delete(id)
    onChange([...next])
  }

  const renderFolder = (folder: Folder, depth: number) => {
    const ids = allIn(folder)
    const all = ids.length > 0 && ids.every((id) => chosen.has(id))
    return (
      <li key={folder.id}>
        <Check label={folder.name} depth={depth} checked={all} strong onChange={(on) => toggle(ids, on)} />
        <ul>
          {foldersIn(folder.id).map((f) => renderFolder(f, depth + 1))}
          {listsIn(folder.id).map((l) => (
            <li key={l.id}>
              <Check label={l.name} depth={depth + 1} checked={chosen.has(l.id)} onChange={(on) => toggle([l.id], on)} />
            </li>
          ))}
        </ul>
      </li>
    )
  }

  return (
    <div className="rounded-sm border border-rule">
      <button
        type="button"
        onClick={() => onChange([])}
        className={`hover-tint h-7 w-full rounded-sm px-2 text-left ${selected.length ? 'text-ink-2' : 'font-semibold'}`}
      >
        Все списки
      </button>
      <ul className="border-t border-rule py-1">
        {listsIn(undefined).map((l) => (
          <li key={l.id}>
            <Check label={l.name} depth={0} checked={chosen.has(l.id)} onChange={(on) => toggle([l.id], on)} />
          </li>
        ))}
        {foldersIn(undefined).map((f) => renderFolder(f, 0))}
      </ul>
    </div>
  )
}

function Check({ label, depth, checked, strong, onChange }: { label: string; depth: number; checked: boolean; strong?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={`hover-tint flex h-7 cursor-pointer items-center gap-2 rounded-sm pr-2 ${INDENT[Math.min(depth, INDENT.length - 1)]}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-3.5 accent-ink" />
      <span className={`truncate ${strong ? 'font-semibold' : ''}`}>{label}</span>
    </label>
  )
}
