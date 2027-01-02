import { useEffect, useRef, useState } from 'react'

interface InlineInputProps {
  initial?: string
  placeholder?: string
  className?: string
  maxLength?: number
  /** For screen readers, when nothing around the field names it. */
  label?: string
  /** Called with trimmed non-empty text on Enter or blur. */
  onCommit: (value: string) => void
  onCancel: () => void
}

/** Text field that appears in place of a row: Enter or blur saves, Esc cancels. */
export function InlineInput({ initial = '', placeholder, className = '', maxLength, label, onCommit, onCancel }: InlineInputProps) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  const done = useRef(false)

  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])

  const finish = (commit: boolean) => {
    if (done.current) return
    done.current = true
    const text = value.trim()
    if (commit && text && text !== initial) onCommit(text)
    else onCancel()
  }

  return (
    <input
      ref={ref}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      aria-label={label}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true)
        if (e.key === 'Escape') finish(false)
      }}
      className={`w-full min-w-0 bg-transparent outline-none placeholder:text-ink-3 ${className}`}
    />
  )
}
