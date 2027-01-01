/** One of a few options, all visible at once. */
export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  /** Undefined while nothing is chosen. */
  value: T | undefined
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
