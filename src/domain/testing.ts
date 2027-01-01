import type { Owned, Task } from './types'

let seq = 0

export const TEST_OWNER: Owned = {
  spaceId: 'space',
  createdBy: 'me',
  createdAt: new Date(2026, 9, 1),
  updatedAt: new Date(2026, 9, 1),
}

/** Test-only factory. */
export function makeTask(patch: Partial<Task> = {}): Task {
  seq++
  return {
    id: `t${seq}`,
    title: `Задача ${seq}`,
    notes: '',
    listId: 'work',
    status: 'active',
    priority: 0,
    tags: [],
    order: seq,
    ...TEST_OWNER,
    ...patch,
  }
}
