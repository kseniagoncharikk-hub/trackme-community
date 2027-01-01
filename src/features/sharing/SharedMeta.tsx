import { useState } from 'react'
import type { List } from '@/domain/types'
import { useListsStore } from '@/stores/listsStore'
import { useSessionStore } from '@/stores/sessionStore'
import { isSharedSpace, peopleOf, roleIn, usePeople } from '@/stores/sharingStore'
import { Avatar } from '@/ui/Avatar'
import { ShareDialog, type ShareTarget } from './ShareDialog'

/** In the header of a shared list: who is in it, and the way to «Доступ». */
export function SharedMeta({ list }: { list: List }) {
  const sharing = usePeople()
  const folders = useListsStore((s) => s.folders)
  const userId = useSessionStore((s) => s.currentUserId)
  const [open, setOpen] = useState(false)
  if (!isSharedSpace(sharing, list.spaceId)) return null

  // «Доступ» belongs to the top of the shared space: the list itself or its outermost folder.
  let root: ShareTarget = { kind: 'list', id: list.id, name: list.name, spaceId: list.spaceId }
  let folder = list.folderId ? folders.find((f) => f.id === list.folderId) : undefined
  while (folder) {
    root = { kind: 'folder', id: folder.id, name: folder.name, spaceId: list.spaceId }
    const parentId = folder.parentId
    folder = parentId ? folders.find((f) => f.id === parentId) : undefined
  }
  const people = peopleOf(sharing, list.spaceId)
  const viewer = roleIn(sharing, list.spaceId, userId) === 'viewer'

  return (
    <span className="inline-flex items-center gap-3">
      <button type="button" onClick={() => setOpen(true)} className="hover-tint -mx-1 inline-flex items-center gap-2 rounded-sm px-1">
        <span className="flex -space-x-1">
          {people.slice(0, 5).map((u, i) => (
            <Avatar key={u?.id ?? i} user={u} size={20} className="ring-2 ring-paper" />
          ))}
        </span>
        доступ
      </button>
      {viewer ? <span>только просмотр</span> : null}
      {open ? <ShareDialog target={root} onClose={() => setOpen(false)} /> : null}
    </span>
  )
}
