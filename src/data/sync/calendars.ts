import { feedHost, feedName, isAppPassword, normalizeFeedUrl } from '@/domain/calendarFeeds'
import type { CalendarRow, TrackMeDB } from '../dexie/db'
import type { CalendarError, CalendarFeed, CalendarService } from '../repositories'

/** A subscription as the server keeps it; see supabase/003_calendars.sql. */
export interface RemoteCalendar {
  id: string
  name: string
  url: string
}

export type FeedOutcome = { ok: true; ics: string } | { ok: false; error: CalendarError }

/** A connected account as the server keeps it, without its secret; see supabase/007_calendar_accounts.sql. */
export interface RemoteCalendarAccount {
  id: string
  provider: 'icloud'
  login: string
}

/** One calendar of a connected account. `key` stays the same from one download to the next. */
export interface AccountCalendar {
  key: string
  name: string
  ics: string
}

export type AccountOutcome = { ok: true; calendars: AccountCalendar[] } | { ok: false; error: CalendarError }

/** What the calendar service needs from the server: the account's subscriptions, connected accounts and the proxy. */
export interface CalendarRemote {
  listCalendars(): Promise<RemoteCalendar[]>
  addCalendar(name: string, url: string): Promise<RemoteCalendar>
  removeCalendar(id: string): Promise<void>
  /** Downloads the calendar through the proxy; the server reads the link itself. */
  fetchFeed(id: string): Promise<FeedOutcome>
  listAccounts(): Promise<RemoteCalendarAccount[]>
  /** The proxy checks the password with Apple and keeps it encrypted; returns the account id. */
  connectICloud(login: string, password: string): Promise<{ ok: true; id: string } | { ok: false; error: CalendarError }>
  removeAccount(id: string): Promise<void>
  /** Every event calendar of the account, through the proxy. */
  fetchAccount(id: string): Promise<AccountOutcome>
}

/** Row id of an account's calendar: unique on the device, the same across downloads. */
const accountRowId = (accountId: string, key: string) => `${accountId}:${key}`

const feedOf = ({ ics, ...subscription }: CalendarRow): CalendarFeed => (ics === undefined ? { subscription } : { subscription, ics })

/** «iCloud» for showing; the account's address is shown next to it in the settings. */
const ICLOUD_HOST = 'iCloud'

export class CalendarSync implements CalendarService {
  private readonly db: TrackMeDB
  private readonly remote: CalendarRemote | null
  private readonly now: () => Date
  /** Refresh, add and remove run one at a time: a refresh writes the whole list it read, and would drop a calendar added meanwhile. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(db: TrackMeDB, remote: CalendarRemote | null, now: () => Date = () => new Date()) {
    this.db = db
    this.remote = remote
    this.now = now
  }

  get available() {
    return this.remote !== null
  }

  async cached(): Promise<CalendarFeed[]> {
    return (await this.db.calendars.toArray()).map(feedOf)
  }

  refresh(): Promise<CalendarFeed[]> {
    return this.exclusive(() => this.refreshNow())
  }

  private async refreshNow(): Promise<CalendarFeed[]> {
    if (!this.remote) return []
    const remote = this.remote
    const owner = await this.owner()
    const [list, accounts] = await Promise.all([remote.listCalendars(), remote.listAccounts()])
    const before = new Map((await this.db.calendars.toArray()).map((row) => [row.id, row]))
    const fromAccounts = await Promise.all(accounts.map((account) => this.accountRows(account, before)))
    const subscribed = await Promise.all(
      list.map(async ({ id, name, url }): Promise<CalendarRow> => {
        const outcome = await remote.fetchFeed(id)
        const host = feedHost(url)
        // Named as in the calendar itself; the saved name only until the file says otherwise.
        if (outcome.ok) return { id, name: feedName(outcome.ics) ?? name, host, ics: outcome.ics, fetchedAt: this.now() }
        const { ics, fetchedAt } = before.get(id) ?? {}
        return { id, name, host, error: outcome.error, ...(ics === undefined ? {} : { ics }), ...(fetchedAt ? { fetchedAt } : {}) }
      }),
    )
    const rows = [...subscribed, ...fromAccounts.flat()]
    // Replaced whole: a calendar removed on another device leaves this one too.
    const kept = await this.whileSignedIn(owner, async () => {
      await this.db.calendars.clear()
      await this.db.calendars.bulkPut(rows)
    })
    return kept ? rows.map(feedOf) : []
  }

  add(name: string, url: string): Promise<CalendarError | null> {
    return this.exclusive(() => this.addNow(name, url))
  }

  private async addNow(name: string, url: string): Promise<CalendarError | null> {
    if (!this.remote) return 'unknown'
    const normalized = normalizeFeedUrl(url)
    if (!normalized) return 'not-allowed'
    const owner = await this.owner()
    let created: RemoteCalendar
    try {
      created = await this.remote.addCalendar(name.trim() || feedHost(normalized), normalized)
    } catch {
      return 'network'
    }
    const outcome = await this.remote.fetchFeed(created.id)
    if (!outcome.ok) {
      // A link that doesn't download now would only show an error forever: don't keep it.
      await this.remote.removeCalendar(created.id).catch(() => {})
      return outcome.error
    }
    const row = { id: created.id, name: feedName(outcome.ics) ?? created.name, host: feedHost(normalized), ics: outcome.ics, fetchedAt: this.now() }
    return (await this.whileSignedIn(owner, () => this.db.calendars.put(row))) ? null : 'signed-out'
  }

  /** A connected account's calendars; when it can't be read, the last copies stay, marked with the error. */
  private async accountRows(account: RemoteCalendarAccount, before: Map<string, CalendarRow>): Promise<CalendarRow[]> {
    const remote = this.remote
    if (!remote) return []
    const owner = { id: account.id, login: account.login }
    const outcome = await remote.fetchAccount(account.id)
    if (outcome.ok) {
      return outcome.calendars.map(({ key, name, ics }) => ({
        id: accountRowId(account.id, key),
        name,
        host: ICLOUD_HOST,
        account: owner,
        ics,
        fetchedAt: this.now(),
      }))
    }
    const kept = [...before.values()].filter((row) => row.account?.id === account.id)
    // Nothing downloaded yet: one row still shows the account, so it can be disconnected.
    if (!kept.length) return [{ id: accountRowId(account.id, ''), name: account.login, host: ICLOUD_HOST, account: owner, error: outcome.error }]
    return kept.map((row) => ({ ...row, error: outcome.error }))
  }

  connectICloud(login: string, password: string): Promise<CalendarError | null> {
    return this.exclusive(async () => {
      if (!this.remote) return 'unknown'
      // The main Apple ID password must not even leave the device.
      if (!isAppPassword(password)) return 'bad-password'
      const owner = await this.owner()
      let connected: Awaited<ReturnType<CalendarRemote['connectICloud']>>
      try {
        connected = await this.remote.connectICloud(login.trim(), password.trim())
      } catch {
        return 'network'
      }
      if (!connected.ok) return connected.error
      const rows = await this.accountRows({ id: connected.id, provider: 'icloud', login: login.trim().toLowerCase() }, new Map())
      const kept = await this.whileSignedIn(owner, async () => {
        await this.db.calendars.where('id').startsWith(`${connected.id}:`).delete()
        await this.db.calendars.bulkPut(rows)
      })
      return kept ? null : 'signed-out'
    })
  }

  removeAccount(id: string): Promise<void> {
    return this.exclusive(async () => {
      await this.remote?.removeAccount(id)
      await this.db.calendars.where('id').startsWith(`${id}:`).delete()
    })
  }

  /** The account the device is signed in to, by its auth id. */
  private async owner(): Promise<string | undefined> {
    return (await this.db.getMeta('account'))?.authUserId
  }

  /**
   * Writes downloaded meetings only if the device is still signed in to the account
   * the download started for, checked in the same transaction: a download that
   * finishes after sign-out, or after signing in to another account, must not put
   * the first account's meetings on the device.
   */
  private async whileSignedIn(owner: string | undefined, write: () => Promise<unknown>): Promise<boolean> {
    return this.db.transaction('rw', [this.db.calendars, this.db.meta], async () => {
      if (!owner || (await this.owner()) !== owner) return false
      await write()
      return true
    })
  }

  remove(id: string): Promise<void> {
    return this.exclusive(async () => {
      await this.remote?.removeCalendar(id)
      await this.db.calendars.delete(id)
    })
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => {})
    return result
  }
}
