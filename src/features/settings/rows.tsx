import type { ReactNode } from 'react'

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-1 pl-4 text-ui font-semibold">{title}</h2>
      <div className="border-t border-rule">{children}</div>
    </section>
  )
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-y-3 border-b border-rule py-3 pl-4 md:grid-cols-[minmax(0,280px)_minmax(0,1fr)] md:items-center md:gap-x-8">
      <div>
        <div>{label}</div>
        {hint ? <p className="mt-0.5 max-w-[34ch] text-ui text-ink-2">{hint}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-y-2">{children}</div>
    </div>
  )
}
