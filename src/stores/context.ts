import type { DataContext } from '@/data'

let current: DataContext | null = null

/** Set by the session store once the local user and space are known. */
export function setDataContext(context: DataContext) {
  current = context
}

export function getDataContext(): DataContext {
  if (!current) throw new Error('Data context read before the session loaded')
  return current
}
