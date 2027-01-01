import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { TrackMeDB } from '../dexie/db'
import type { CalendarError } from '../repositories'
import { CalendarSync, type AccountOutcome, type CalendarRemote, type FeedOutcome, type RemoteCalendar, type RemoteCalendarAccount } from './calendars'

const GOOGLE = 'https://calendar.google.com/calendar/ical/me/private-x/basic.ics'
const ICS = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR'

/** The account's subscriptions and what each link answers right now. */
class FakeCalendars implements CalendarRemote {
  rows: RemoteCalendar[] = []
  answers = new Map<string, FeedOutcome>()
  next = 1
  async listCalendars() {
    return [...this.rows]
  }
  async addCalendar(name: string, url: string) {
    const row = { id: `c${this.next++}`, name, url }
    this.rows.push(row)
    return row
  }
  async removeCalendar(id: string) {
    this.rows = this.rows.filter((r) => r.id !== id)
  }
  async fetchFeed(id: string): Promise<FeedOutcome> {
    return this.answers.get(this.rows.find((r) => r.id === id)?.url ?? '') ?? { ok: false, error: 'unreachable' }
  }
  accounts: RemoteCalendarAccount[] = []
  /** What Apple answers for each account id. */
  accountAnswers = new Map<string, AccountOutcome>()
  /** The app-specific password Apple accepts. */
  applePassword = 'abcd-efgh-ijkl-mnop'
  async listAccounts() {
    return [...this.accounts]
  }
  async connectICloud(login: string, password: string) {
    if (password !== this.applePassword) return { ok: false as const, error: 'bad-credentials' as const }
    const id = `a${this.next++}`
    this.accounts.push({ id, provider: 'icloud', login })
    return { ok: true as const, id }
  }
  async removeAccount(id: string) {
    this.accounts = this.accounts.filter((a) => a.id !== id)
  }
  async fetchAccount(id: string): Promise<AccountOutcome> {
    return this.accountAnswers.get(id) ?? { ok: false, error: 'unreachable' }
  }
}

const dbs: TrackMeDB[] = []
async function setup() {
  const db = new TrackMeDB(`calendars-${dbs.length}`)
  dbs.push(db)
  const remote = new FakeCalendars()
  await db.open()
  await db.meta.put({ key: 'account', authUserId: 'u1', email: 'k@example.com' })
  return { db, remote, service: new CalendarSync(db, remote, () => new Date('2026-10-07T10:00:00Z')) }
}



afterEach(async () => {
  for (const db of dbs.splice(0)) await Dexie.delete(db.name)
})

const fail = (error: CalendarError): FeedOutcome => ({ ok: false, error })

describe('CalendarSync', () => {
  it('adds a calendar that downloads and keeps a copy on the device', async () => {
    const { remote, service } = await setup()
    remote.answers.set(GOOGLE, { ok: true, ics: ICS })
    expect(await service.add('Работа', `  ${GOOGLE} `)).toBeNull()
    expect(await service.cached()).toEqual([
      { subscription: { id: 'c1', name: 'Работа', host: 'calendar.google.com', fetchedAt: new Date('2026-10-07T10:00:00Z') }, ics: ICS },
    ])
  })

  it('refuses a link from elsewhere without asking the server', async () => {
    const { remote, service } = await setup()
    expect(await service.add('x', 'https://example.com/cal.ics')).toBe('not-allowed')
    expect(remote.rows).toEqual([])
  })

  it('does not keep a subscription whose calendar does not download', async () => {
    const { remote, service } = await setup()
    remote.answers.set(GOOGLE, fail('not-calendar'))
    expect(await service.add('Работа', GOOGLE)).toBe('not-calendar')
    expect(remote.rows).toEqual([])
    expect(await service.cached()).toEqual([])
  })

  it('a failed refresh keeps the last copy and says why; one removed elsewhere goes', async () => {
    const { remote, service } = await setup()
    remote.answers.set(GOOGLE, { ok: true, ics: ICS })
    await service.add('Работа', GOOGLE)
    remote.answers.set(GOOGLE, fail('feed-gone'))
    const [feed] = await service.refresh()
    expect(feed).toMatchObject({ ics: ICS, subscription: { error: 'feed-gone', fetchedAt: new Date('2026-10-07T10:00:00Z') } })

    remote.rows = []
    expect(await service.refresh()).toEqual([])
    expect(await service.cached()).toEqual([])
  })

  it('a download that finishes after sign-out does not bring the meetings back', async () => {
    const { db, remote, service } = await setup()
    remote.answers.set(GOOGLE, { ok: true, ics: ICS })
    await service.add('Работа', GOOGLE)
    // Sign-out wipes the device while the refresh is still downloading.
    remote.fetchFeed = async () => {
      await db.transaction('rw', [db.calendars, db.meta], async () => {
        await db.calendars.clear()
        await db.meta.delete('account')
      })
      return { ok: true, ics: ICS }
    }
    expect(await service.refresh()).toEqual([])
    expect(await db.calendars.count()).toBe(0)
  })

  it('a download started for one account is not saved after switching to another', async () => {
    const { db, remote, service } = await setup()
    remote.answers.set(GOOGLE, { ok: true, ics: ICS })
    await service.add('Работа', GOOGLE)
    remote.fetchFeed = async () => {
      await db.transaction('rw', [db.calendars, db.meta], async () => {
        await db.calendars.clear()
        await db.meta.put({ key: 'account', authUserId: 'u2', email: 'other@example.com' })
      })
      return { ok: true, ics: ICS }
    }
    expect(await service.refresh()).toEqual([])
    expect(await db.calendars.count()).toBe(0)
  })

  it('a calendar added while a refresh is downloading stays', async () => {
    const { remote, service } = await setup()
    const OTHER = 'https://calendar.google.com/calendar/ical/me/private-y/basic.ics'
    remote.answers.set(GOOGLE, { ok: true, ics: ICS })
    remote.answers.set(OTHER, { ok: true, ics: ICS })
    await service.add('Работа', GOOGLE)
    const fetchFeed = remote.fetchFeed.bind(remote)
    let release = () => {}
    const slow = new Promise<void>((r) => (release = r))
    remote.fetchFeed = async (id) => {
      if (id === 'c1') await slow
      return fetchFeed(id)
    }
    const refreshing = service.refresh()
    const adding = service.add('Дом', OTHER)
    release()
    await Promise.all([refreshing, adding])
    expect((await service.cached()).map((f) => f.subscription.name).sort()).toEqual(['Дом', 'Работа'])
  })

  it('connects iCloud and brings every calendar of the account, each under a stable id', async () => {
    const { remote, service } = await setup()
    remote.accountAnswers.set('a1', {
      ok: true,
      calendars: [
        { key: '/1/calendars/home/', name: 'Личное', ics: ICS },
        { key: '/1/calendars/family/', name: 'Семейное', ics: ICS },
      ],
    })
    expect(await service.connectICloud('me@icloud.com', 'MyMainPassword1!')).toBe('bad-password')
    expect(await service.connectICloud('Me@iCloud.com ', 'wron-gpas-swor-dxxx')).toBe('bad-credentials')
    expect(await service.connectICloud('Me@iCloud.com ', 'abcd-efgh-ijkl-mnop')).toBeNull()
    const cached = await service.cached()
    expect(cached.map((f) => [f.subscription.id, f.subscription.name, f.subscription.account?.login])).toEqual([
      ['a1:/1/calendars/family/', 'Семейное', 'me@icloud.com'],
      ['a1:/1/calendars/home/', 'Личное', 'me@icloud.com'],
    ])

    // Apple stops answering: the meetings stay, marked; then the account is disconnected.
    remote.accountAnswers.set('a1', { ok: false, error: 'bad-credentials' })
    expect((await service.refresh()).map((f) => [f.subscription.name, f.subscription.error, !!f.ics]).sort()).toEqual([
      ['Личное', 'bad-credentials', true],
      ['Семейное', 'bad-credentials', true],
    ])
    await service.removeAccount('a1')
    expect(await service.cached()).toEqual([])
    expect(remote.accounts).toEqual([])
  })
})
