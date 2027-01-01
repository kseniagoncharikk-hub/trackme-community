import type { Folder, List, Role, Task } from './types'

export type InviteRole = Exclude<Role, 'owner'>

export const ROLE_LABEL: Record<InviteRole, string> = {
  editor: 'Полный доступ',
  viewer: 'Просмотр и комментарии',
}

/** No role known means a personal space, where everything is editable. */
export function canEdit(role: Role | undefined): boolean {
  return role !== 'viewer'
}

/** Up to two letters for an avatar without a photo: «Алиса П.» → «АП». */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = words.slice(0, 2).map((w) => [...w][0] ?? '')
  return letters.join('').toUpperCase() || '?'
}

/** Who is looking: smart lists show shared tasks only when they are assigned to this person. */
export interface Viewer {
  userId: string
  personalSpaceId: string
}

export function isMine(task: Task, viewer: Viewer): boolean {
  return task.spaceId === viewer.personalSpaceId || task.assignedTo === viewer.userId
}

export interface Bundle {
  folders: Folder[]
  lists: List[]
  tasks: Task[]
}

/**
 * Copies records into another space under new ids, keeping how they hang together.
 * Records are keyed by id on the device and by space and id on the server, so moving
 * between spaces is a copy plus a deletion; the caller deletes the originals.
 *
 * Folders and lists whose parent is not in the bundle land at the top level, tasks
 * whose list is not in the bundle go to `listId`. An assignee stays only if they are
 * among the target space's `members` (none for a personal space).
 */
export function relocate(
  bundle: Bundle,
  target: { spaceId: string; members: ReadonlySet<string>; listId?: string },
  newId: () => string,
  now: Date,
): Bundle & { ids: Map<string, string> } {
  const ids = new Map<string, string>()
  for (const record of [...bundle.folders, ...bundle.lists, ...bundle.tasks]) ids.set(record.id, newId())
  const id = (old: string) => ids.get(old) ?? old
  const moved = { spaceId: target.spaceId, updatedAt: now }

  const folders = bundle.folders.map((f) => {
    const copy: Folder = { ...f, ...moved, id: id(f.id) }
    if (f.parentId && ids.has(f.parentId)) copy.parentId = id(f.parentId)
    else delete copy.parentId
    return copy
  })
  const lists = bundle.lists.map((l) => {
    const copy: List = { ...l, ...moved, id: id(l.id) }
    if (l.folderId && ids.has(l.folderId)) copy.folderId = id(l.folderId)
    else delete copy.folderId
    return copy
  })
  const tasks = bundle.tasks.map((t) => {
    const listId = ids.has(t.listId) ? id(t.listId) : target.listId
    if (!listId) throw new Error(`No list for task ${t.id} in the new space`)
    const copy: Task = { ...t, ...moved, id: id(t.id), listId }
    copy.movedFrom = t.id
    if (t.parentId) copy.parentId = id(t.parentId)
    if (copy.assignedTo && !target.members.has(copy.assignedTo)) delete copy.assignedTo
    return copy
  })
  return { folders, lists, tasks, ids }
}
