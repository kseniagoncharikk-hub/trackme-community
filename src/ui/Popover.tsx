import * as RadixPopover from '@radix-ui/react-popover'
import type { ReactNode } from 'react'

export const Popover = RadixPopover.Root
export const PopoverTrigger = RadixPopover.Trigger
export const PopoverClose = RadixPopover.Close

interface PopoverContentProps {
  children: ReactNode
  align?: 'start' | 'end'
  /** Size and inner layout; the frame (paper, hairline, 4px corners, fade) is always the same. */
  className?: string
}

export function PopoverContent({ children, align = 'start', className = 'p-3' }: PopoverContentProps) {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        align={align}
        sideOffset={4}
        collisionPadding={16}
        className={`z-50 rounded-md border border-rule bg-paper text-ui text-ink outline-none data-[state=open]:animate-[fade-in_150ms_ease-out] ${className}`}
      >
        {children}
      </RadixPopover.Content>
    </RadixPopover.Portal>
  )
}
