import { useState, type FormEvent, type ReactNode } from 'react'
import { toDateKey } from '@/domain/date'
import { formatClock, formatDueDate } from '@/lib/formatDate'
import { pluralRu } from '@/lib/plural'
import { useAccountStore } from '@/stores/accountStore'
import { useCalendarsStore, type CalendarError } from '@/stores/calendarsStore'
import { Button } from '@/ui/Button'
import { Row, Section } from './rows'

const ERRORS: Record<CalendarError, string> = {
  'not-allowed': 'Это не ссылка на календарь Google, iCloud или Outlook. Нужен адрес в формате iCal, он заканчивается на .ics или начинается с webcal://.',
  'feed-gone': 'Календарь по этой ссылке больше не открывается: ссылку могли сбросить или закрыть доступ. Возьмите новую и добавьте календарь заново.',
  'not-calendar': 'По ссылке открывается не календарь. Проверьте, что скопирован именно адрес в формате iCal.',
  'too-large': 'Календарь слишком большой, больше 5 МБ.',
  unreachable: 'Сервис календаря не ответил. Попробуйте позже.',
  network: 'Нет связи с сервером. Проверьте интернет.',
  'signed-out': 'Нужно войти заново.',
  'bad-credentials':
    'Apple не пускает с этой почтой и паролем. Нужны почта Apple ID и пароль для приложений. Если пароль удалили на account.apple.com, создайте новый и подключите заново.',
  'bad-password': 'Это не пароль для приложений. Он выглядит так: abcd-efgh-ijkl-mnop. Основной пароль Apple ID сюда не подходит.',
  'not-configured': 'Сервер ещё не готов хранить пароли Apple: нужен ключ CALENDAR_SECRET_KEY, см. DEPLOY.md.',
  unknown: 'Не получилось. Попробуйте ещё раз.',
}

const inputClass =
  'h-8 w-full rounded-sm border border-rule bg-transparent px-2 outline-none placeholder:text-ink-3 focus-visible:border-ink focus-visible:outline-none'

const isGoogle = (host: string) => host === 'calendar.google.com'

/**
 * Other calendars, one fold per service: people open the one they use. Only with an account,
 * since the list and the downloads go through the server.
 */
export function CalendarsSection() {
  const available = useCalendarsStore((s) => s.available)
  const signedIn = useAccountStore((s) => s.account !== null && s.status !== 'signed-out')
  const all = useCalendarsStore((s) => s.calendars)
  const refreshing = useCalendarsStore((s) => s.refreshing)
  const refresh = useCalendarsStore((s) => s.refresh)

  // For a site published without api/calendar: connecting could only fail there.
  if (import.meta.env.VITE_CALENDARS === 'off') return null
  if (!available || !signedIn) return null

  const accounts = groupByAccount(all)
  const links = all.filter((c) => !c.subscription.account)
  const google = links.filter((c) => isGoogle(c.subscription.host))
  const others = links.filter((c) => !isGoogle(c.subscription.host))
  const count = (n: number) => `${n} ${pluralRu(n, ['календарь', 'календаря', 'календарей'])}`

  return (
    <Section title="Календари">
      <Fold
        title="Apple (iCloud)"
        status={accounts.length ? accounts.map((a) => `${a.login}, ${count(a.names.length)}`).join('; ') : 'не подключено'}
      >
        {accounts.map((a) => (
          <AccountRow key={a.id} account={a} />
        ))}
        {accounts.length ? null : <ConnectApple />}
      </Fold>
      <Fold title="Google" status={google.length ? count(google.length) : 'не подключено'}>
        <Subscriptions calendars={google} />
        <LinkForm
          label="Добавить календарь Google"
          hint="По секретной ссылке iCal. Название будет как в Google. Встречи видны в календаре TrackMe рядом с задачами, только просмотр."
          placeholder="https://calendar.google.com/…/basic.ics"
          help={
            <>
              На компьютере откройте Google Календарь, справа вверху «Настройки», слева выберите календарь, раздел «Интеграция
              календаря», поле «Секретный адрес в формате iCal». Ссылка открывает календарь целиком, никому её не пересылайте.
            </>
          }
        />
      </Fold>
      <Fold title="Другие по ссылке" status={others.length ? count(others.length) : 'Outlook и остальные'}>
        <Subscriptions calendars={others} />
        <LinkForm
          label="Добавить по ссылке"
          hint="Outlook и другие календари со ссылкой в формате iCal. Только просмотр."
          placeholder="https://outlook.live.com/…/calendar.ics"
          help={
            <>
              Ссылка в формате iCal заканчивается на .ics или начинается с webcal://. Календарь iCloud тоже можно добавить ссылкой, но
              тогда он станет открытым для всех, у кого она есть: удобнее подключить Apple выше.
            </>
          }
        />
      </Fold>
      {all.length ? (
        <Row label="Обновляются" hint="Сами, раз в 15 минут и когда открываете календарь.">
          <Button disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? 'Обновляю…' : 'Обновить сейчас'}
          </Button>
        </Row>
      ) : null}
    </Section>
  )
}

/** A service: a line with its state, opened to see and change what's connected. */
function Fold({ title, status, children }: { title: string; status: string; children: ReactNode }) {
  return (
    <details className="group border-b border-rule">
      <summary className="hover-tint flex min-h-11 cursor-pointer list-none items-center gap-3 py-3 pr-4 pl-4 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="w-2 text-ink-3 transition-transform duration-150 group-open:rotate-90">
          ›
        </span>
        <span>{title}</span>
        <span className="ml-auto truncate text-ui text-ink-2">{status}</span>
      </summary>
      <div className="border-t border-rule pl-5 [&>*:last-child]:border-b-0">{children}</div>
    </details>
  )
}

function Subscriptions({ calendars }: { calendars: { subscription: { id: string; name: string; host: string; error?: CalendarError; fetchedAt?: Date } }[] }) {
  const remove = useCalendarsStore((s) => s.remove)
  const [error, setError] = useState<CalendarError | null>(null)
  return (
    <>
      {calendars.map(({ subscription }) => (
        <Row
          key={subscription.id}
          label={subscription.name}
          hint={[subscription.host, subscription.error ? ERRORS[subscription.error] : fetched(subscription.fetchedAt)].filter(Boolean).join('. ')}
        >
          <Button onClick={() => void remove(subscription.id).then(setError)}>Отписаться</Button>
        </Row>
      ))}
      {error ? (
        <p role="alert" className="border-b border-rule py-3 pl-4 font-medium">
          {ERRORS[error]}
        </p>
      ) : null}
    </>
  )
}

function LinkForm({ label, hint, placeholder, help }: { label: string; hint: string; placeholder: string; help: ReactNode }) {
  const add = useCalendarsStore((s) => s.add)
  const [url, setUrl] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<CalendarError | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!url.trim() || adding) return
    setAdding(true)
    setError(null)
    // The calendar keeps its own name, the one it has in Google or Outlook.
    const failure = await add('', url)
    setAdding(false)
    setError(failure)
    if (!failure) setUrl('')
  }

  return (
    <Row label={label} hint={hint}>
      <form onSubmit={(e) => void submit(e)} className="flex w-full max-w-[480px] flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-ui text-ink-2">Ссылка в формате iCal</span>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            className={`${inputClass} mono text-mono`}
          />
        </label>
        {error ? (
          <p role="alert" className="font-medium">
            {ERRORS[error]}
          </p>
        ) : null}
        <div>
          <Button type="submit" variant="solid" disabled={!url.trim() || adding}>
            {adding ? 'Проверяю…' : 'Добавить'}
          </Button>
        </div>
        <details className="text-ui text-ink-2">
          <summary className="cursor-pointer underline decoration-1 underline-offset-2">Где взять ссылку</summary>
          <p className="mt-2">{help}</p>
        </details>
      </form>
    </Row>
  )
}

interface AccountGroup {
  id: string
  login: string
  names: string[]
  error?: CalendarError
  fetchedAt?: Date
}

/** Calendars of connected accounts, one entry per account. */
function groupByAccount(calendars: { subscription: { name: string; account?: { id: string; login: string }; error?: CalendarError; fetchedAt?: Date } }[]): AccountGroup[] {
  const groups = new Map<string, AccountGroup>()
  for (const { subscription: s } of calendars) {
    if (!s.account) continue
    const group = groups.get(s.account.id) ?? { id: s.account.id, login: s.account.login, names: [] }
    // A placeholder row named after the login stands for an account nothing came from yet.
    if (s.name !== s.account.login) group.names.push(s.name)
    group.error ??= s.error
    group.fetchedAt ??= s.fetchedAt
    groups.set(s.account.id, group)
  }
  return [...groups.values()]
}

function AccountRow({ account }: { account: AccountGroup }) {
  const removeAccount = useCalendarsStore((s) => s.removeAccount)
  const [error, setError] = useState<CalendarError | null>(null)
  const names = account.names.sort((a, b) => a.localeCompare(b, 'ru')).join(', ')
  const status = account.error ? ERRORS[account.error] : fetched(account.fetchedAt)
  return (
    <Row label={`Apple · ${account.login}`} hint={[names, status].filter(Boolean).join('. ')}>
      <Button onClick={() => void removeAccount(account.id).then(setError)}>Отключить</Button>
      {error ? (
        <p role="alert" className="w-full font-medium">
          {ERRORS[error]}
        </p>
      ) : null}
    </Row>
  )
}

/** Apple ID with an app-specific password: every iCloud calendar at once, none made public. */
function ConnectApple() {
  const connectICloud = useCalendarsStore((s) => s.connectICloud)
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<CalendarError | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!login.trim() || !password.trim() || busy) return
    setBusy(true)
    setError(null)
    const failure = await connectICloud(login, password)
    setBusy(false)
    setError(failure)
    if (!failure) setPassword('')
  }

  return (
    <Row
      label="Подключить"
      hint="Все календари Apple сразу: личные, семейные и те, которыми с вами поделились. Они не становятся открытыми."
    >
      <form onSubmit={(e) => void submit(e)} className="flex w-full max-w-[480px] flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-ui text-ink-2">Почта Apple ID</span>
          <input
            type="email"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            placeholder="name@icloud.com"
            autoComplete="username"
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ui text-ink-2">Пароль для приложений</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="abcd-efgh-ijkl-mnop"
            autoComplete="off"
            spellCheck={false}
            className={`${inputClass} mono text-mono`}
          />
        </label>
        {error ? (
          <p role="alert" className="font-medium">
            {ERRORS[error]}
          </p>
        ) : null}
        <div>
          <Button type="submit" variant="solid" disabled={!login.trim() || !password.trim() || busy}>
            {busy ? 'Проверяю…' : 'Подключить'}
          </Button>
        </div>
        <details className="text-ui text-ink-2" open>
          <summary className="cursor-pointer underline decoration-1 underline-offset-2">Как получить пароль для приложений</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Откройте account.apple.com и войдите.</li>
            <li>Раздел «Вход и безопасность» → «Пароли для приложений».</li>
            <li>Нажмите «+» или «Создать пароль», назовите его «TrackMe».</li>
            <li>Скопируйте пароль вида abcd-efgh-ijkl-mnop и вставьте сюда.</li>
          </ol>
          <p className="mt-2">
            Основной пароль Apple ID сюда не подходит. Пароль для приложений хранится на сервере только в зашифрованном виде и нужен,
            чтобы читать календари. Закрыть доступ можно в любой момент: удалите этот пароль на account.apple.com или нажмите здесь
            «Отключить».
          </p>
        </details>
      </form>
    </Row>
  )
}

function fetched(at: Date | undefined): string {
  if (!at) return 'ещё не загружался'
  const day = formatDueDate(toDateKey(at))
  return `обновлён ${day === 'сегодня' ? 'в' : `${day} в`} ${formatClock(at)}`
}
