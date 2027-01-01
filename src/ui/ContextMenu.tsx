import * as RadixContextMenu from '@radix-ui/react-context-menu'
import { createContext, useContext, useRef, type ReactNode } from 'react'
import { contentClass, itemClass } from './menuStyles'

/**
 * Right click on a computer, long press on a phone. Same look and focus
 * handoff as `Menu`; Radix keeps the two menu kinds in separate contexts,
 * so the parts can't be shared.
 */
export const ContextMenu = RadixContextMenu.Root

export function ContextMenuTrigger({ children }: { children: ReactNode }) {
  return <RadixContextMenu.Trigger asChild>{children}</RadixContextMenu.Trigger>
}

const HandoffContext = createContext<(action: () => void) => void>((action) => action())

export function ContextMenuContent({ children }: { children: ReactNode }) {
  const pending = useRef<(() => void) | null>(null)
  return (
    <RadixContextMenu.Portal>
      <RadixContextMenu.Content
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
      </RadixContextMenu.Content>
    </RadixContextMenu.Portal>
  )
}

export function ContextMenuItem({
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
    <RadixContextMenu.Item
      className={itemClass}
      disabled={disabled}
      onSelect={() => {
        if (handoffFocus) handoff(onSelect)
        else onSelect()
      }}
    >
      {children}
    </RadixContextMenu.Item>
  )
}

export function ContextMenuSeparator() {
  return <RadixContextMenu.Separator className="my-1 h-px bg-rule" />
}

export function ContextMenuSub({ label, children }: { label: string; children: ReactNode }) {
  return (
    <RadixContextMenu.Sub>
      <RadixContextMenu.SubTrigger className={`${itemClass} data-[state=open]:bg-select`}>
        <span className="flex-1">{label}</span>
        <span className="mono text-mono-s text-ink-3">›</span>
      </RadixContextMenu.SubTrigger>
      <RadixContextMenu.Portal>
        <RadixContextMenu.SubContent sideOffset={4} className={`${contentClass} max-h-[min(320px,var(--radix-context-menu-content-available-height))] overflow-y-auto`}>
          {children}
        </RadixContextMenu.SubContent>
      </RadixContextMenu.Portal>
    </RadixContextMenu.Sub>
  )
}

/** Single-choice items; the current one carries the 6px square marker. */
export function ContextMenuRadio<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <RadixContextMenu.RadioGroup value={value} onValueChange={(v) => onChange(v as T)}>
      {options.map((o) => (
        <RadixContextMenu.RadioItem key={o.value} value={o.value} className={itemClass}>
          <Marker>
            <RadixContextMenu.ItemIndicator className="size-1.5 bg-ink" />
          </Marker>
          {o.label}
        </RadixContextMenu.RadioItem>
      ))}
    </RadixContextMenu.RadioGroup>
  )
}

export function ContextMenuCheckbox({
  checked,
  onChange,
  children,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  children: ReactNode
}) {
  return (
    <RadixContextMenu.CheckboxItem
      checked={checked}
      onCheckedChange={onChange}
      // Keep the menu open: several tags are usually toggled in one go.
      onSelect={(e) => e.preventDefault()}
      className={itemClass}
    >
      <Marker>
        <RadixContextMenu.ItemIndicator className="size-1.5 bg-ink" />
      </Marker>
      {children}
    </RadixContextMenu.CheckboxItem>
  )
}

function Marker({ children }: { children: ReactNode }) {
  return <span className="grid size-3 place-items-center">{children}</span>
}
