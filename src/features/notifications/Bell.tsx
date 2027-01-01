import { useState } from 'react'
import { useNavigate } from 'react-router'
import { InviteRow } from '@/features/shell/SharedSection'
import { formatMoment } from '@/lib/formatDate'
import { pluralRu } from '@/lib/plural'
import { useAccountStore } from '@/stores/accountStore'
import { unreadCount, useNotificationsStore, type AppNotification } from '@/stores/notificationsStore'
import { userById, usePeople, useSharingStore } from '@/stores/sharingStore'
import { useTasksStore } from '@/stores/tasksStore'
import { Avatar } from '@/ui/Avatar'
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/Popover'

/** Assignments, mentions and comments on my tasks, plus invitations. Lives next to the TrackMe title. */
export function Bell({ className = '' }: { className?: string }) {
  const available = useSharingStore((s) => s.available)
  const incoming = useSharingStore((s) => s.incoming)
  const items = useNotificationsStore((s) => s.items)
  const unread = useNotificationsStore(unreadCount) + incoming.length
  const { refresh, read } = useNotificationsStore.getState()
  const [open, setOpen] = useState(false)

  if (!available) return null
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) void refresh({ force: true })
      }}
    >
      <PopoverTrigger
        aria-label={unread ? `Уведомления: ${unread} ${pluralRu(unread, ['новое', 'новых', 'новых'])}` : 'Уведомления'}
        className={`hover-tint flex items-center gap-1 rounded-sm px-1 ${className}`}
      >
        <span className="relative flex">
          <BellIcon />
          {unread ? <span aria-hidden className="absolute -top-px -right-px size-1.5 bg-accent" /> : null}
        </span>
        {unread ? <span className="mono text-mono text-accent-ink">{unread}</span> : null}
      </PopoverTrigger>
      <PopoverContent className="flex max-h-[min(560px,70vh)] w-[min(360px,calc(100vw-32px))] flex-col">
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-rule px-3">
            <h2 className="font-semibold">Уведомления</h2>
            {items.some((n) => !n.read) ? (
              <button
                type="button"
                onClick={() => void read('all')}
                className="hover-tint rounded-sm px-1 text-ink-2 underline decoration-1 underline-offset-2"
              >
                Прочитать все
              </button>
            ) : null}
          </div>
          <div className="overflow-y-auto">
            {incoming.length ? (
              <div className="pt-2">
                {incoming.map((invite) => (
                  <InviteRow key={invite.id} invite={invite} />
                ))}
              </div>
            ) : null}
            {items.length ? (
              <ul>
                {items.map((n) => (
                  <NotificationRow key={n.id} notification={n} onOpened={() => setOpen(false)} />
                ))}
              </ul>
            ) : incoming.length ? null : (
              <p className="px-3 py-4 text-ink-2">
                Пока пусто. Здесь появится, когда на вас назначат задачу, упомянут через @ или ответят в ваших задачах.
              </p>
            )}
          </div>
      </PopoverContent>
    </Popover>
  )
}

function what(n: AppNotification): string {
  if (n.kind === 'assigned') return `Задача на вас: «${n.taskTitle}»`
  if (n.kind === 'mention') return `Упоминание в «${n.taskTitle}»`
  return `Комментарий к «${n.taskTitle}»`
}

function NotificationRow({ notification: n, onOpened }: { notification: AppNotification; onOpened: () => void }) {
  const navigate = useNavigate()
  const sharing = usePeople()
  const [gone, setGone] = useState(false)
  const actor = userById(sharing, n.actorId ?? undefined) ?? { name: n.actorName }

  const open = async () => {
    void useNotificationsStore.getState().read([n.id])
    const find = () => useTasksStore.getState().tasks.find((t) => t.id === n.taskId)
    let task = find()
    // Made on another device a moment ago: not here until the next sync.
    if (!task) {
      await useAccountStore.getState().syncNow()
      task = find()
    }
    if (!task) {
      setGone(true)
      return
    }
    onOpened()
    void navigate(`/list/${task.listId}?task=${task.id}`)
  }

  return (
    <li className="border-b border-rule last:border-b-0">
      <button
        type="button"
        onClick={() => void open()}
        className="hover-tint grid w-full grid-cols-[6px_20px_minmax(0,1fr)] gap-x-2 px-3 py-2.5 text-left"
      >
        <span aria-hidden className={`mt-2 size-1.5 ${n.read ? '' : 'bg-accent'}`} />
        <Avatar user={actor} size={20} />
        <span className="min-w-0">
          <span className="flex items-baseline gap-2">
            <span className="truncate font-semibold">{n.actorName}</span>
            <span className="mono ml-auto shrink-0 text-mono text-ink-3">{formatMoment(n.createdAt)}</span>
          </span>
          <span className={`mt-0.5 block truncate ${n.read ? 'text-ink-2' : ''}`}>{what(n)}</span>
          {n.text ? <span className="mt-0.5 line-clamp-2 block text-ink-2">{n.text}</span> : null}
          {gone ? <span className="mt-0.5 block text-ink-3">Задачи больше нет</span> : null}
          {n.read ? null : <span className="sr-only">, новое</span>}
        </span>
      </button>
    </li>
  )
}

function BellIcon() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" className="text-ink-2">
      <path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1 1H3l1-1Z" strokeLinejoin="round" />
      <path d="M6.5 14a1.5 1.5 0 0 0 3 0" />
    </svg>
  )
}
