/** The product's name with the beta mark; the size comes from where it stands. */
export function Brand({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-baseline gap-1.5 font-semibold tracking-[-0.01em] ${className}`}>
      TrackMe
      <span className="text-mono font-normal tracking-normal text-ink-2">Beta</span>
    </span>
  )
}
