import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { createContext, useContext, useRef, type ReactNode } from 'react'
import { contentClass, itemClass } from './menuStyles'

export const Menu = DropdownMenu.Root
export const MenuTrigger = DropdownMenu.Trigger

/**
 * An item whose action moves focus elsewhere (an inline field, a dialog) runs
 * it only after the menu has closed: while open, the menu traps focus, and on
 * close it would pull focus back to its trigger.
 */
const HandoffContext = createContext<(action: () => void) => void>((action) => action())

export function MenuContent({ children, align = 'start' }: { children: ReactNode; align?: 'start' | 'end' }) {
  const pending = useRef<(() => void) | null>(null)
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        align={align}
        sideOffset={4}
        className={contentClass}
        onCloseAutoFocus={(e) => {
          const action = pending.current
          if (!action) return
          e.preventDefault()
          pending.current = null
          action()
        }}
      >
        <HandoffContext.Provider
          value={(action) => {
            pending.current = action
          }}
        >
          {children}
        </HandoffContext.Provider>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  )
}

export function MenuItem({
  children,
  onSelect,
  disabled,
  handoffFocus,
}: {
  children: ReactNode
  onSelect: () => void
  disabled?: boolean
  /** The action opens a field or dialog that takes focus. */
  handoffFocus?: boolean
}) {
  const handoff = useContext(HandoffContext)
  return (
    <DropdownMenu.Item
      className={itemClass}
      disabled={disabled}
      onSelect={() => {
        if (handoffFocus) handoff(onSelect)
        else onSelect()
      }}
    >
      {children}
    </DropdownMenu.Item>
  )
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="my-1 h-px bg-rule" />
}

export function MenuSub({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={`${itemClass} data-[state=open]:bg-select`}>
        <span className="flex-1">{label}</span>
        <span className="mono text-mono-s text-ink-3">›</span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent sideOffset={4} className={contentClass}>
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}

/** Single-choice items; the current one carries the 6px square marker. */
export function MenuRadio<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <DropdownMenu.RadioGroup value={value} onValueChange={(v) => onChange(v as T)}>
      {options.map((o) => (
        <DropdownMenu.RadioItem key={o.value} value={o.value} className={itemClass}>
          <span className="grid size-3 place-items-center">
            <DropdownMenu.ItemIndicator className="size-1.5 bg-ink" />
          </span>
          {o.label}
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  )
}
