/** A bubble and a number: the words «2 комм.» pushed the title out of a narrow row. */
export function CommentCount({ count }: { count: number }) {
  return (
    <span className="mono inline-flex items-center gap-1 text-mono" aria-label={`Комментариев: ${count}`}>
      <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1">
        <path d="M1.5 2.5h9v6h-5l-2.5 2v-2h-1.5z" strokeLinejoin="round" />
      </svg>
      {count}
    </span>
  )
}
