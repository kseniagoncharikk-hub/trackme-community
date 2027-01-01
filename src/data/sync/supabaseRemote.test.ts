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

describe('sign-up', () => {
  it.each([
    ['1.0', { name: 'А', terms_version: '1.0' }],
    [undefined, { name: 'А' }],
  ])('sends the name and the accepted terms %s', async (version, data) => {
    vi.useRealTimers()
    let sent: unknown
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      sent = (JSON.parse(String(init.body)) as { data?: unknown }).data
      return Response.json({ id: 'u', email: 'a@example.com' })
    })
    const remote = new SupabaseRemote('https://project.example', 'key')
    expect(await remote.signUp('a@example.com', 'secret12', 'А', undefined, version)).toEqual({ ok: false, error: 'confirm-email' })
    expect(sent).toEqual(data)
  })
})

describe('CAPTCHA', () => {
  it('goes with every form the server protects, and a refusal is told apart', async () => {
    vi.useRealTimers()
    const sent: unknown[] = []
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      sent.push((JSON.parse(String(init.body)) as { gotrue_meta_security?: unknown }).gotrue_meta_security)
      return Response.json({ code: 400, error_code: 'captcha_failed', msg: 'captcha' }, { status: 400, headers: { 'x-supabase-api-version': '2024-01-01' } })
    })
    const remote = new SupabaseRemote('https://project.example', 'key')
    const refused = { ok: false, error: 'captcha-failed' }
    expect(await remote.signIn('a@example.com', 'secret1', 'one')).toEqual(refused)
    expect(await remote.signUp('a@example.com', 'secret1', 'А', 'two')).toEqual(refused)
    expect(await remote.requestPasswordReset('a@example.com', 'https://track.example/settings', 'three')).toBe('captcha-failed')
    expect(await remote.resendConfirmation('a@example.com', 'four')).toBe('captcha-failed')
    expect(sent).toEqual(['one', 'two', 'three', 'four'].map((captcha_token) => ({ captcha_token })))
  })
})

describe('feedback', () => {
  const answer = (status: number, body: unknown) => {
    vi.useRealTimers()
    vi.stubGlobal('fetch', async () => Response.json(body, { status }))
    return new SupabaseRemote('https://project.example', 'key')
  }
  const draft = { id: 'f', category: 'bug', text: 'x', appVersion: '1', device: 'phone', browser: 'b' } as const

  it('is off on a server without the migration, and only there', async () => {
    expect(await answer(404, { code: 'PGRST202', message: 'Could not find the function' }).feedbackAccess()).toBeNull()
    expect(await answer(200, { owner: false, new: 0 }).feedbackAccess()).toEqual({ owner: false, newCount: 0 })
    await expect(answer(500, { code: 'XX000', message: 'broken' }).feedbackAccess()).rejects.toBeTruthy()
  })

  it.each([
    [200, true, { ok: true, screenshotKept: true }],
    [200, false, { ok: true, screenshotKept: false }],
    [400, { code: 'P0001', message: 'too often' }, { ok: false, error: 'rate-limit' }],
    [401, { code: 'PGRST303', message: 'JWT expired' }, { ok: false, error: 'signed-out' }],
    [400, { code: '23514', message: 'check' }, { ok: false, error: 'unknown' }],
  ])('tells outcomes apart: %s %j', async (status, body, outcome) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await answer(status, body).sendFeedback(draft)).toEqual(outcome)
  })
})
