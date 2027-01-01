import { useState } from 'react'
import { DEFAULT_POMODORO, POMODORO_LIMITS, type PomodoroLengths } from '@/domain/focus'
import { pluralRu } from '@/lib/plural'
import { useSettingsStore } from '@/stores/settingsStore'
import { Button } from '@/ui/Button'
import { Row, Section } from './rows'

const ROWS: readonly { key: keyof PomodoroLengths; label: string; unit: (n: number) => string }[] = [
  { key: 'work', label: 'Работа', unit: (n) => pluralRu(n, ['минута', 'минуты', 'минут']) },
  { key: 'shortBreak', label: 'Перерыв', unit: (n) => pluralRu(n, ['минута', 'минуты', 'минут']) },
  { key: 'longBreak', label: 'Длинный перерыв', unit: (n) => pluralRu(n, ['минута', 'минуты', 'минут']) },
  { key: 'longEvery', label: 'Длинный перерыв после', unit: (n) => pluralRu(n, ['помодоро', 'помодоро', 'помодоро']) },
]

export function PomodoroSection() {
  const lengths = useSettingsStore((s) => s.settings.pomodoro)
  const update = useSettingsStore((s) => s.update)
  const isDefault = ROWS.every(({ key }) => lengths[key] === DEFAULT_POMODORO[key])

  return (
    <Section title="Помодоро">
      {ROWS.map(({ key, label, unit }, i) => (
        <Row
          key={key}
          label={label}
          hint={i === 0 ? 'Для помодоро, запущенных на этом устройстве. Идущий доработает как был запущен.' : undefined}
        >
          <NumberField
            // Re-mounted on reset so the field shows the new value.
            key={lengths[key]}
            label={label}
            value={lengths[key]}
            limits={POMODORO_LIMITS[key]}
            unit={unit}
            onSave={(n) => void update({ pomodoro: { ...lengths, [key]: n } })}
          />
        </Row>
      ))}
      {!isDefault ? (
        <Row label="Как было" hint="25 минут работы, перерыв 5, длинный 15 после четырёх.">
          <Button onClick={() => void update({ pomodoro: DEFAULT_POMODORO })}>Вернуть</Button>
        </Row>
      ) : null}
    </Section>
  )
}

function NumberField({
  label,
  value,
  limits: [min, max],
  unit,
  onSave,
}: {
  label: string
  value: number
  limits: readonly [number, number]
  unit: (n: number) => string
  onSave: (n: number) => void
}) {
  const [text, setText] = useState(String(value))
  const commit = () => {
    const n = Number(text.trim())
    if (Number.isInteger(n) && n >= min && n <= max) {
      if (n !== value) onSave(n)
    } else {
      setText(String(value))
    }
  }
  const shown = Number(text)
  return (
    <label className="flex items-center gap-2">
      <input
        type="text"
        inputMode="numeric"
        aria-label={`${label}, от ${min} до ${max}`}
        value={text}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className="mono h-8 w-14 rounded-sm border border-rule bg-transparent px-2 text-right text-mono outline-none focus-visible:border-ink focus-visible:outline-none"
      />
      <span className="text-ink-2">{unit(Number.isFinite(shown) ? shown : value)}</span>
    </label>
  )
}
