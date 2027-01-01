import * as RadixDialog from '@radix-ui/react-dialog'
import type { ReactNode } from 'react'

interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
}

/** A window over the app, styled like ConfirmDialog; closes on Escape, outside click or ×. */
export function Dialog({ open, onOpenChange, title, description, children }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/20 data-[state=open]:animate-[fade-in_150ms_ease-out]" />
        <RadixDialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className="fixed top-[12vh] left-1/2 z-50 max-h-[76vh] w-[min(480px,calc(100vw-32px))] -translate-x-1/2 overflow-y-auto rounded-md border border-rule-strong bg-paper p-6 data-[state=open]:animate-[fade-in_150ms_ease-out]"
        >
          <div className="flex items-start justify-between gap-4">
            <RadixDialog.Title className="text-title font-semibold">{title}</RadixDialog.Title>
            <RadixDialog.Close
              aria-label="Закрыть"
              className="hover-tint mono -mt-1 -mr-2 grid size-8 shrink-0 place-items-center rounded-sm text-mono text-ink-2"
            >
              ×
            </RadixDialog.Close>
          </div>
          {description ? <RadixDialog.Description className="mt-2 text-ink-2">{description}</RadixDialog.Description> : null}
          <div className="mt-5">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}
