import { useState, type ReactNode } from 'react'
import { useCreating } from './useCreating'
import { ROLE_LABEL } from '@/domain/sharing'
import { useSessionStore } from '@/stores/sessionStore'
import { membersOf, roleIn, userById, usePeople, useSharingStore, type IncomingInvite } from '@/stores/sharingStore'
import { Avatar } from '@/ui/Avatar'
import { SpaceTree } from './ListsTree'

/** Lists and folders shared with me or by me, and invitations waiting for an answer. */
export function SharedSection() {
  const sharing = usePeople()
  const available = useSharingStore((s) => s.available)
  const incoming = useSharingStore((s) => s.incoming)
  const userId = useSessionStore((s) => s.currentUserId)
  const spaces = sharing.spaces.filter((s) => s.type === 'shared').sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())

  if (!available || (spaces.length === 0 && incoming.length === 0)) return null
  return (
    <section className="flex flex-col">
      <h2 className="mt-6 mb-1 flex h-6 items-center pl-5 text-mono text-ink-3">Общие</h2>
      {incoming.map((invite) => (
        <InviteRow key={invite.id} invite={invite} />
      ))}
      {spaces.map((space) => {
        const role = roleIn(sharing, space.id, userId)
        const owner = membersOf(sharing, space.id).find((m) => m.role === 'owner')
        const ownerUser = owner && owner.userId !== userId ? userById(sharing, owner.userId) : undefined
        const badge =
          ownerUser || role === 'viewer' ? (
            <>
              {ownerUser ? <Avatar user={ownerUser} size={16} /> : null}
              {role === 'viewer' ? <span className="mono shrink-0 text-mono-s font-normal text-ink-3">просмотр</span> : null}
            </>
          ) : undefined
        return <SharedSpace key={space.id} spaceId={space.id} role={role ?? 'viewer'} badge={badge} />
      })}
    </section>
  )
}

function SharedSpace({ spaceId, role, badge }: { spaceId: string; role: 'owner' | 'editor' | 'viewer'; badge: ReactNode }) {
  const { creating, setCreating, startCreate } = useCreating()
  return <SpaceTree spaceId={spaceId} role={role} badge={badge} creating={creating} setCreating={setCreating} startCreate={startCreate} />
}

/** An invitation waiting for an answer; also shown in the bell. */
export function InviteRow({ invite }: { invite: IncomingInvite }) {
  const { accept, decline } = useSharingStore.getState()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
    } catch (error) {
      console.error('Answering the invitation failed', error)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mx-2 mb-1 rounded-sm border border-rule p-2 text-ui">
      <p className="flex gap-2">
        <span aria-hidden className="mt-1.5 size-1.5 shrink-0 bg-accent" />
        <span>
          <span className="font-semibold">{invite.inviterName}</span> зовёт в «{invite.spaceName}»
        </span>
      </p>
      <p className="mt-0.5 pl-3.5 text-ink-2">{ROLE_LABEL[invite.role]}</p>
      {failed ? <p className="mt-1 font-medium">Не получилось. Проверьте сеть.</p> : null}
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => accept(invite.id))}
          className="h-7 rounded-sm border border-accent-ink bg-accent-ink px-2 font-medium text-paper disabled:opacity-40"
        >
          Принять
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => decline(invite.id))}
          className="hover-tint h-7 rounded-sm px-2 text-ink-2 disabled:opacity-40"
        >
          Отказаться
        </button>
      </div>
    </div>
  )
}
