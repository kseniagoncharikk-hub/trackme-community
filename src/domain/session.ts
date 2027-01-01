import type { Space, User } from './types'

export interface Session {
  space: Space
  user: User
}

/** First run: one local user and one personal space. */
export function newLocalSession(now: Date, newId: () => string): Session {
  return {
    space: { id: newId(), name: 'Личное', type: 'personal', createdAt: now, updatedAt: now },
    user: { id: newId(), name: 'Я', color: '#5e5952', createdAt: now, updatedAt: now },
  }
}
