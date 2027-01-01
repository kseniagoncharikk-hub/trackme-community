import { useState } from 'react'
import { useTagsStore } from '@/stores/tagsStore'
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/Popover'

interface TagPickerProps {
  selected: string[]
  onChange: (tagIds: string[]) => void
}

/** Filter-or-create field over the tag list; Enter adds the typed tag. */
export function TagPicker({ selected, onChange }: TagPickerProps) {
  const tags = useTagsStore((s) => s.tags)
  const createTag = useTagsStore((s) => s.createTag)
  const [query, setQuery] = useState('')

  const q = query.trim().replace(/^#/, '').toLowerCase()
  const shown = [...tags]
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    .filter((t) => !q || t.name.toLowerCase().includes(q))
  const exact = tags.some((t) => t.name.toLowerCase() === q)

  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter((t) => t !== id) : [...selected, id])

  const createFromQuery = async () => {
    if (!q) return
    const tag = await createTag(q)
    if (!selected.includes(tag.id)) onChange([...selected, tag.id])
    setQuery('')
  }

  return (
    <Popover onOpenChange={(open) => !open && setQuery('')}>
      <PopoverTrigger className="hover-tint mono rounded-sm px-1 text-mono text-ink-3">+ тег</PopoverTrigger>
      <PopoverContent>
        <div className="w-[220px]">
          <input
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                const match = tags.find((t) => t.name.toLowerCase() === q) ?? (shown.length === 1 ? shown[0] : undefined)
                if (match) toggle(match.id)
                else void createFromQuery()
              }
            }}
            placeholder="Найти или создать"
            aria-label="Тег"
            className="mb-2 h-8 w-full rounded-sm border border-rule bg-transparent px-2 outline-none placeholder:text-ink-3 focus-visible:border-ink focus-visible:outline-none"
          />
          <ul className="max-h-[200px] overflow-y-auto">
            {shown.map((t) => {
              const on = selected.includes(t.id)
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    onClick={() => toggle(t.id)}
                    className="hover-tint flex h-[30px] w-full items-center gap-2 rounded-sm px-1 text-left"
                  >
                    <span className="grid size-3 place-items-center">{on ? <span className="size-1.5 bg-ink" /> : null}</span>
                    <span className="mono text-mono">#{t.name}</span>
                  </button>
                </li>
              )
            })}
            {q && !exact ? (
              <li>
                <button
                  type="button"
                  onClick={() => void createFromQuery()}
                  className="hover-tint flex h-[30px] w-full items-center gap-2 rounded-sm px-1 text-left text-ink-2"
                >
                  <span className="w-3" />
                  Создать <span className="mono text-mono text-ink">#{q}</span>
                </button>
              </li>
            ) : null}
          </ul>
        </div>
      </PopoverContent>
    </Popover>
  )
}
