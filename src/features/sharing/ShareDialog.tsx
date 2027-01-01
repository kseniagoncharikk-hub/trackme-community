import { useEffect, useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ROLE_LABEL, type InviteRole } from '@/domain/sharing'
import { useListsStore } from '@/stores/listsStore'
import { useSessionStore } from '@/stores/sessionStore'
import { membersOf, roleIn, userById, usePeople, useSharingStore, type InviteResult } from '@/stores/sharingStore'
import { Avatar } from '@/ui/Avatar'
import { Button } from '@/ui/Button'
import { Dialog } from '@/ui/Dialog'
import { Menu, MenuContent, MenuItem, MenuRadio, MenuSeparator, MenuTrigger } from '@/ui/Menu'

export interface ShareTarget {
  kind: 'list' | 'folder'
  id: string
  name: string
  /** Set when it is shared already. */
  spaceId?: string
}

const ROLES: readonly { value: InviteRole; label: string }[] = [
  { value: 'editor', label: ROLE_LABEL.editor },
  { value: 'viewer', label: ROLE_LABEL.viewer },
]

const inputClass =
  'h-8 w-full rounded-sm border border-rule bg-transparent px-2 outline-none placeholder:text-ink-3 focus-visible:border-ink focus-visible:outline-none'

const inviteLink = (token: string) => `${window.location.origin}/invite/${token}`

/** «Поделиться» for a personal list or folder, «Доступ» for a shared one. */
export function ShareDialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const people = usePeople()
  const outgoing = useSharingStore((s) => s.outgoing)
  const { share, invite, revoke, refreshInvites } = useSharingStore.getState()
  const userId = useSessionStore((s) => s.currentUserId)
  const [spaceId, setSpaceId] = useState(target.spaceId)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<InviteRole>('editor')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ email: string; outcome: InviteResult } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void refreshInvites({ force: true })
  }, [refreshInvites])

  const myRole = spaceId ? roleIn(people, spaceId, userId) : 'owner'
  const canInvite = myRole === 'owner' || myRole === 'editor'
  const members = spaceId ? membersOf(people, spaceId) : []
  const pending = spaceId ? outgoing.filter((i) => i.spaceId === spaceId) : []

  /** The open list and task may have moved with it: follow them to their new ids. */
  const followMoved = (ids: Map<string, string>) => {
    const listId = /^\/list\/([^/]+)$/.exec(pathname)?.[1]
    const params = new URLSearchParams(search)
    const taskId = params.get('task')
    const newTask = taskId ? ids.get(taskId) : undefined
    if (newTask) params.set('task', newTask)
    const newList = listId ? ids.get(listId) : undefined
    if (newList || newTask) {
      const query = params.toString()
      void navigate(`${newList ? `/list/${newList}` : pathname}${query ? `?${query}` : ''}`, { replace: true })
    }
  }
  const what = target.kind === 'list' ? 'Список' : 'Папка'

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const address = email.trim()
    if (!address || busy) return
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      let space = spaceId
      if (!space) {
        // The first invitation moves it into «Общие».
        const ids = await share(target.kind, target.id)
        const newId = ids.get(target.id)
        const { lists, folders } = useListsStore.getState()
        space = (target.kind === 'list' ? lists : folders).find((x) => x.id === newId)?.spaceId
        if (!space) throw new Error('The shared copy is missing')
        setSpaceId(space)
        followMoved(ids)
      }
      const outcome = await invite(space, address, role, target.name)
      setResult({ email: address, outcome })
      if (outcome.kind === 'sent') setEmail('')
    } catch (err) {
      console.error('Sharing failed', err)
      setError(navigator.onLine ? 'Не получилось. Попробуйте ещё раз.' : 'Нет сети. Делиться можно, только когда она есть.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={spaceId ? `Доступ к «${target.name}»` : `Поделиться «${target.name}»`}
      description={
        spaceId
          ? undefined
          : `${what} переедет в раздел «Общие» со всеми задачами. Видеть его будут только те, кого вы позовёте.`
      }
    >
      {canInvite ? (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-ui text-ink-2">Почта</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="anna@example.com"
              autoComplete="off"
              className={inputClass}
            />
          </label>
          <div role="radiogroup" aria-label="Права" className="flex flex-wrap gap-1">
            {ROLES.map((r) => (
              <button
                key={r.value}
                type="button"
                role="radio"
                aria-checked={role === r.value}
                onClick={() => setRole(r.value)}
                className={`h-7 rounded-sm px-2 text-ui ${role === r.value ? 'bg-ink text-paper' : 'hover-tint border border-rule text-ink-2'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <div>
            <Button type="submit" variant="solid" disabled={!email.trim() || busy}>
              {busy ? 'Отправляю…' : 'Позвать'}
            </Button>
          </div>
          {error ? (
            <p role="alert" className="font-medium">
              {error}
            </p>
          ) : null}
          {result ? <InviteOutcome email={result.email} outcome={result.outcome} /> : null}
        </form>
      ) : null}

      {members.length ? (
        <section className="mt-6">
          <h3 className="mb-1 text-ui font-semibold">Участники</h3>
          <ul className="border-t border-rule">
            {members.map((m) => {
              const user = userById(people, m.userId)
              const me = m.userId === userId
              return (
                <li key={m.userId} className="flex h-11 items-center gap-3 border-b border-rule">
                  <Avatar user={user} size={28} />
                  <span className="min-w-0 flex-1 truncate">
                    {user?.name ?? '…'}
                    {me ? <span className="text-ink-3"> · вы</span> : null}
                  </span>
                  {m.role === 'owner' ? (
                    <span className="text-ui text-ink-2">владелец</span>
                  ) : myRole === 'owner' && spaceId ? (
                    <MemberMenu spaceId={spaceId} userId={m.userId} role={m.role} name={user?.name ?? ''} />
                  ) : (
                    <span className="text-ui text-ink-2">{ROLE_LABEL[m.role]}</span>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      {pending.length ? (
        <section className="mt-6">
          <h3 className="mb-1 text-ui font-semibold">Ждут ответа</h3>
          <ul className="border-t border-rule">
            {pending.map((invite) => (
              <li key={invite.token} className="flex min-h-11 flex-wrap items-center gap-x-3 border-b border-rule py-1">
                <span className="min-w-0 flex-1 basis-40 truncate">{invite.email}</span>
                <span className="text-ui text-ink-2">{ROLE_LABEL[invite.role]}</span>
                <CopyLink token={invite.token} />
                {canInvite ? (
                  <button
                    type="button"
                    onClick={() => void revoke(invite.token)}
                    className="hover-tint rounded-sm px-1 text-ui text-ink-2"
                  >
                    Отозвать
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Dialog>
  )
}

function InviteOutcome({ email, outcome }: { email: string; outcome: InviteResult }) {
  if (outcome.kind === 'already-member') return <p className="text-ink-2">{email} уже здесь.</p>
  return (
    <div className="rounded-sm border border-rule p-3">
      <p>
        Приглашение для {email} готово. Отправьте ссылку в мессенджер: по ней можно войти или зарегистрироваться и сразу
        принять. Если у человека уже есть аккаунт TrackMe, приглашение появится и у него в разделе «Общие». Ссылка работает
        7 дней и только для этой почты.
      </p>
      <div className="mt-2">
        <CopyLink token={outcome.token} />
      </div>
    </div>
  )
}

function CopyLink({ token }: { token: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(inviteLink(token)).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        })
      }}
      className="hover-tint rounded-sm px-1 text-ui underline decoration-1 underline-offset-2"
    >
      {copied ? 'Скопировано' : 'Скопировать ссылку'}
    </button>
  )
}

function MemberMenu({ spaceId, userId, role, name }: { spaceId: string; userId: string; role: InviteRole; name: string }) {
  const { setRole, removeMember } = useSharingStore.getState()
  return (
    <Menu>
      <MenuTrigger className="hover-tint rounded-sm px-1 text-ui text-ink-2">{ROLE_LABEL[role]}</MenuTrigger>
      <MenuContent align="end">
        <MenuRadio value={role} options={ROLES} onChange={(r) => void setRole(spaceId, userId, r)} />
        <MenuSeparator />
        <MenuItem onSelect={() => void removeMember(spaceId, userId)}>Убрать {name ? `${name}` : 'доступ'}</MenuItem>
      </MenuContent>
    </Menu>
  )
}
