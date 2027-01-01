import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ROLE_LABEL } from '@/domain/sharing'
import { useSharingStore, type LinkInvite } from '@/stores/sharingStore'
import { Button } from '@/ui/Button'
import { PageHeader } from '@/ui/PageHeader'

type Found = { kind: 'loading' } | { kind: 'found'; invite: LinkInvite } | { kind: 'missing' } | { kind: 'failed' }

/** Where an invitation link leads once signed in. */
export function InvitePage() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const [found, setFound] = useState<Found>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    useSharingStore
      .getState()
      .inviteByLink(token)
      .then(
        (invite) => live && setFound(invite ? { kind: 'found', invite } : { kind: 'missing' }),
        (error: unknown) => {
          console.error('Loading the invitation failed', error)
          if (live) setFound({ kind: 'failed' })
        },
      )
    return () => {
      live = false
    }
  }, [token])

  const accept = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await useSharingStore.getState().acceptLink(token)
      void navigate('/smart/inbox', { replace: true })
    } catch (error) {
      console.error('Accepting the invitation failed', error)
      setFailed(true)
      setBusy(false)
    }
  }

  if (found.kind !== 'found') {
    const text = {
      loading: 'Загружаю приглашение…',
      missing:
        'Приглашение не найдено. Оно могло устареть (ссылка работает 7 дней), его уже приняли, или оно отправлено на другую почту — тогда войдите с ней.',
      failed: 'Не получилось загрузить приглашение. Проверьте сеть и откройте ссылку ещё раз.',
    }[found.kind]
    return (
      <>
        <PageHeader title="Приглашение" />
        <p className="mt-6 max-w-[52ch] text-ink-2">{text}</p>
      </>
    )
  }

  const { invite } = found
  return (
    <>
      <PageHeader title={`«${invite.spaceName}»`} />
      <p className="mt-6 max-w-[52ch]">
        <span className="font-semibold">{invite.inviterName}</span> зовёт вас в «{invite.spaceName}». Права:{' '}
        {ROLE_LABEL[invite.role].toLowerCase()}.
      </p>
      {failed ? (
        <p role="alert" className="mt-3 font-medium">
          Не получилось. Проверьте сеть и попробуйте ещё раз.
        </p>
      ) : null}
      <div className="mt-6 flex gap-2">
        <Button variant="solid" disabled={busy} onClick={() => void accept()}>
          Принять
        </Button>
        <Button disabled={busy} onClick={() => void navigate('/smart/inbox', { replace: true })}>
          Не сейчас
        </Button>
      </div>
    </>
  )
}
