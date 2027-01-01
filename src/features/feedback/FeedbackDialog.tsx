import { useRef, useState, type FormEvent } from 'react'
import { CATEGORIES, describeDevice, FEEDBACK_TEXT_MAX, type FeedbackCategory } from '@/domain/feedback'
import { screenshotFromFile, type Screenshot } from '@/lib/screenshot'
import { useFeedbackStore, type FeedbackError } from '@/stores/feedbackStore'
import { Button } from '@/ui/Button'
import { Choice } from '@/ui/Choice'
import { Dialog } from '@/ui/Dialog'

const PLACEHOLDER: Record<FeedbackCategory, string> = {
  bug: 'Что произошло и как это повторить',
  idea: 'Чего не хватает и зачем',
  impression: 'Что нравится, а что мешает',
}

const ERRORS: Record<FeedbackError, string> = {
  'rate-limit': 'Слишком много сообщений подряд. Текст останется здесь, попробуйте через час.',
  'signed-out': 'Нужно войти заново.',
  network: 'Нет сети. Текст останется здесь, попробуйте ещё раз.',
  unknown: 'Не получилось отправить. Текст останется здесь, попробуйте ещё раз.',
}

/** Stays mounted while closed, so a half-written message survives an accidental click outside. */
export function FeedbackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const send = useFeedbackStore((s) => s.send)
  const fileInput = useRef<HTMLInputElement>(null)
  const [id, setId] = useState(() => crypto.randomUUID())
  const [category, setCategory] = useState<FeedbackCategory>()
  const [text, setText] = useState('')
  const [screenshot, setScreenshot] = useState<Screenshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ screenshotKept: boolean } | null>(null)

  const close = () => {
    onClose()
    setSent(null)
    setError(null)
  }

  const attach = async (file: Blob | null | undefined) => {
    if (!file) return
    setError(null)
    try {
      setScreenshot(await screenshotFromFile(file))
    } catch (err) {
      console.error('Reading the screenshot failed', err)
      setError('Не удалось прочитать картинку. Подойдёт PNG, JPEG или WebP.')
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!category || !text.trim() || busy) return
    setBusy(true)
    setError(null)
    const outcome = await send({
      id,
      category,
      text: text.trim(),
      appVersion: import.meta.env.VITE_APP_VERSION,
      ...describeDevice(navigator.userAgent, navigator.maxTouchPoints),
      ...(screenshot ? { screenshot: screenshot.base64 } : {}),
    })
    setBusy(false)
    if (!outcome.ok) {
      setError(ERRORS[outcome.error])
      return
    }
    setSent(outcome)
    setId(crypto.randomUUID())
    setCategory(undefined)
    setText('')
    setScreenshot(null)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()} title={sent ? 'Спасибо! Так TrackMe становится лучше' : 'Давай сделаем TrackMe лучше'}>
      {sent ? (
        <div role="status">
          <span className="sr-only">Спасибо! Так TrackMe становится лучше.</span>
          <span aria-hidden className="block h-0.5 w-12 origin-left bg-accent animate-[grow-x_400ms_cubic-bezier(0,0,0.2,1)]" />
          {sent.screenshotKept ? null : <p className="mt-4 text-ink-2">Текст сохранён, а для скриншота сейчас нет места.</p>}
          <Button className="mt-5" autoFocus onClick={close}>
            Закрыть
          </Button>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <div className="text-ui">
            <Choice label="О чём" value={category} options={CATEGORIES} onChange={setCategory} />
          </div>
          <textarea
            value={text}
            maxLength={FEEDBACK_TEXT_MAX}
            aria-label="Сообщение"
            placeholder={category ? PLACEHOLDER[category] : 'Можно коротко'}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const image = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
              if (!image) return
              e.preventDefault()
              void attach(image)
            }}
            className="field-sizing-content max-h-[32vh] min-h-[112px] w-full resize-none rounded-sm border border-rule bg-transparent px-2 py-1.5 outline-none placeholder:text-ink-3 focus-visible:border-ink focus-visible:outline-none"
          />
          <div className="flex min-h-10 items-center gap-3 text-ui">
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                // The same file can be chosen again after removing it.
                e.target.value = ''
                void attach(file)
              }}
            />
            {screenshot ? (
              <>
                <img src={screenshot.url} alt="Скриншот" className="size-10 rounded-sm border border-rule object-cover animate-[fade-in_150ms_ease-out]" />
                <span className="text-ink-2">Скриншот приложен</span>
                <button type="button" onClick={() => setScreenshot(null)} className="hover-tint rounded-sm px-1 py-1 underline decoration-1 underline-offset-2">
                  Убрать
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="hover-tint -ml-1 rounded-sm px-1 py-1 underline decoration-1 underline-offset-2"
              >
                Прикрепить скриншот
              </button>
            )}
          </div>
          {error ? (
            <p role="alert" className="font-medium">
              {error}
            </p>
          ) : null}
          <div className="flex flex-col gap-4 border-t border-rule pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-[42ch] text-ui text-ink-2">
              Вместе с текстом уйдут версия приложения, тип устройства и браузер. Задачи и списки мы не прикладываем
              {screenshot ? ', но проверьте, что на скриншоте нет личного' : ''}.
            </p>
            <Button type="submit" variant="solid" disabled={!category || !text.trim() || busy} className="shrink-0 self-start sm:self-auto">
              {busy ? 'Отправляю…' : 'Отправить'}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
