/**
 * The one server function besides Supabase: browsers can't fetch a Google or
 * iCloud calendar from another site, so this fetches it for the app. Three requests:
 *
 * - `{ id }`: a calendar subscribed by its iCal link;
 * - `{ connect: 'icloud', login, password }`: checks an Apple ID with an app-specific password
 *   and keeps it, encrypted, in the user's `calendar_accounts` (supabase/007_calendar_accounts.sql);
 * - `{ account }`: every event calendar of a connected iCloud account.
 *
 * For a subscription the app sends only its id. The link is read here from the
 * user's own `calendars` row, with the user's token, so the access rules decide
 * whose link it is; the link never travels in a URL and nothing is stored or logged.
 * Only calendar hosts are fetched, redirects included: it can't be used to reach anything else.
 *
 * Self-contained on purpose: no imports from src/, so the function builds on
 * its own. The host list and project settings are checked against the app's in tests.
 */

export const SUPABASE_URL = process.env.NODE_ENV === 'test' ? 'https://project.example' : (process.env.SUPABASE_URL ?? '').trim().replace(/\/$/, '')
export const SUPABASE_KEY = process.env.NODE_ENV === 'test' ? 'sb_publishable_TEST_ONLY' : (process.env.SUPABASE_PUBLISHABLE_KEY ?? '').trim()

export const ALLOWED_HOSTS = [/^calendar\.google\.com$/, /^([a-z0-9-]+\.)*icloud\.com$/, /^outlook\.(live|office365|office)\.com$/]
export const MAX_FEED_BYTES = 5 * 1024 * 1024

const TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 3
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type FeedError =
  | 'signed-out'
  | 'bad-request'
  | 'not-found'
  | 'not-allowed'
  | 'unreachable'
  | 'feed-gone'
  | 'too-large'
  | 'not-calendar'
  /** Apple didn't accept the Apple ID with this password, or no longer does. */
  | 'bad-credentials'
  /** Not an app-specific password: the main Apple ID password is never taken. */
  | 'bad-password'
  /** The server has no CALENDAR_SECRET_KEY to keep passwords with. */
  | 'not-configured'

export function POST(request: Request): Promise<Response> {
  if (!SUPABASE_URL || !SUPABASE_KEY) return Promise.resolve(failure(503, 'not-configured'))
  return handleCalendar(request, fetch)
}

export async function handleCalendar(request: Request, fetchImpl: typeof fetch): Promise<Response> {
  const token = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return failure(401, 'signed-out')

  if (Number(request.headers.get('content-length')) > 8192) return failure(413, 'too-large')
  let body: Record<string, unknown>
  try {
    const raw = await readLimited(new Response(request.body), 8192)
    if (raw === null) return failure(413, 'too-large')
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return failure(400, 'bad-request')
    body = parsed as Record<string, unknown>
  } catch {
    return failure(400, 'bad-request')
  }
  if (body.connect === 'icloud') return connectICloud(body, token, fetchImpl)
  if (body.account !== undefined) return readAccount(body.account, token, fetchImpl)

  const { id } = body
  if (typeof id !== 'string' || !UUID.test(id)) return failure(400, 'bad-request')

  let rows: Response
  try {
    rows = await fetchImpl(`${SUPABASE_URL}/rest/v1/calendars?id=eq.${id}&select=url`, {
      headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    return failure(502, 'unreachable')
  }
  if (rows.status === 401) return failure(401, 'signed-out')
  if (!rows.ok) return failure(502, 'unreachable')
  const found: unknown = await rows.json().catch(() => null)
  const url = Array.isArray(found) ? (found[0] as Record<string, unknown> | undefined)?.url : undefined
  if (typeof url !== 'string') return failure(404, 'not-found')

  let target = allowedUrl(url)
  for (let hop = 0; target && hop <= MAX_REDIRECTS; hop++) {
    let response: Response
    try {
      response = await fetchImpl(target, { redirect: 'manual', headers: { accept: 'text/calendar' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch {
      return failure(502, 'unreachable')
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      target = location ? allowedUrl(location, target) : null
      continue
    }
    if (!response.ok) return failure(502, [401, 403, 404, 410].includes(response.status) ? 'feed-gone' : 'unreachable')
    const body = await readLimited(response, MAX_FEED_BYTES)
    if (body === null) return failure(413, 'too-large')
    if (!body.trimStart().startsWith('BEGIN:VCALENDAR')) return failure(502, 'not-calendar')
    return new Response(body, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store' } })
  }
  return failure(400, 'not-allowed')
}

/** Keeps the account only once Apple has let it in. Returns the row id. */
async function connectICloud(body: Record<string, unknown>, token: string, fetchImpl: typeof fetch): Promise<Response> {
  const login = typeof body.login === 'string' ? body.login.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password.trim() : ''
  if (login.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(login)) return failure(400, 'bad-request')
  if (!isAppPassword(password)) return failure(400, 'bad-password')
  if (!hasSecretKey()) return failure(500, 'not-configured')

  const denied = await verifyUserSession(token, fetchImpl)
  if (denied) return denied
  const found = await new Dav(login, password, fetchImpl).calendars()
  if (!found.ok) return failure(found.error === 'bad-credentials' ? 403 : 502, found.error)
  const secret = await seal(password, login)
  if (!secret) return failure(500, 'not-configured')

  let saved: Response
  try {
    // Connecting the same Apple ID again replaces its password.
    saved = await fetchImpl(`${SUPABASE_URL}/rest/v1/calendar_accounts?on_conflict=auth_id,provider,login&select=id`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        prefer: 'return=representation,resolution=merge-duplicates',
      },
      body: JSON.stringify({ provider: 'icloud', login, secret }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    return failure(502, 'unreachable')
  }
  if (saved.status === 401) return failure(401, 'signed-out')
  if (!saved.ok) return failure(502, 'unreachable')
  const rows: unknown = await saved.json().catch(() => null)
  const id = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined)?.id : undefined
  if (typeof id !== 'string') return failure(502, 'unreachable')
  return Response.json({ id }, { headers: { 'cache-control': 'no-store' } })
}

/** Apple must not receive credentials until Supabase has verified a normal app session. */
async function verifyUserSession(token: string, fetchImpl: typeof fetch): Promise<Response | null> {
  let response: Response
  try {
    response = await fetchImpl(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    return failure(502, 'unreachable')
  }
  if (response.status === 401 || response.status === 403) return failure(401, 'signed-out')
  if (!response.ok) return failure(502, 'unreachable')
  const user: unknown = await response.json().catch(() => null)
  if (typeof user !== 'object' || user === null || !('id' in user) || typeof user.id !== 'string' || !UUID.test(user.id)) {
    return failure(401, 'signed-out')
  }
  try {
    // Claims are used only after Auth verifies the token; a task-only OAuth token is insufficient.
    const payload = token.split('.')[1] ?? ''
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=')))
    if (typeof claims !== 'object' || claims === null || !('role' in claims) || claims.role !== 'authenticated'
      || !('sub' in claims) || claims.sub !== user.id) return failure(401, 'signed-out')
  } catch {
    return failure(401, 'signed-out')
  }
  return null
}

/** Every event calendar of a connected account, read with the user's token so it can only be theirs. */
async function readAccount(id: unknown, token: string, fetchImpl: typeof fetch): Promise<Response> {
  if (typeof id !== 'string' || !UUID.test(id)) return failure(400, 'bad-request')
  let rows: Response
  try {
    rows = await fetchImpl(`${SUPABASE_URL}/rest/v1/calendar_accounts?id=eq.${id}&select=login,secret`, {
      headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    return failure(502, 'unreachable')
  }
  if (rows.status === 401) return failure(401, 'signed-out')
  if (!rows.ok) return failure(502, 'unreachable')
  const found: unknown = await rows.json().catch(() => null)
  const row = Array.isArray(found) ? (found[0] as Record<string, unknown> | undefined) : undefined
  if (typeof row?.login !== 'string' || typeof row.secret !== 'string') return failure(404, 'not-found')
  if (!hasSecretKey()) return failure(500, 'not-configured')
  // Sealed with another key: the only way back is connecting again.
  const password = await unseal(row.secret, row.login)
  if (!password) return failure(403, 'bad-credentials')

  const read = await readCalendars(row.login, password, fetchImpl, MAX_FEED_BYTES)
  if (!read.ok) return failure(read.error === 'bad-credentials' ? 403 : read.error === 'too-large' ? 413 : 502, read.error)
  return Response.json({ calendars: read.value }, { headers: { 'cache-control': 'no-store' } })
}

function allowedUrl(text: string, base?: string): string | null {
  let url: URL
  try {
    url = new URL(text.trim().replace(/^webcals?:\/\//i, 'https://'), base)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  return ALLOWED_HOSTS.some((re) => re.test(host)) ? url.toString() : null
}

/** The body as text, or null past `limit` bytes; stops reading there instead of buffering the rest. */
async function readLimited(response: Response, limit: number): Promise<string | null> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

function failure(status: number, error: FeedError): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } })
}

// iCloud over CalDAV.
//
// Apple lets apps read calendars with the Apple ID and an app-specific password (made on
// account.apple.com), never the main password. Every calendar of the account is found by
// discovery: the principal, then its calendar home, then the collections in it. Only collections
// that hold events are read; Reminders lists are collections of tasks and are skipped.

const ICLOUD_ROOT = 'https://caldav.icloud.com/'
const ICLOUD = /^([a-z0-9-]+\.)*icloud\.com$/
/** Meetings this far back and ahead are read; older or later ones aren't shown anyway. */
/** More than anyone keeps; a cap on how much one account can make the server download. */
const MAX_CALENDARS = 50
const PAST_DAYS = 60
const FUTURE_DAYS = 400

export type ICloudError = 'bad-credentials' | 'unreachable' | 'too-large'

export interface ICloudCalendar {
  /** The collection's path: stable, so the app keeps knowing which calendar is which. */
  key: string
  name: string
  ics: string
}

export type ICloudOutcome<T> = { ok: true; value: T } | { ok: false; error: ICloudError }

/** App-specific passwords are 16 letters, usually shown in four groups. */
export function isAppPassword(text: string): boolean {
  return /^[a-z]{4}-?[a-z]{4}-?[a-z]{4}-?[a-z]{4}$/i.test(text.trim())
}

/** All event calendars of the account with their meetings around now. */
export async function readCalendars(
  login: string,
  password: string,
  fetchImpl: typeof fetch,
  limit: number,
  now = new Date(),
): Promise<ICloudOutcome<ICloudCalendar[]>> {
  const dav = new Dav(login, password, fetchImpl)
  const found = await dav.calendars()
  if (!found.ok) return found
  const start = stamp(new Date(now.getTime() - PAST_DAYS * 86_400_000))
  const end = stamp(new Date(now.getTime() + FUTURE_DAYS * 86_400_000))
  if (found.value.length > MAX_CALENDARS) return { ok: false, error: 'too-large' }
  // One after another from one budget: all of an account's calendars together stay under `limit`.
  const calendars: ICloudCalendar[] = []
  let left = limit
  for (const c of found.value) {
    const data = await dav.events(c.url, start, end, left)
    if (!data.ok) return data
    // What came over the wire, not the smaller file made from it.
    left -= data.value.downloaded
    if (left <= 0) return { ok: false, error: 'too-large' }
    calendars.push({ key: new URL(c.url).pathname, name: c.name, ics: data.value.ics })
  }
  return { ok: true, value: calendars }
}

class Dav {
  private readonly auth: string
  private readonly fetchImpl: typeof fetch

  constructor(login: string, password: string, fetchImpl: typeof fetch) {
    this.auth = `Basic ${base64(`${login}:${password}`)}`
    this.fetchImpl = fetchImpl
  }

  async calendars(): Promise<ICloudOutcome<{ url: string; name: string }[]>> {
    const principal = await this.request('PROPFIND', ICLOUD_ROOT, '0', propfind('<d:current-user-principal/>'))
    if (!principal.ok) return principal
    const principalUrl = resolve(hrefIn(principal.value.body, 'current-user-principal'), principal.value.url)
    if (!principalUrl) return { ok: false, error: 'unreachable' }

    const home = await this.request('PROPFIND', principalUrl, '0', propfind('<c:calendar-home-set/>'))
    if (!home.ok) return home
    const homeUrl = resolve(hrefIn(home.value.body, 'calendar-home-set'), home.value.url)
    if (!homeUrl) return { ok: false, error: 'unreachable' }

    const list = await this.request(
      'PROPFIND',
      homeUrl,
      '1',
      propfind('<d:displayname/><d:resourcetype/><c:supported-calendar-component-set/>'),
    )
    if (!list.ok) return list
    const calendars: { url: string; name: string }[] = []
    for (const response of elements(list.value.body, 'response')) {
      const type = inner(response, 'resourcetype') ?? ''
      if (!/<([\w-]+:)?calendar[\s/>]/.test(type)) continue
      const components = inner(response, 'supported-calendar-component-set')
      // Without the property a calendar takes any kind; with it, only listed ones.
      if (components !== null && !/name=["']VEVENT["']/i.test(components)) continue
      const url = resolve(text(inner(response, 'href')), list.value.url)
      if (!url) continue
      calendars.push({ url, name: text(inner(response, 'displayname')) || 'Календарь' })
    }
    return { ok: true, value: calendars }
  }

  /** One calendar's meetings in the range, as one iCal file. */
  async events(url: string, start: string, end: string, limit: number): Promise<ICloudOutcome<{ ics: string; downloaded: number }>> {
    const body =
      '<?xml version="1.0" encoding="utf-8"?>' +
      '<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">' +
      '<d:prop><c:calendar-data/></d:prop>' +
      `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${start}" end="${end}"/></c:comp-filter></c:comp-filter></c:filter>` +
      '</c:calendar-query>'
    const report = await this.request('REPORT', url, '1', body, limit)
    if (!report.ok) return report
    const zones = new Map<string, string>()
    const events: string[] = []
    for (const data of elements(report.value.body, 'calendar-data')) {
      const ics = text(data)
      for (const zone of ics.match(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE/g) ?? []) {
        const id = /^TZID[^:\r\n]*:(.*)$/m.exec(zone)?.[1]?.trim() ?? zone
        if (!zones.has(id)) zones.set(id, zone)
      }
      events.push(...(ics.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? []))
    }
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TrackMe//iCloud//RU', ...zones.values(), ...events, 'END:VCALENDAR']
    const downloaded = new TextEncoder().encode(report.value.body).byteLength
    return { ok: true, value: { ics: `${lines.join('\r\n')}\r\n`, downloaded } }
  }

  /** A WebDAV request that follows redirects only within iCloud, where the password may go. */
  private async request(
    method: string,
    url: string,
    depth: '0' | '1',
    body: string,
    limit = 1024 * 1024,
  ): Promise<ICloudOutcome<{ url: string; body: string }>> {
    let target: string | null = icloudUrl(url)
    for (let hop = 0; target && hop <= MAX_REDIRECTS; hop++) {
      let response: Response
      try {
        response = await this.fetchImpl(target, {
          method,
          redirect: 'manual',
          headers: { authorization: this.auth, depth, 'content-type': 'application/xml; charset=utf-8' },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        return { ok: false, error: 'unreachable' }
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        target = location ? icloudUrl(location, target) : null
        continue
      }
      if (response.status === 401 || response.status === 403) return { ok: false, error: 'bad-credentials' }
      if (response.status !== 207 && !response.ok) return { ok: false, error: 'unreachable' }
      const text = await readLimited(response, limit)
      if (text === null) return { ok: false, error: 'too-large' }
      return { ok: true, value: { url: target, body: text } }
    }
    return { ok: false, error: 'unreachable' }
  }
}

/** Only https on an iCloud host: the password never leaves for anywhere else. */
function icloudUrl(text: string, base?: string): string | null {
  let url: URL
  try {
    url = new URL(text, base)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null
  return ICLOUD.test(url.hostname.toLowerCase()) ? url.toString() : null
}

function resolve(href: string, base: string): string | null {
  return href ? icloudUrl(href, base) : null
}

function propfind(props: string): string {
  return `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`
}

/** Contents of every element with this local name, whatever its namespace prefix. */
function elements(xml: string, name: string): string[] {
  const re = new RegExp(`<([\\w-]+:)?${name}(\\s[^>]*)?>([\\s\\S]*?)</([\\w-]+:)?${name}>`, 'g')
  return [...xml.matchAll(re)].map((m) => m[3] ?? '')
}

/** Contents of the first element with this local name; null when there is none. Empty elements give ''. */
function inner(xml: string, name: string): string | null {
  const found = elements(xml, name)[0]
  if (found !== undefined) return found
  return new RegExp(`<([\\w-]+:)?${name}(\\s[^>]*)?/>`).test(xml) ? '' : null
}

function hrefIn(xml: string, wrapper: string): string {
  return text(inner(inner(xml, wrapper) ?? '', 'href'))
}

/** Element text: CDATA unwrapped, entities decoded. */
function text(xml: string | null): string {
  if (!xml) return ''
  const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(xml)
  if (cdata) return cdata[1] ?? ''
  return xml
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
}

/** iCal UTC time: `20261016T000000Z`. */
function stamp(date: Date): string {
  return `${date.toISOString().slice(0, 10).replace(/-/g, '')}T000000Z`
}

function base64(value: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

// Secrets. The app-specific password is kept in Supabase only encrypted with a key that lives in
// the Vercel settings (CALENDAR_SECRET_KEY, 32 random bytes in base64), so the database alone
// doesn't open anyone's iCloud.

const SECRET_VERSION = 'v1'

async function secretKey(): Promise<CryptoKey | null> {
  const raw = process.env.CALENDAR_SECRET_KEY
  if (!raw) return null
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = fromBase64(raw.trim())
  } catch {
    return null
  }
  if (bytes.length !== 32) return null
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** Null when the server has no key. The login is bound in, so a secret can't be moved to another account row. */
export async function seal(password: string, login: string): Promise<string | null> {
  const key = await secretKey()
  if (!key) return null
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = new TextEncoder().encode(password)
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(login) }, key, data),
  )
  return [SECRET_VERSION, toBase64(iv), toBase64(sealed)].join('.')
}

/** Null when it can't be opened: no key, another key, or tampered with. */
export async function unseal(secret: string, login: string): Promise<string | null> {
  const key = await secretKey()
  const [version, iv, sealed] = secret.split('.')
  if (!key || version !== SECRET_VERSION || !iv || !sealed) return null
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(iv), additionalData: new TextEncoder().encode(login) },
      key,
      fromBase64(sealed),
    )
    return new TextDecoder().decode(plain)
  } catch {
    return null
  }
}

export function hasSecretKey(): boolean {
  return Boolean(process.env.CALENDAR_SECRET_KEY)
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
}
