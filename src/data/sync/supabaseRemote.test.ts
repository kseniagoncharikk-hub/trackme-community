import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SupabaseRemote } from './supabaseRemote'

// The real supabase-js, without a network.
const KEY = 'sb-project-auth-token'
const store = new Map<string, string>()
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
}

beforeEach(() => {
  store.clear()
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('document', { visibilityState: 'hidden', addEventListener() {} })
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('signing out without a network', () => {
  it.each([
    ['a valid session', 3600, undefined],
    ['an expired session', -3600, undefined],
    ['the browser offline', -3600, false],
  ])('leaves no tokens in the browser with %s', async (_, expiresIn, onLine) => {
    if (onLine !== undefined) vi.stubGlobal('navigator', { onLine })
    const expires_at = Math.floor(Date.now() / 1000) + expiresIn
    store.set(KEY, JSON.stringify({ access_token: 'a.b.c', refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, expires_at, user: { id: 'u' } }))
    const done = new SupabaseRemote('https://project.example', 'key').signOut()
    await vi.advanceTimersByTimeAsync(onLine === false ? 0 : 120_000)
    await done
    expect([...store.keys()]).toEqual([])
  })
})
