import { forwardRef, type ButtonHTMLAttributes } from 'react'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `solid` — ink fill, one per dialog or form; `line` — hairline frame. */
  variant?: 'line' | 'solid'
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'line', className = '', type = 'button', ...props },
  ref,
) {
  const look =
    variant === 'solid'
      ? 'border-ink bg-ink text-paper hover:opacity-90'
      : 'border-rule-strong text-ink hover-tint'
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex h-8 items-center rounded-sm border px-3 text-ui font-medium transition-opacity disabled:opacity-40 ${look} ${className}`}
      {...props}
    />
  )
})
