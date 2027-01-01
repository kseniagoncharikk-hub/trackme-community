import { describe, expect, it, vi } from 'vitest'
import * as app from '../src/data/sync/config'
import { ALLOWED_HOSTS as APP_HOSTS, isAppPassword as appIsAppPassword, MAX_FEED_BYTES as APP_MAX } from '../src/domain/calendarFeeds'
import { ALLOWED_HOSTS, handleCalendar, isAppPassword, MAX_FEED_BYTES, seal, SUPABASE_KEY, SUPABASE_URL, unseal } from '../api/calendar'

const ID = '0b6f1f2e-6c4a-4b8e-9f1d-2a3b4c5d6e7f'
const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'
const FEED = 'https://calendar.google.com/calendar/ical/me/private-x/basic.ics'
const USER_ID = '5c416b6d-5e41-44d1-895b-fbdf1f991bf0'
const userToken = (role = 'authenticated', sub = USER_ID) => `header.${btoa(JSON.stringify({ sub, role }))}.signature`
const USER_TOKEN = userToken()

const request = (body: unknown = { id: ID }, token: string | null = USER_TOKEN) =>
  new Request('https://app.test/api/calendar', {
    method: 'POST',
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  })

/** Fake network: the Supabase row lookup, then the feed hosts in order. */
function network(url: string | null, ...feeds: Response[]) {
  const calls: string[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const target = String(input)
    calls.push(target)
    if (target.startsWith(SUPABASE_URL)) return Response.json(url ? [{ url }] : [])
    const next = feeds.shift()
    if (!next) throw new Error(`unexpected fetch ${target}`)
    return next
  })
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls }
}

const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error

describe('calendar proxy', () => {
  it('matches the app: same hosts, limit and project', () => {
    expect(ALLOWED_HOSTS.map(String)).toEqual(APP_HOSTS.map(String))
    expect(MAX_FEED_BYTES).toBe(APP_MAX)
    // The app checks the password before sending it; both must agree on what an app-specific one is.
    for (const sample of ['abcd-efgh-ijkl-mnop', 'abcdefghijklmnop', ' ABCD-efgh-ijkl-mnop ', 'MainPassword1!', 'abcd-efgh-ijkl', 'abcd efgh ijkl mnop', '']) {
      expect([sample, isAppPassword(sample)]).toEqual([sample, appIsAppPassword(sample)])
    }
    // The app's constants are empty only in offline mode, which tests don't use.
    expect([SUPABASE_URL, SUPABASE_KEY]).toEqual([app.SUPABASE_URL, app.SUPABASE_KEY])
  })

  it('returns the feed of the user’s own subscription, read with their token', async () => {
    const { fetchImpl, calls } = network(FEED, new Response(ICS))
    const response = await handleCalendar(request(), fetchImpl)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(ICS)
    expect(calls).toEqual([`${SUPABASE_URL}/rest/v1/calendars?id=eq.${ID}&select=url`, FEED])
    const lookup = vi.mocked(fetchImpl).mock.calls[0]?.[1]
    expect(new Headers(lookup?.headers).get('authorization')).toBe(`Bearer ${USER_TOKEN}`)
  })

  it('needs a token and a proper id', async () => {
    const { fetchImpl } = network(FEED)
    expect(await errorOf(await handleCalendar(request(undefined, null), fetchImpl))).toBe('signed-out')
    expect(await errorOf(await handleCalendar(request({ id: "x' or 1=1" }), fetchImpl))).toBe('bad-request')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects oversized or malformed request bodies before network access', async () => {
    const { fetchImpl } = network(FEED)
    expect(await errorOf(await handleCalendar(request({ id: 'x'.repeat(9000) }), fetchImpl))).toBe('too-large')
    expect(await errorOf(await handleCalendar(request([]), fetchImpl))).toBe('bad-request')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('someone else’s id finds nothing', async () => {
    const { fetchImpl } = network(null)
    expect(await errorOf(await handleCalendar(request(), fetchImpl))).toBe('not-found')
  })

  it.each([{ id: ID }, { account: ID }])('keeps ownership lookup ahead of provider requests for %j', async (body) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }))
    expect(await errorOf(await handleCalendar(request(body), fetchImpl))).toBe('signed-out')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(String(fetchImpl.mock.calls[0]?.[0])).toMatch(`${SUPABASE_URL}/rest/v1/`)
  })

  it('never fetches a host off the list, directly or by redirect', async () => {
    const direct = network('https://169.254.169.254/latest/meta-data')
    expect(await errorOf(await handleCalendar(request(), direct.fetchImpl))).toBe('not-allowed')
    expect(direct.calls).toHaveLength(1)

    const redirected = network(FEED, new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } }))
    expect(await errorOf(await handleCalendar(request(), redirected.fetchImpl))).toBe('not-allowed')
    expect(redirected.calls).toHaveLength(2)
  })

  it('follows a redirect between calendar hosts', async () => {
    const moved = 'https://p52-caldav.icloud.com/published/2/abc'
    const { fetchImpl, calls } = network('webcal://p01-caldav.icloud.com/published/2/abc', new Response(null, { status: 301, headers: { location: moved } }), new Response(ICS))
    expect((await handleCalendar(request(), fetchImpl)).status).toBe(200)
    expect(calls.slice(1)).toEqual(['https://p01-caldav.icloud.com/published/2/abc', moved])
  })

  it('refuses what is too big or not a calendar, and says when the link stopped working', async () => {
    const big = network(FEED, new Response(new Uint8Array(MAX_FEED_BYTES + 1)))
    expect(await errorOf(await handleCalendar(request(), big.fetchImpl))).toBe('too-large')
    const html = network(FEED, new Response('<html>Sign in</html>'))
    expect(await errorOf(await handleCalendar(request(), html.fetchImpl))).toBe('not-calendar')
    const gone = network(FEED, new Response('', { status: 404 }))
    expect(await errorOf(await handleCalendar(request(), gone.fetchImpl))).toBe('feed-gone')
  })
})

describe('iCloud through the proxy', () => {
  const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
  const PASSWORD = 'abcd-efgh-ijkl-mnop'
  const HOME = 'https://p57-caldav.icloud.com:443/1234/calendars/'
  const authenticated = () => Response.json({ id: USER_ID, role: 'authenticated' })

  const multistatus = (inner: string) => new Response(`<?xml version="1.0"?><multistatus xmlns="DAV:">${inner}</multistatus>`, { status: 207 })
  const principal = () => multistatus('<response><href>/</href><propstat><prop><current-user-principal><href>/1234/principal/</href></current-user-principal></prop></propstat></response>')
  const home = () =>
    multistatus(`<response><href>/1234/principal/</href><propstat><prop><calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">${HOME}</href></calendar-home-set></prop></propstat></response>`)
  const collections = () =>
    multistatus(
      '<response><href>/1234/calendars/</href><propstat><prop><resourcetype><collection/></resourcetype></prop></propstat></response>' +
        '<response><href>/1234/calendars/home/</href><propstat><prop><displayname>Личное</displayname><resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><supported-calendar-component-set xmlns="urn:ietf:params:xml:ns:caldav"><comp name="VEVENT"/></supported-calendar-component-set></prop></propstat></response>' +
        '<response><href>/1234/calendars/tasks/</href><propstat><prop><displayname>Напоминания</displayname><resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype><supported-calendar-component-set xmlns="urn:ietf:params:xml:ns:caldav"><comp name="VTODO"/></supported-calendar-component-set></prop></propstat></response>' +
        '<response><href>/1234/calendars/inbox/</href><propstat><prop><resourcetype><collection/><schedule-inbox xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype></prop></propstat></response>',
    )
  const event = (uid: string) =>
    `BEGIN:VCALENDAR&#13;\nVERSION:2.0&#13;\nBEGIN:VTIMEZONE&#13;\nTZID:Europe/Moscow&#13;\nEND:VTIMEZONE&#13;\nBEGIN:VEVENT&#13;\nUID:${uid}&#13;\nSUMMARY:Встреча &amp; кофе&#13;\nEND:VEVENT&#13;\nEND:VCALENDAR`
  const events = () =>
    multistatus(
      ['a', 'b']
        .map((uid) => `<response><href>/1234/calendars/home/${uid}.ics</href><propstat><prop><calendar-data xmlns="urn:ietf:params:xml:ns:caldav">${event(uid)}</calendar-data></prop></propstat></response>`)
        .join(''),
    )

  /** Fake iCloud and Supabase: answers in order, remembering where each request went and with what. */
  function cloud(...answers: Response[]) {
    const calls: { url: string; init: RequestInit | undefined }[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      const next = answers.shift()
      if (!next) throw new Error(`unexpected fetch ${String(input)}`)
      return next
    })
    return { fetchImpl: fetchImpl as unknown as typeof fetch, calls }
  }

  it('connects: checks the password with Apple, then stores it only encrypted', async () => {
    vi.stubEnv('CALENDAR_SECRET_KEY', KEY)
    const { fetchImpl, calls } = cloud(authenticated(), principal(), home(), collections(), Response.json([{ id: ID }], { status: 201 }))
    const response = await handleCalendar(request({ connect: 'icloud', login: 'Me@iCloud.com', password: PASSWORD }), fetchImpl)
    expect(await response.json()).toEqual({ id: ID })
    expect(calls.map((c) => c.url)).toEqual([
      `${SUPABASE_URL}/auth/v1/user`,
      'https://caldav.icloud.com/',
      'https://caldav.icloud.com/1234/principal/',
      'https://p57-caldav.icloud.com/1234/calendars/',
      `${SUPABASE_URL}/rest/v1/calendar_accounts?on_conflict=auth_id,provider,login&select=id`,
    ])
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${USER_TOKEN}`)
    expect(new Headers(calls[0]?.init?.headers).get('apikey')).toBe(SUPABASE_KEY)
    expect(new Headers(calls[1]?.init?.headers).get('authorization')).toBe(`Basic ${btoa(`me@icloud.com:${PASSWORD}`)}`)
    const saved = JSON.parse(String(calls[4]?.init?.body)) as { login: string; secret: string }
    expect(saved.login).toBe('me@icloud.com')
    expect(saved.secret).not.toContain(PASSWORD)
    expect(await unseal(saved.secret, 'me@icloud.com')).toBe(PASSWORD)
    // Bound to its login: under another one it doesn't open.
    expect(await unseal(saved.secret, 'other@icloud.com')).toBeNull()
    vi.unstubAllEnvs()
  })

  it('refuses the main password, a wrong one and a server without a key', async () => {
    vi.stubEnv('CALENDAR_SECRET_KEY', KEY)
    const none = cloud()
    expect(await errorOf(await handleCalendar(request({ connect: 'icloud', login: 'me@icloud.com', password: 'MyMainPassword1!' }), none.fetchImpl))).toBe('bad-password')
    expect(none.fetchImpl).not.toHaveBeenCalled()
    const wrong = cloud(authenticated(), new Response('', { status: 401 }))
    expect(await errorOf(await handleCalendar(request({ connect: 'icloud', login: 'me@icloud.com', password: PASSWORD }), wrong.fetchImpl))).toBe('bad-credentials')
    vi.stubEnv('CALENDAR_SECRET_KEY', '')
    expect(await errorOf(await handleCalendar(request({ connect: 'icloud', login: 'me@icloud.com', password: PASSWORD }), none.fetchImpl))).toBe('not-configured')
    vi.unstubAllEnvs()
  })

  it.each([401, 403, 500])('does not contact Apple or persist credentials when Supabase rejects verification (%s)', async (status) => {
    vi.stubEnv('CALENDAR_SECRET_KEY', KEY)
    try {
      const { fetchImpl, calls } = cloud(new Response(null, { status }))
      const response = await handleCalendar(request({ connect: 'icloud', login: 'me@icloud.com', password: PASSWORD }), fetchImpl)
      expect(response.status).toBe(status === 500 ? 502 : 401)
      expect(await errorOf(response)).toBe(status === 500 ? 'unreachable' : 'signed-out')
      expect(calls.map((c) => c.url)).toEqual([`${SUPABASE_URL}/auth/v1/user`])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('fails closed when token verification is unavailable or returns an invalid user', async () => {
    vi.stubEnv('CALENDAR_SECRET_KEY', KEY)
    try {
      const offline = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Network failed'))
      const body = { connect: 'icloud', login: 'me@icloud.com', password: PASSWORD }
      expect(await errorOf(await handleCalendar(request(body), offline))).toBe('unreachable')
      expect(offline).toHaveBeenCalledTimes(1)
      const malformed = cloud(Response.json({}))
      expect(await errorOf(await handleCalendar(request(body), malformed.fetchImpl))).toBe('signed-out')
      expect(malformed.calls.map((c) => c.url)).toEqual([`${SUPABASE_URL}/auth/v1/user`])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it.each([userToken('trackme_connector'), userToken('anon'), userToken('authenticated', ID), 'not-a-jwt'])('rejects a token without matching normal app claims even when Auth returns a user (%s)', async (token) => {
    vi.stubEnv('CALENDAR_SECRET_KEY', KEY)
    try {
      const { fetchImpl, calls } = cloud(authenticated())
      const response = await handleCalendar(request({ connect: 'icloud', login: 'me@icloud.com', password: PASSWORD }, token), fetchImpl)
      expect(response.status).toBe(401)
      expect(calls.every((c) => c.url === `${SUPABASE_URL}/auth/v1/user`)).toBe(true)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('reads every event calendar of the account, skipping Reminders, as one iCal file each', async () => {
    vi.stubEnv('CALENDAR_SECRET_KEY', KEY)
    const secret = await seal(PASSWORD, 'me@icloud.com')
    const { fetchImpl, calls } = cloud(Response.json([{ login: 'me@icloud.com', secret }]), principal(), home(), collections(), events())
    const response = await handleCalendar(request({ account: ID }), fetchImpl)
    const body = (await response.json()) as { calendars: { key: string; name: string; ics: string }[] }
    expect(body.calendars.map((c) => [c.key, c.name])).toEqual([['/1234/calendars/home/', 'Личное']])
    const ics = body.calendars[0]?.ics ?? ''
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2)
    expect(ics.match(/BEGIN:VTIMEZONE/g)).toHaveLength(1)
    expect(ics).toContain('SUMMARY:Встреча & кофе')
    expect(calls[4]?.init?.method).toBe('REPORT')
    vi.unstubAllEnvs()
  })

  it('never sends the password off iCloud, even when redirected', async () => {
    vi.stubEnv('CALENDAR_SECRET_KEY', KEY)
    const { fetchImpl, calls } = cloud(authenticated(), new Response('', { status: 301, headers: { location: 'https://evil.example/' } }))
    expect(await errorOf(await handleCalendar(request({ connect: 'icloud', login: 'me@icloud.com', password: PASSWORD }), fetchImpl))).toBe('unreachable')
    expect(calls.map((c) => c.url)).toEqual([`${SUPABASE_URL}/auth/v1/user`, 'https://caldav.icloud.com/'])
    vi.unstubAllEnvs()
  })
})
