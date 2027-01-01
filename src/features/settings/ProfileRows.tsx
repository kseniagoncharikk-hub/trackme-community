import { useRef, useState } from 'react'
import type { User } from '@/domain/types'
import { avatarFromFile } from '@/lib/avatarImage'
import { useSessionStore } from '@/stores/sessionStore'
import { userById, useSharingStore } from '@/stores/sharingStore'
import { Avatar } from '@/ui/Avatar'
import { Button } from '@/ui/Button'
import { Row } from './rows'

const inputClass =
  'h-8 w-full max-w-[320px] rounded-sm border border-rule bg-transparent px-2 outline-none placeholder:text-ink-3 focus-visible:border-ink focus-visible:outline-none'

/** Name and photo: what people in shared lists see next to tasks and comments. */
export function ProfileRows() {
  const userId = useSessionStore((s) => s.currentUserId)
  const me = useSharingStore((s) => userById(s, userId ?? undefined))
  const available = useSharingStore((s) => s.available)
  if (!available || !me) return null
  return <ProfileFields key={me.id} me={me} />
}

function ProfileFields({ me }: { me: User }) {
  const updateProfile = useSharingStore((s) => s.updateProfile)
  const [name, setName] = useState(me.name)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const save = async (nextName: string, avatar: string | undefined) => {
    setSaving(true)
    setError(null)
    try {
      await updateProfile(nextName, avatar)
    } catch (err) {
      console.error('Saving the profile failed', err)
      setError(navigator.onLine ? 'Не получилось сохранить. Попробуйте ещё раз.' : 'Нет сети. Профиль сохранится, когда она появится, — попробуйте позже.')
    } finally {
      setSaving(false)
    }
  }

  const commitName = () => {
    const next = name.trim()
    if (!next) setName(me.name)
    else if (next !== me.name) void save(next, me.avatar)
  }

  return (
    <>
      <Row label="Имя" hint="Его видят те, с кем вы делитесь списками.">
        <input
          value={name}
          maxLength={60}
          aria-label="Имя"
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className={inputClass}
        />
      </Row>
      <Row label="Фото" hint="Без фото в кружке ваши инициалы.">
        <div className="flex flex-wrap items-center gap-3">
          <Avatar user={me} size={48} />
          <Button disabled={saving} onClick={() => fileInput.current?.click()}>
            {me.avatar ? 'Заменить фото' : 'Загрузить фото'}
          </Button>
          {me.avatar ? (
            <button type="button" disabled={saving} onClick={() => void save(me.name, undefined)} className="hover-tint rounded-sm px-1 text-ui text-ink-2">
              Убрать
            </button>
          ) : null}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              avatarFromFile(file).then(
                (avatar) => save(me.name, avatar),
                () => setError('Не получилось открыть картинку. Попробуйте другую: JPG или PNG.'),
              )
            }}
          />
        </div>
        {error ? (
          <p role="alert" className="basis-full pt-2 font-medium">
            {error}
          </p>
        ) : null}
      </Row>
    </>
  )
}
