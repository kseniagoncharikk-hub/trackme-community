import { useRef, useState } from 'react'
import { todayKey } from '@/domain/date'
import { sound } from '@/lib/sound'
import { exportBackup, importBackup } from '@/stores/backup'
import { useSettingsStore } from '@/stores/settingsStore'
import { Button } from '@/ui/Button'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { PageHeader } from '@/ui/PageHeader'
import { AccountSection } from './AccountSection'
import { CalendarsSection } from './CalendarsSection'
import { PomodoroSection } from './PomodoroSection'
import { Row, Section } from './rows'

export function SettingsPage() {
  const settings = useSettingsStore((s) => s.settings)
  const update = useSettingsStore((s) => s.update)

  return (
    <>
      <PageHeader title="Настройки" />

      <AccountSection />

      <PomodoroSection />

      <CalendarsSection />

      <Section title="Звук">
        <Row label="Звук выполнения" hint="Короткий щелчок, когда задача отмечена выполненной.">
          <label className="flex cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={settings.soundEnabled}
              onChange={(e) => void update({ soundEnabled: e.target.checked })}
              className="size-3.5 cursor-pointer accent-ink"
            />
            {settings.soundEnabled ? 'Включён' : 'Выключен'}
          </label>
        </Row>
        <Row label="Громкость">
          <div className="flex flex-wrap items-center gap-4">
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              aria-label="Громкость"
              disabled={!settings.soundEnabled}
              value={Math.round(settings.soundVolume * 100)}
              onChange={(e) => void update({ soundVolume: Number(e.target.value) / 100 })}
              onPointerUp={() => sound.play('complete')}
              className="w-48 accent-ink disabled:opacity-40"
            />
            <span className="mono w-10 text-right text-mono text-ink-2">{Math.round(settings.soundVolume * 100)}%</span>
            <Button disabled={!settings.soundEnabled} onClick={() => sound.play('complete')}>
              Проверить
            </Button>
          </div>
        </Row>
      </Section>

      <Section title="Данные">
        <BackupRows />
      </Section>
    </>
  )
}

function BackupRows() {
  const fileInput = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ name: string; text: string } | null>(null)
  const [status, setStatus] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)

  const download = async () => {
    let json: string
    try {
      json = await exportBackup()
    } catch (error) {
      console.error('Backup export failed', error)
      setStatus({ kind: 'error', text: 'Не удалось собрать копию. Обновите страницу и попробуйте ещё раз.' })
      return
    }
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `trackme-${todayKey()}.json`
    a.click()
    URL.revokeObjectURL(url)
    setStatus({ kind: 'ok', text: `Копия сохранена: ${a.download}` })
  }

  const restore = async (text: string, name: string) => {
    try {
      const error = await importBackup(text)
      setStatus(
        error
          ? { kind: 'error', text: `Не удалось восстановить из ${name}. ${error}` }
          : { kind: 'ok', text: `Данные восстановлены из ${name}.` },
      )
    } catch (error) {
      console.error('Backup reload failed', error)
      setStatus({ kind: 'error', text: `Данные из ${name} записаны, но не загрузились. Обновите страницу.` })
    }
  }

  return (
    <>
      <Row label="Резервная копия" hint="Все задачи, списки, папки и теги одним JSON-файлом. Пригодится на всякий случай, даже со входом в аккаунт.">
        <Button onClick={() => void download()}>Скачать копию</Button>
      </Row>
      <Row label="Восстановление" hint="Заменяет все текущие данные содержимым файла.">
        <Button onClick={() => fileInput.current?.click()}>Восстановить из файла</Button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) setPending({ name: file.name, text: await file.text() })
          }}
        />
      </Row>
      {status ? (
        <p role={status.kind === 'error' ? 'alert' : 'status'} className={`mt-4 pl-4 ${status.kind === 'error' ? 'font-medium text-ink' : 'text-ink-2'}`}>
          {status.text}
        </p>
      ) : null}

      <ConfirmDialog
        open={pending !== null}
        title="Заменить данные содержимым файла?"
        description={`Все текущие задачи, списки, папки и теги будут удалены и заменены данными из ${pending?.name ?? ''}. Если не уверены, сначала скачайте копию.`}
        confirmLabel="Заменить данные"
        onOpenChange={(open) => !open && setPending(null)}
        onConfirm={() => {
          if (pending) void restore(pending.text, pending.name)
          setPending(null)
        }}
      />
    </>
  )
}
