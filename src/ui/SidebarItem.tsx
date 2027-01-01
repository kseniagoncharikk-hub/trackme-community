import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { NavLink } from 'react-router'
import { DEPTH_PADDING } from './depth'

interface SidebarItemProps {
  to: string
  label: string
  count?: number
  /** Accent marker; DESIGN.md reserves it for «Сегодня». */
  marked?: boolean
  depth?: 0 | 1 | 2
  /** Right after the name: who shared it, read-only mark. */
  badge?: ReactNode
  /** Shown on hover in place of the count. */
  actions?: ReactNode
}

export function SidebarItem({ to, label, count, marked, depth = 0, badge, actions }: SidebarItemProps) {
  return (
    <div className="group relative">
      <NavLink
        to={to}
        className={({ isActive }) =>
          `hover-tint grid h-[30px] grid-cols-[12px_1fr_auto] items-center rounded-sm pr-2 text-ui max-md:h-10 ${
            actions ? 'touch-only:pr-9' : ''
          } ${DEPTH_PADDING[depth]} ${
            isActive ? 'bg-side-active font-semibold' : ''
          }`
        }
      >
        <span className={`size-1.5 ${marked ? 'bg-accent' : ''}`} />
        {badge ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{label}</span>
            {badge}
          </span>
        ) : (
          <span className="truncate">{label}</span>
        )}
        {count ? (
          <span
            className={`mono pl-2 text-mono font-normal text-ink-2 ${actions ? 'pointer-fine:group-focus-within:opacity-0 pointer-fine:group-hover:opacity-0' : ''}`}
          >
            {count}
          </span>
        ) : null}
      </NavLink>
      {actions ? (
        <div className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100 touch-only:opacity-100">
          {actions}
        </div>
      ) : null}
    </div>
  )
}

/** Looks like an item, but opens something over the page instead of going to one. */
export function SidebarButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`hover-tint grid h-[30px] w-full grid-cols-[12px_1fr] items-center rounded-sm pr-2 text-left text-ui max-md:h-10 ${DEPTH_PADDING[0]}`}
    >
      <span />
      <span className="truncate">{label}</span>
    </button>
  )
}

/** The «⋯» trigger for row actions; forwards its ref so menus can anchor to it. */
export const RowActionsButton = forwardRef<HTMLButtonElement, { label: string } & ButtonHTMLAttributes<HTMLButtonElement>>(
  function RowActionsButton({ label, ...props }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        aria-label={label}
        className="hover-tint mono grid h-6 w-6 place-items-center rounded-sm text-mono text-ink-2"
        {...props}
      >
        ⋯
      </button>
    )
  },
)
