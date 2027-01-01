import { createRepositories } from '@/data'
import { getDataContext } from './context'

let localChange = () => {}

/** The account store hooks in here to push soon after every local write. */
export function onLocalChange(listener: () => void) {
  localChange = listener
}

export const repositories = createRepositories(getDataContext, { onChange: () => localChange() })
