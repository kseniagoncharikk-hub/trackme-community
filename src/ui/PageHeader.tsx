import type { ReactNode } from 'react'

interface PageHeaderProps {
  title: string
  /** Pieces of the mono meta line under the title. */
  meta?: ReactNode[]
  /** Controls at the right end of the meta line. */
  aside?: ReactNode
}

export function PageHeader({ title, meta, aside }: PageHeaderProps) {
  return (
    <header className="border-b border-rule-strong pb-4">
      <h1 className="text-display-s break-words md:text-display">{title}</h1>
      {meta?.length || aside ? (
        <div className="mt-4 flex flex-wrap items-baseline gap-x-6 gap-y-1">
          {meta?.map((item, i) => (
            <span key={i} className="mono text-mono text-ink-2">
              {item}
            </span>
          ))}
          {aside ? <div className="ml-auto">{aside}</div> : null}
        </div>
      ) : null}
    </header>
  )
}
