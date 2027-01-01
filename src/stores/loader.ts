import { useSessionStore } from './sessionStore'

/**
 * Loads once and shares the promise. Mutations await it first, otherwise
 * the load's older snapshot would overwrite whatever they added to state.
 * Every load waits for the session: repositories are scoped by its space.
 */
export function createLoader(run: () => Promise<void>) {
  let loading: Promise<void> | null = null
  const load = () => {
    loading ??= useSessionStore
      .getState()
      .load()
      .then(run)
      .catch((error: unknown) => {
        loading = null
        throw error
      })
    return loading
  }
  const reload = () => {
    loading = null
    return load()
  }
  return { load, reload }
}
