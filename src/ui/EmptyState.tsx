interface EmptyStateProps {
  hint: string
  /** Blank ruled lines under the hint, like an unfilled form. */
  lines?: number
}

export function EmptyState({ hint, lines = 7 }: EmptyStateProps) {
  return (
    <ul className="mt-8 border-t border-rule">
      <li className="flex min-h-[38px] items-center border-b border-rule py-[9px] pl-[42px] text-ink-2">{hint}</li>
      {Array.from({ length: lines - 1 }, (_, i) => (
        <li key={i} aria-hidden className="h-[38px] border-b border-rule" />
      ))}
    </ul>
  )
}
