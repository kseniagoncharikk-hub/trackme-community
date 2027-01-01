import { useRef, useState, type KeyboardEvent } from 'react'
import { COMMENT_MAX, insertMention, mentionMatches, mentionQuery, mentionSegments } from '@/domain/comments'
import type { Comment, Task, User } from '@/domain/types'
import { formatMoment } from '@/lib/formatDate'
import { useCommentsStore } from '@/stores/commentsStore'
import { useSessionStore } from '@/stores/sessionStore'
import { peopleOf, roleIn, userById, usePeople } from '@/stores/sharingStore'
import { Avatar } from '@/ui/Avatar'
import { Button } from '@/ui/Button'
import { ConfirmDialog } from '@/ui/ConfirmDialog'

/** Talk under a task in a shared list. Everyone in the list writes here, viewers too. */
export function CommentsSection({ task }: { task: Task }) {
  const all = useCommentsStore((s) => s.comments)
  const { add } = useCommentsStore.getState()
  const sharing = usePeople()
  const me = useSessionStore((s) => s.currentUserId)
  const comments = all.filter((c) => c.taskId === task.id && c.spaceId === task.spaceId).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  const people = peopleOf(sharing, task.spaceId)
  const owner = roleIn(sharing, task.spaceId, me) === 'owner'

  return (
    <section className="mt-8">
      <h3 className="mb-1 flex items-baseline justify-between text-ui font-semibold">
        Комментарии
        {comments.length ? <span className="mono text-mono font-normal text-ink-2">{comments.length}</span> : null}
      </h3>
      <ul className="border-t border-rule">
        {comments.map((c) => (
          <CommentItem key={c.id} comment={c} people={people} me={me} canDelete={c.createdBy === me || owner} />
        ))}
      </ul>
      <CommentInput people={people.filter((p) => p.id !== me)} placeholder="Написать комментарий" onSubmit={(text) => add(task.id, text)} />
    </section>
  )
}

function CommentItem({ comment, people, me, canDelete }: { comment: Comment; people: User[]; me: string | null; canDelete: boolean }) {
  const { edit, remove } = useCommentsStore.getState()
  const sharing = usePeople()
  const author = userById(sharing, comment.createdBy)
  const mine = comment.createdBy === me
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)

  return (
    <li className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-3 border-b border-rule py-3">
      <Avatar user={author} size={20} mine={mine} />
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2 text-ui">
          <span className="truncate font-semibold">{author?.name ?? '…'}</span>
          <span className="mono text-mono text-ink-3">
            {formatMoment(comment.createdAt)}
            {comment.editedAt ? ' изм.' : ''}
          </span>
          {!editing && (mine || canDelete) ? (
            <span className="ml-auto flex gap-1">
              {mine ? (
                <button type="button" onClick={() => setEditing(true)} className="hover-tint rounded-sm px-1 text-ink-3">
                  изменить
                </button>
              ) : null}
              {canDelete ? (
                <button type="button" onClick={() => setConfirm(true)} className="hover-tint rounded-sm px-1 text-ink-3">
                  удалить
                </button>
              ) : null}
            </span>
          ) : null}
        </p>
        {editing ? (
          <CommentInput
            initial={comment.text}
            people={people.filter((p) => p.id !== me)}
            placeholder="Комментарий"
            submitLabel="Сохранить"
            autoFocus
            onSubmit={async (text) => {
              await edit(comment.id, text)
              setEditing(false)
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <p className="mt-1 leading-5 break-words whitespace-pre-wrap">
            {mentionSegments(comment.text, people).map((part, i) =>
              part.userId ? (
                <span key={i} className={`font-medium ${part.userId === me ? 'text-accent-ink' : ''}`}>
                  {part.text}
                </span>
              ) : (
                part.text
              ),
            )}
          </p>
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        title="Удалить комментарий?"
        confirmLabel="Удалить"
        onOpenChange={setConfirm}
        onConfirm={() => void remove(comment.id)}
      />
    </li>
  )
}

interface CommentInputProps {
  initial?: string
  /** Who can be named with «@». */
  people: User[]
  placeholder: string
  submitLabel?: string
  autoFocus?: boolean
  onSubmit: (text: string) => Promise<void>
  onCancel?: () => void
}

/** On a phone Enter makes a new line and the button sends; with a keyboard Enter sends. */
const enterSends = () => !window.matchMedia('(pointer: coarse)').matches

function CommentInput({ initial = '', people, placeholder, submitLabel = 'Отправить', autoFocus, onSubmit, onCancel }: CommentInputProps) {
  const [text, setText] = useState(initial)
  const [caret, setCaret] = useState(initial.length)
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)
  // Closed with Escape until the next keystroke.
  const [dismissed, setDismissed] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)

  const query = dismissed ? null : mentionQuery(text, caret)
  const matches = query ? mentionMatches(query.query, people).slice(0, 6) : []
  const choice = matches[Math.min(active, matches.length - 1)]

  const pick = (person: User) => {
    if (!query) return
    const next = insertMention(text, query.start, caret, person.name)
    setText(next.text)
    setCaret(next.caret)
    requestAnimationFrame(() => {
      field.current?.focus()
      field.current?.setSelectionRange(next.caret, next.caret)
    })
  }

  const send = async () => {
    const value = text.trim()
    if (!value || busy || value.length > COMMENT_MAX) return
    setBusy(true)
    try {
      await onSubmit(value)
      if (!onCancel) {
        setText('')
        setCaret(0)
      }
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (choice) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        setActive((i) => (Math.min(i, matches.length - 1) + step + matches.length) % matches.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pick(choice)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setDismissed(true)
        return
      }
    }
    if (e.key === 'Escape' && onCancel) {
      e.preventDefault()
      onCancel()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && enterSends()) {
      e.preventDefault()
      void send()
    }
  }

  const tooLong = text.length > COMMENT_MAX
  return (
    <div className="mt-2">
      <textarea
        ref={field}
        value={text}
        rows={1}
        autoFocus={autoFocus}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value)
          setCaret(e.target.selectionStart)
          setActive(0)
          setDismissed(false)
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        className="field-sizing-content min-h-[38px] w-full resize-none border-b border-rule bg-transparent py-2 leading-5 outline-none placeholder:text-ink-3 focus-visible:border-ink focus-visible:outline-none"
      />
      {matches.length ? (
        <ul role="listbox" aria-label="Кого упомянуть" className="mt-1 rounded-md border border-rule bg-paper py-1">
          {matches.map((p) => (
            <li key={p.id} role="option" aria-selected={p === choice}>
              <button
                type="button"
                // Keeps focus in the field, so typing goes on after the pick.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
                className={`hover-tint flex h-8 w-full items-center gap-2 px-2 text-left text-ui ${p === choice ? 'bg-select' : ''}`}
              >
                <Avatar user={p} size={20} />
                <span className="truncate">{p.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {text.trim() || onCancel ? (
        <div className="mt-2 flex items-center gap-2">
          <Button variant="solid" disabled={!text.trim() || busy || tooLong} onClick={() => void send()}>
            {submitLabel}
          </Button>
          {onCancel ? <Button onClick={onCancel}>Отмена</Button> : null}
          <span className="mono ml-auto text-mono-s text-ink-3">
            {tooLong ? `${text.length}/${COMMENT_MAX}` : people.length ? '@ — упомянуть' : ''}
          </span>
        </div>
      ) : null}
    </div>
  )
}
