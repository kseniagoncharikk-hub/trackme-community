import { useState, type FormEvent, type ReactNode } from 'react'
import { pluralRu } from '@/lib/plural'
import { useAccountStore, type AuthError } from '@/stores/accountStore'
import { Brand } from '@/ui/Brand'
import { Button } from '@/ui/Button'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { AUTH_ERRORS, MIN_PASSWORD } from './errors'
import { Turnstile } from './Turnstile'

const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim()
const terms = import.meta.env.VITE_TERMS_URL?.trim()
const privacy = import.meta.env.VITE_PRIVACY_URL?.trim()
const termsVersion = import.meta.env.VITE_TERMS_VERSION?.trim()
/** A build without its own terms asks for nothing. */
const asksTerms = !!(terms && privacy && termsVersion)
const tasksWord = (n: number) => pluralRu(n, ['задача', 'задачи', 'задач'])

/** In front of the app until this device is signed in: there is no use without an account. */
export function AuthScreen() {
  const account = useAccountStore((s) => s.account)
  const status = useAccountStore((s) => s.status)
  const pendingChoice = useAccountStore((s) => s.pendingChoice)
  const otherAccount = useAccountStore((s) => s.otherAccount)
  const recovery = useAccountStore((s) => s.recovery)
  const recoveryError = useAccountStore((s) => s.recoveryError)
  const passwordResetFor = useAccountStore((s) => s.passwordResetFor)

  return (
    <main className="h-full overflow-y-auto bg-paper px-4 pt-[calc(24px+env(safe-area-inset-top))] pb-[calc(48px+env(safe-area-inset-bottom))] md:px-12 md:pt-12">
      <div className="mx-auto max-w-[440px]">
        <div className="mb-12 text-[15px] leading-5 md:mb-16">
          <Brand />
        </div>
        {window.location.pathname.startsWith('/invite/') && !recovery && !pendingChoice && !otherAccount ? (
          <p className="mb-8 border-l-2 border-rule-strong pl-3">
            Вас пригласили в общий список TrackMe. Войдите или зарегистрируйтесь с той почтой, на которую пришло приглашение.
          </p>
        ) : null}
        {recovery ? (
          <NewPasswordForm email={recovery.email} />
        ) : pendingChoice ? (
          <DeviceChoice deviceTasks={pendingChoice.deviceTasks} />
        ) : otherAccount ? (
          <OtherAccount {...otherAccount} />
        ) : (
          <SignInForm
            email={account?.email ?? passwordResetFor ?? undefined}
            expired={!!account && status === 'signed-out'}
            linkError={recoveryError}
            justReset={passwordResetFor !== null}
          />
        )}
      </div>
    </main>
  )
}

function Panel({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section>
      <header className="border-b border-rule-strong pb-4">
        <h1 className="text-display-s md:text-display">{title}</h1>
      </header>
      <p className="mt-4 max-w-[44ch] text-ink-2">{hint}</p>
      <div className="mt-6">{children}</div>
    </section>
  )
}

type FormMode = 'in' | 'up' | 'reset' | 'confirm'

const TITLES: Record<FormMode, string> = { in: 'Вход', up: 'Регистрация', reset: 'Новый пароль', confirm: 'Подтвердите почту' }

const NEW_PASSWORD_HINT = `не меньше ${MIN_PASSWORD} символов`
// Some mail services open links ahead of the reader, so a used link often means a confirmed address.
const CONFIRM_FAILED =
  'Ссылка для подтверждения устарела или уже использована. Попробуйте войти: если почта ещё не подтверждена, предложим прислать новое письмо.'

function SignInForm({
  email: knownEmail,
  expired,
  linkError,
  justReset,
}: {
  email?: string
  expired: boolean
  linkError: AuthError | null
  justReset: boolean
}) {
  const signIn = useAccountStore((s) => s.signIn)
  const signUp = useAccountStore((s) => s.signUp)
  const resendConfirmation = useAccountStore((s) => s.resendConfirmation)
  const confirmation = useAccountStore((s) => s.confirmation)
  const requestPasswordReset = useAccountStore((s) => s.requestPasswordReset)
  const [mode, setMode] = useState<FormMode>(linkError ? 'reset' : 'in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState(knownEmail ?? '')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(linkError ? AUTH_ERRORS[linkError] : confirmation === 'failed' ? CONFIRM_FAILED : null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  /** The confirmation screen follows a sign-up, or a sign-in to an account not confirmed yet. */
  const [newAccount, setNewAccount] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [captchaToken, setCaptchaToken] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const waitingForCaptcha = !!sitekey && !captchaToken

  const switchTo = (next: FormMode) => {
    if (busy) return
    setMode(next)
    setCaptchaToken(undefined)
    setError(null)
    setSentTo(null)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || waitingForCaptcha) return
    if (mode === 'up' && password.length < MIN_PASSWORD) return setError(AUTH_ERRORS['weak-password'])
    setBusy(true)
    setError(null)
    setCaptchaToken(undefined)
    const result = mode === 'reset'
      ? await requestPasswordReset(email, captchaToken)
      : mode === 'confirm'
        ? await resendConfirmation(email, captchaToken)
        : mode === 'in'
          ? await signIn(email, password, captchaToken)
          : await signUp(email, password, name || 'Я', captchaToken, asksTerms ? termsVersion : undefined)
    // On success the app restarts into the account; on a choice the section switches by itself.
    if (result || mode === 'reset' || mode === 'confirm') {
      if (result === 'confirm-email') {
        setNewAccount(mode === 'up')
        setMode('confirm')
      } else if (result) setError(AUTH_ERRORS[result])
      else setSentTo(email.trim())
      // Tokens are single-use, even when the server rejects the request.
      setAttempt((value) => value + 1)
      setBusy(false)
    }
  }

  const hint = (() => {
    const to = email.trim()
    if (mode === 'reset') return 'Пришлём письмо со ссылкой. Она откроет трекер, и там можно задать новый пароль. Ссылку можно открыть на любом устройстве.'
    if (mode === 'confirm')
      return newAccount
        ? `Отправили письмо на ${to}. Перейдите по ссылке из него, потом войдите. Письма нет за пару минут — проверьте спам. Если этот адрес уже зарегистрирован, письма не будет: просто войдите.`
        : `Адрес ${to} ещё не подтверждён. Перейдите по ссылке из письма или запросите новое, потом войдите.`
    if (mode === 'up') return 'На почту придёт письмо со ссылкой. Перейдите по ней, чтобы подтвердить адрес.'
    if (justReset) return 'Пароль изменён. Войдите с новым паролем.'
    if (confirmation === 'done') return 'Почта подтверждена. Войдите со своим паролем.'
    if (expired) return 'Сервер просит войти заново. Задачи на устройстве целы и отправятся после входа.'
    return 'Войдите, чтобы открыть свои задачи. Они будут на всех устройствах, где вы вошли.'
  })()

  const label = expired && mode === 'in' ? 'Войдите снова' : TITLES[mode]

  return (
    <Panel title={label} hint={hint}>
      <form onSubmit={(e) => void submit(e)} className="flex w-full flex-col gap-3">
        {mode === 'up' ? (
          <Field label="Имя" value={name} onChange={setName} autoComplete="name" placeholder="Как вас называть" />
        ) : null}
        {mode !== 'confirm' ? (
          <Field label="Почта" type="email" value={email} onChange={setEmail} autoComplete="email" required />
        ) : null}
        {mode === 'in' || mode === 'up' ? (
          <Field
            label="Пароль"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            placeholder={mode === 'up' ? NEW_PASSWORD_HINT : undefined}
            required
          />
        ) : null}
        {sitekey && !busy ? (
          <Turnstile key={`${mode}-${attempt}`} sitekey={sitekey} onToken={setCaptchaToken} />
        ) : null}
        {error ? (
          <p role="alert" className="text-ui font-medium">
            {error}
          </p>
        ) : null}
        {sentTo ? (
          <p role="status" className="text-ui">
            {mode === 'confirm'
              ? 'Отправили ещё раз. Работает только ссылка из последнего письма.'
              : `Если ${sentTo} зарегистрирован, письмо уже в пути. Откройте ссылку из него. Письма нет за пару минут — проверьте спам.`}
          </p>
        ) : null}
        {mode === 'up' && asksTerms ? (
          <label className="flex cursor-pointer items-start gap-2 text-ui text-ink-2">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              required
              className="mt-[3px] size-3.5 shrink-0 cursor-pointer accent-ink"
            />
            <span>
              Мне есть 18 лет. Я принимаю <LegalLink href={terms}>пользовательское соглашение</LegalLink> и подтверждаю
              ознакомление с <LegalLink href={privacy}>политикой конфиденциальности</LegalLink>.
            </span>
          </label>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" variant="solid" disabled={busy || waitingForCaptcha}>
            {busy ? 'Минутку…' : mode === 'in' ? 'Войти' : mode === 'up' ? 'Зарегистрироваться' : mode === 'confirm' || sentTo ? 'Прислать ещё раз' : 'Прислать ссылку'}
          </Button>
          {mode === 'in' ? <TextButton onClick={() => switchTo('reset')}>Забыли пароль?</TextButton> : null}
          {mode === 'confirm' ? <TextButton onClick={() => switchTo('in')}>Ко входу</TextButton> : null}
          {mode === 'reset' ? <TextButton onClick={() => switchTo('in')}>Вспомнили? Вход</TextButton> : null}
        </div>
        {!expired && (mode === 'in' || mode === 'up') ? (
          <div>
            <TextButton onClick={() => switchTo(mode === 'in' ? 'up' : 'in')}>
              {mode === 'in' ? 'Нет аккаунта? Регистрация' : 'Уже есть аккаунт? Вход'}
            </TextButton>
          </div>
        ) : null}
      </form>
    </Panel>
  )
}

function NewPasswordForm({ email }: { email: string }) {
  const setNewPassword = useAccountStore((s) => s.setNewPassword)
  const cancelRecovery = useAccountStore((s) => s.cancelRecovery)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (password.length < MIN_PASSWORD) return setError(AUTH_ERRORS['weak-password'])
    setBusy(true)
    setError(null)
    const result = await setNewPassword(password)
    // On success the app restarts into the account, or asks about this device's tasks.
    if (result) {
      setError(AUTH_ERRORS[result])
      setBusy(false)
    }
  }

  return (
    <Panel title="Новый пароль" hint={`Для аккаунта ${email}. Проверьте, что адрес ваш: после сохранения войдите с новым паролем.`}>
      <form onSubmit={(e) => void submit(e)} className="flex w-full flex-col gap-3">
        {/* Lets password managers file the new password under the right account. */}
        <input type="email" value={email} autoComplete="username" readOnly hidden />
        <Field
          label="Пароль"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          placeholder={NEW_PASSWORD_HINT}
          required
        />
        {error ? (
          <p role="alert" className="text-ui font-medium">
            {error}
          </p>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" variant="solid" disabled={busy}>
            {busy ? 'Минутку…' : 'Сохранить'}
          </Button>
          <TextButton onClick={() => void cancelRecovery()}>Это не мой адрес, ко входу</TextButton>
        </div>
      </form>
    </Panel>
  )
}

function LegalLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="underline decoration-1 underline-offset-2">
      {children}
    </a>
  )
}

function TextButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" onClick={onClick} className="text-ui underline decoration-1 underline-offset-2">
      {children}
    </button>
  )
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  ...rest
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type?: string
  autoComplete?: string
  placeholder?: string
  required?: boolean
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-ui text-ink-2">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-full rounded-sm border border-rule bg-transparent px-2 outline-none placeholder:text-ink-3 focus-visible:border-ink focus-visible:outline-none"
        {...rest}
      />
    </label>
  )
}

function DeviceChoice({ deviceTasks }: { deviceTasks: number }) {
  const resolve = useAccountStore((s) => s.resolveDeviceData)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDrop, setConfirmDrop] = useState(false)

  const choose = async (keep: boolean) => {
    setBusy(true)
    setError(null)
    const result = await resolve(keep)
    // On success the app restarts; otherwise let the user try again.
    if (result) {
      setError(AUTH_ERRORS[result])
      setBusy(false)
    }
  }

  // The device may have only lists or tags, without a single task.
  const what = deviceTasks > 0 ? `${deviceTasks} ${tasksWord(deviceTasks)}` : 'свои списки или теги'

  return (
    <Panel
      title="Задачи на устройстве"
      hint={`Вы вошли. Здесь уже есть ${what}, которых нет в аккаунте. «Входящие» и одноимённые теги сольются с аккаунтом.`}
    >
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button variant="solid" disabled={busy} onClick={() => void choose(true)}>
            Добавить в аккаунт
          </Button>
          <Button disabled={busy} onClick={() => setConfirmDrop(true)}>
            Оставить только аккаунт
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-ui font-medium">
            {error}
          </p>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmDrop}
        title="Удалить данные этого устройства?"
        description={`С этого устройства удалятся ${deviceTasks > 0 ? what : 'его списки, папки и теги'}, останется только аккаунт. Если сомневаетесь, сначала добавьте их в аккаунт: удалить лишнее можно потом.`}
        confirmLabel="Удалить и оставить аккаунт"
        onOpenChange={setConfirmDrop}
        onConfirm={() => void choose(false)}
      />
    </Panel>
  )
}

/** The device holds someone else's account with unsent changes: they are theirs, so only dropped or left. */
function OtherAccount({ email, unsent }: { email: string; unsent: number }) {
  const resolve = useAccountStore((s) => s.resolveDeviceData)
  const cancel = useAccountStore((s) => s.cancelSignIn)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDrop, setConfirmDrop] = useState(false)

  const drop = async () => {
    setBusy(true)
    setError(null)
    const result = await resolve(false)
    // On success the app restarts; otherwise let the user try again.
    if (result) {
      setError(AUTH_ERRORS[result])
      setBusy(false)
    }
  }

  return (
    <Panel
      title="Другой аккаунт"
      hint={`На этом устройстве остались данные аккаунта ${email}. Не отправлено изменений: ${unsent}. Чтобы сохранить их, вернитесь и войдите в ${email}.`}
    >
      <div className="flex flex-wrap gap-2">
        <Button variant="solid" disabled={busy} onClick={() => void cancel()}>
          Вернуться ко входу
        </Button>
        <Button disabled={busy} onClick={() => setConfirmDrop(true)}>
          Удалить и войти
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-ui font-medium">
          {error}
        </p>
      ) : null}
      <ConfirmDialog
        open={confirmDrop}
        title="Удалить данные другого аккаунта?"
        description={`Неотправленные изменения ${email} пропадут навсегда. Всё, что уже синхронизировано, останется в том аккаунте.`}
        confirmLabel="Удалить и войти"
        onOpenChange={setConfirmDrop}
        onConfirm={() => void drop()}
      />
    </Panel>
  )
}
