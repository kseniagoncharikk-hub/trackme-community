import type { Folder, List } from './types'

export const INBOX_NAME = 'Входящие'

export function findInbox(lists: readonly List[]): List | undefined {
  return lists.find((l) => l.isInbox)
}

export function nextOrder(items: readonly { order: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.order), -1) + 1
}

/** Only top-level folders may contain folders: two levels at most. */
export function canHaveSubfolders(folder: Folder): boolean {
  return folder.parentId === undefined
}
