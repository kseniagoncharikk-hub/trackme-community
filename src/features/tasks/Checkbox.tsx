interface CheckboxProps {
  checked: boolean
  /** Dashed frame for tasks waiting on someone. */
  waiting?: boolean
  label: string
  /** Read-only, in a list shared for viewing. */
  disabled?: boolean
  onToggle: () => void
}

/** 14px box inside a 28px hit area. The fill scales in, so it animates with transform only. */
export function Checkbox({ checked, waiting, label, disabled, onToggle }: CheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      className="-m-[7px] grid size-7 place-items-center rounded-sm disabled:cursor-default disabled:opacity-60"
    >
      <span
        className={`relative grid size-3.5 place-items-center rounded-sm border ${checked ? 'border-ink' : 'border-ink-2'} ${waiting ? 'border-dashed' : ''}`}
      >
        <span
          className={`absolute -inset-px rounded-sm bg-ink transition-transform duration-150 ease-out ${checked ? 'scale-100' : 'scale-0'}`}
        />
        <svg
          viewBox="0 0 10 10"
          fill="none"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className={`relative size-2.5 stroke-paper transition-opacity duration-150 ${checked ? 'opacity-100' : 'opacity-0'}`}
        >
          <path d="M1.8 5.2l2.1 2.1L8.2 2.8" />
        </svg>
      </span>
    </button>
  )
}
