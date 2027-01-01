import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate } from 'react-router'
import {
  CATEGORY_LABEL,
  DEVICE_LABEL,
  feedbackCsv,
  labelOf,
  PRIORITIES,
  STATUSES,
  type Feedback,
  type FeedbackFilter,
  type FeedbackTriage,
} from '@/domain/feedback'
import { todayKey } from '@/domain/date'
import { formatMoment } from '@/lib/formatDate'
import { useFeedbackStore } from '@/stores/feedbackStore'
import { repositories } from '@/stores/repositories'
import { Button } from '@/ui/Button'
import { Choice } from '@/ui/Choice'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { Menu, MenuContent, MenuRadio, MenuTrigger } from '@/ui/Menu'
import { PageHeader } from '@/ui/PageHeader'

const PAGE = 50
const EXPORT_PAGE = 200

const CATEGORY_FILTER: readonly { value: FeedbackFilter['category']; label: string }[] = [
  { value: 'any', label: 'все' },
  { value: 'bug', label: 'баги' },
  { value: 'idea', label: 'идеи' },
  { value: 'impression', label: 'впечатления' },
]
const STATUS_FILTER: readonly { value: FeedbackFilter['status']; label: string }[] = [
  { value: 'any', label: 'все' },
  ...STATUSES.map((s) => ({ value: s.value, label: s.label.toLowerCase() })),
]

/** Only the product owner gets here; the server checks that again on every request. */
export function FeedbackPage() {
  const owner = useFeedbackStore((s) => s.owner)
  const loaded = useFeedbackStore((s) => s.loaded)
  if (owner) return <Inbox />
  return loaded ? <Navigate to="/smart/inbox" replace /> : null
}

function Inbox() {
  const newCount = useFeedbackStore((s) => s.newCount)
  const [filter, setFilter] = useState<FeedbackFilter>({ category: 'any', status: 'any' })
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const download = async () => {
    setExporting(true)
    setError(null)
    try {
      const items: Feedback[] = []
      for (;;) {
        const page = (await repositories.feedback?.listFeedback(filter, items.at(-1)?.number ?? null, EXPORT_PAGE)) ?? []
        items.push(...page)
        if (page.length < EXPORT_PAGE) break
      }
      const url = URL.createObjectURL(new Blob([feedbackCsv(items)], { type: 'text/csv' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `trackme-feedback-${todayKey()}.csv`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (err) {
      console.error('Exporting feedback failed', err)
      setError('Не удалось выгрузить. Попробуйте ещё раз.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Обращения"
        meta={[`новых: ${newCount}`]}
        aside={
          <Button disabled={exporting} onClick={() => void download()}>
            {exporting ? 'Выгружаю…' : 'Скачать CSV'}
          </Button>
        }
      />
      <div className="flex flex-wrap gap-x-8 gap-y-3 border-b border-rule py-4 text-ui">
        <Choice label="Категория" value={filter.category} options={CATEGORY_FILTER} onChange={(category) => setFilter({ ...filter, category })} />
        <Choice label="Статус" value={filter.status} options={STATUS_FILTER} onChange={(status) => setFilter({ ...filter, status })} />
      </div>
      {error ? (
        <p role="alert" className="border-b border-rule py-3 font-medium">
          {error}
        </p>
      ) : null}
      {/* A new filter is a new list: nothing of the previous one may arrive late into it. */}
      <FeedbackList key={`${filter.category}:${filter.status}`} filter={filter} />
    </>
  )
}

function FeedbackList({ filter }: { filter: FeedbackFilter }) {
  const [items, setItems] = useState<Feedback[] | null>(null)
  const [more, setMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const refreshCount = useFeedbackStore((s) => s.refresh)
  const revision = useFeedbackStore((s) => s.revision)
  /** Only the latest request counts: an older answer must not replace a newer one. */
  const request = useRef(0)

  const load = async (before: number | null, limit = PAGE) => {
    const current = ++request.current
    setFailed(false)
    try {
      const page = (await repositories.feedback?.listFeedback(filter, before, limit)) ?? []
      if (current !== request.current) return
      setItems((old) => (before === null ? page : [...(old ?? []), ...page]))
      setMore(page.length === limit)
    } catch (error) {
      console.error('Loading feedback failed', error)
      if (current !== request.current) return
      setFailed(true)
    }
  }

  /** From the top, as many as are on the screen. */
  const loadShown = () => load(null, Math.min(200, Math.max(PAGE, items?.length ?? 0)))

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first page, and again when something new came
    void loadShown()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remounted for every filter
  }, [revision])

  /** Repeats change other rows too, so everything shown is read again. */
  const reload = async () => {
    await Promise.all([loadShown(), refreshCount({ force: true })])
  }

  return (
    <>
      {items?.length === 0 ? <p className="py-6 text-ink-2">Здесь пусто.</p> : null}
      <ul>
        {items?.map((item) => (
          <FeedbackRow key={item.id} item={item} open={openId === item.id} onToggle={() => setOpenId(openId === item.id ? null : item.id)} onChanged={reload} />
        ))}
      </ul>
      {failed ? (
        <div role="alert" className="flex items-center gap-4 py-4">
          <span className="font-medium">Не удалось загрузить обращения.</span>
          <Button onClick={() => void load(items?.at(-1)?.number ?? null)}>Ещё раз</Button>
        </div>
      ) : more ? (
        <Button className="mt-4" onClick={() => void load(items?.at(-1)?.number ?? null)}>
          Показать ещё
        </Button>
      ) : null}
    </>
  )
}

function FeedbackRow({ item, open, onToggle, onChanged }: { item: Feedback; open: boolean; onToggle: () => void; onChanged: () => Promise<void> }) {
  return (
    <li className="border-b border-rule">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="hover-tint grid w-full grid-cols-[6px_minmax(0,1fr)] gap-x-3 py-3 text-left md:grid-cols-[6px_minmax(0,1fr)_auto]"
      >
        <span aria-hidden className={`mt-[7px] size-1.5 ${item.status === 'new' ? 'bg-accent' : ''}`} />
        <span className={open ? 'min-w-0 font-semibold' : 'min-w-0 truncate'}>{open ? CATEGORY_LABEL[item.category] : item.text}</span>
        <span className="mono col-start-2 mt-1 flex flex-wrap gap-x-3 text-mono text-ink-2 md:col-start-3 md:mt-0.5">
          <span>№ {item.number}</span>
          {open ? null : <span>{CATEGORY_LABEL[item.category].toLowerCase()}</span>}
          <span>{labelOf(STATUSES, item.status).toLowerCase()}</span>
          {item.priority ? <span className={item.priority === 3 ? 'text-accent-ink' : ''}>{labelOf(PRIORITIES, item.priority).toLowerCase()}</span> : null}
          {item.duplicateOf ? <span>повтор № {item.duplicateOf}</span> : null}
          {item.duplicates ? <span>+{item.duplicates}</span> : null}
          {item.hasScreenshot ? <span>скриншот</span> : null}
          <span>{formatMoment(item.createdAt)}</span>
        </span>
      </button>
      {open ? <Details item={item} onChanged={onChanged} /> : null}
    </li>
  )
}

function Details({ item, onChanged }: { item: Feedback; onChanged: () => Promise<void> }) {
  const [note, setNote] = useState(item.note)
  /** What was chosen last: the list may not have been read again yet when the next change comes. */
  const latest = useRef<FeedbackTriage>({ status: item.status, priority: item.priority, note: item.note, duplicateOf: item.duplicateOf })
  const [status, setStatus] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [deleting, setDeleting] = useState(false)

  const run = async (work: () => Promise<void> | undefined, failure: string, success: string) => {
    setStatus(null)
    const before = latest.current
    try {
      await work()
      setStatus({ kind: 'ok', text: success })
    } catch (error) {
      console.error('Changing feedback failed', error)
      latest.current = before
      setStatus({ kind: 'error', text: failure })
      return
    }
    await onChanged()
  }

  const save = (patch: Partial<FeedbackTriage>) => {
    return run(
      () => {
        latest.current = { ...latest.current, ...patch }
        return repositories.feedback?.updateFeedback(item.id, latest.current)
      },
      patch.duplicateOf ? `Не получилось отметить повтор. Проверьте номер: ${patch.duplicateOf}.` : 'Не удалось сохранить. Попробуйте ещё раз.',
      'Сохранено',
    )
  }

  return (
    <div className="pb-6 pl-[18px] animate-[fade-in_150ms_ease-out]">
      <p className="max-w-[72ch] leading-6 break-words whitespace-pre-wrap">{item.text}</p>
      {item.hasScreenshot ? <ScreenshotView id={item.id} /> : null}
      <dl className="mt-4 max-w-[560px] border-t border-rule">
        <Field label="Автор">
          <span className="break-words">
            {item.authorName} <span className="mono text-mono text-ink-2">{item.authorEmail}</span>
          </span>
        </Field>
        <Field label="Откуда">
          {DEVICE_LABEL[item.device]}, {item.browser}, версия {item.appVersion}
        </Field>
        <Field label="Статус">
          <Picker label="Статус" value={item.status} options={STATUSES} onChange={(next) => void save({ status: next })} />
        </Field>
        <Field label="Приоритет">
          <Picker
            label="Приоритет"
            value={String(item.priority)}
            options={PRIORITIES.map((p) => ({ value: String(p.value), label: p.label }))}
            onChange={(next) => void save({ priority: Number(next) as Feedback['priority'] })}
          />
        </Field>
        <Field label="Повтор №">
          {/* The server may answer with another number: the original of the one typed. */}
          <OriginalInput key={item.duplicateOf} value={item.duplicateOf} onSave={(duplicateOf) => void save({ duplicateOf })} />
        </Field>
      </dl>
      <textarea
        value={note}
        maxLength={4000}
        aria-label="Внутренний комментарий"
        placeholder="Внутренний комментарий, автор его не увидит"
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== item.note && void save({ note })}
        className="field-sizing-content mt-4 min-h-[64px] w-full max-w-[560px] resize-none rounded-sm border border-rule bg-transparent px-2 py-1.5 outline-none placeholder:text-ink-3 focus-visible:border-ink focus-visible:outline-none"
      />
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <Button onClick={() => setDeleting(true)}>Удалить</Button>
        <span role={status?.kind === 'error' ? 'alert' : 'status'} className={status?.kind === 'error' ? 'font-medium' : 'text-ui text-ink-2'}>
          {status?.text}
        </span>
      </div>
      <ConfirmDialog
        open={deleting}
        title={`Удалить обращение № ${item.number}?`}
        description="Текст, скриншот и комментарий удалятся с сервера. Вернуть их будет нельзя."
        confirmLabel="Удалить"
        onOpenChange={setDeleting}
        onConfirm={() => void run(() => repositories.feedback?.deleteFeedback(item.id), 'Не удалось удалить. Попробуйте ещё раз.', 'Удалено')}
      />
    </div>
  )
}

function OriginalInput({ value, onSave }: { value: number | null; onSave: (value: number | null) => void }) {
  const [text, setText] = useState(value?.toString() ?? '')
  return (
    <input
      value={text}
      inputMode="numeric"
      maxLength={9}
      aria-label="Номер исходного обращения"
      placeholder="нет"
      onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
      onBlur={() => {
        const next = text ? Number(text) : null
        if (next !== value) onSave(next)
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      className="mono -ml-1 h-7 w-24 rounded-sm bg-transparent px-1 text-mono outline-none placeholder:text-ink-3 focus-visible:outline-none"
    />
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-[38px] grid-cols-[104px_minmax(0,1fr)] items-center border-b border-rule py-1">
      <dt className="text-ui text-ink-2">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  )
}

function Picker<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <Menu>
      <MenuTrigger aria-label={`${label}: ${labelOf(options, value)}`} className="hover-tint -ml-1 h-7 rounded-sm px-1">
        {labelOf(options, value)}
      </MenuTrigger>
      <MenuContent>
        <MenuRadio value={value} options={options} onChange={onChange} />
      </MenuContent>
    </Menu>
  )
}

/** Fetched only when asked for: pictures are the heavy part, and may show something private. */
function ScreenshotView({ id }: { id: string }) {
  const [state, setState] = useState<'idle' | 'loading' | 'failed' | { url: string }>('idle')

  const show = async () => {
    setState('loading')
    try {
      const base64 = await repositories.feedback?.feedbackScreenshot(id)
      setState(base64 ? { url: `data:image/jpeg;base64,${base64}` } : 'failed')
    } catch (error) {
      console.error('Loading the screenshot failed', error)
      setState('failed')
    }
  }

  if (typeof state === 'object') return <img src={state.url} alt="Скриншот из обращения" className="mt-4 max-h-[70vh] max-w-full rounded-sm border border-rule" />
  return (
    <div className="mt-4 flex items-center gap-4">
      <Button disabled={state === 'loading'} onClick={() => void show()}>
        {state === 'loading' ? 'Загружаю…' : 'Показать скриншот'}
      </Button>
      {state === 'failed' ? (
        <span role="alert" className="font-medium">
          Не удалось загрузить.
        </span>
      ) : null}
    </div>
  )
}
