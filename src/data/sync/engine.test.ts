import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TrackMeDB } from '../dexie/db'
import { createRepositories } from '../index'
import { SignedOutError, type DataContext } from '../repositories'
import { FakeRemote, FakeServer } from './fakeRemote'

let dbCount = 0
const names: string[] = []

afterEach(async () => {
  for (const name of names.splice(0)) await Dexie.delete(name)
})

const pause = () => new Promise((r) => setTimeout(r, 3))

/** One browser: its own database, the shared server. */
async function device(server: FakeServer) {
  const dbName = `sync-test-${++dbCount}`
  names.push(dbName)
  let ctx: DataContext = { spaceId: '', userId: '' }
  const remote = new FakeRemote(server)
  const repos = createRepositories(() => ctx, { dbName, remote })
  /** What a page reload does: read the session, which sign-in may have switched. */
  const reload = async () => {
    const { space, user } = await repos.session.ensureLocal()
    ctx = { spaceId: space.id, userId: user.id }
    await repos.lists.ensureInbox()
    return { space, user }
  }
  await reload()
  return { repos, remote, reload, account: repos.account, dbName }
}

const titles = async (d: Awaited<ReturnType<typeof device>>) =>
  (await d.repos.tasks.getAll()).map((t) => t.title).sort()

describe('sign-up and sign-in', () => {
  it('uploads the first device and brings everything to a new one', async () => {
    const server = new FakeServer()
    const laptop = await device(server)
    const inbox = await laptop.repos.lists.ensureInbox()
    const tag = await laptop.repos.tags.create({ name: 'дом' })
    const work = await laptop.repos.lists.create({ name: 'Работа', defaultView: 'list', order: 0 })
    await laptop.repos.tasks.create({ title: 'Купить корм', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [tag.id], order: 0 })
    await laptop.repos.tasks.create({ title: 'Отчёт', notes: '', listId: work.id, status: 'active', priority: 2, tags: [], order: 0 })

    expect(await laptop.account.signUp('k@example.com', 'secret1', 'Алиса')).toEqual({ ok: true })
    const me = await laptop.reload()
    expect(me.user.name).toBe('Алиса')
    expect(await laptop.account.pendingChanges()).toBe(0)

    const phone = await device(server)
    expect(await phone.account.signIn('k@example.com', 'secret1')).toEqual({ ok: true })
    const there = await phone.reload()
    expect(there.space.id).toBe(me.space.id)
    expect(there.user.id).toBe(me.user.id)
    expect(await titles(phone)).toEqual(['Купить корм', 'Отчёт'])
    // The phone's own empty Inbox gave way to the account's.
    expect((await phone.repos.lists.getAll()).filter((l) => l.isInbox).map((l) => l.id)).toEqual([inbox.id])
    const feed = (await phone.repos.tasks.getAll()).find((t) => t.title === 'Купить корм')
    expect(feed?.createdAt).toBeInstanceOf(Date)
    expect(feed?.tags).toEqual([tag.id])
  })

  it('carries the time log and a running timer with their dates', async () => {
    const server = new FakeServer()
    const laptop = await device(server)
    const inbox = await laptop.repos.lists.ensureInbox()
    const start = new Date(Date.now() - 3_600_000)
    const entry = { start, end: new Date(start.getTime() + 1_500_000) }
    const timer = { mode: 'pomodoro' as const, phase: 'work' as const, startedAt: new Date(start.getTime() + 1_800_000), round: 1 }
    await laptop.repos.tasks.create({ title: 'Отчёт', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0, timeLog: [entry], timer })
    await laptop.account.signUp('k@example.com', 'secret1', 'Алиса')

    const phone = await device(server)
    await phone.account.signIn('k@example.com', 'secret1')
    await phone.reload()
    const [task] = await phone.repos.tasks.getAll()
    expect(task?.timeLog).toEqual([entry])
    expect(task?.timer).toEqual(timer)
  })

  it('reports a wrong password and a taken email', async () => {
    const server = new FakeServer()
    const a = await device(server)
    await a.account.signUp('k@example.com', 'secret1', 'К')
    const b = await device(server)
    expect(await b.account.signIn('k@example.com', 'nope')).toEqual({ ok: false, error: 'invalid-credentials' })
    expect(await b.account.signUp('k@example.com', 'secret1', 'К')).toEqual({ ok: false, error: 'email-taken' })
  })

  it('asks before mixing a device with its own tasks into the account; keeping merges Inbox and tags', async () => {
    const server = new FakeServer()
    const laptop = await device(server)
    const tag = await laptop.repos.tags.create({ name: 'Дом' })
    await laptop.repos.tasks.create({ title: 'С ноутбука', notes: '', listId: (await laptop.repos.lists.ensureInbox()).id, status: 'active', priority: 0, tags: [tag.id], order: 0 })
    await laptop.account.signUp('k@example.com', 'secret1', 'К')
    await laptop.reload()

    const phone = await device(server)
    const phoneTag = await phone.repos.tags.create({ name: 'дом' })
    await phone.repos.tasks.create({ title: 'С телефона', notes: '', listId: (await phone.repos.lists.ensureInbox()).id, status: 'active', priority: 0, tags: [phoneTag.id], order: 0 })

    expect(await phone.account.signIn('k@example.com', 'secret1')).toEqual({ ok: 'choose', deviceTasks: 1 })
    await phone.account.resolveDeviceData(true)
    await phone.reload()

    expect(await titles(phone)).toEqual(['С ноутбука', 'С телефона'])
    const lists = await phone.repos.lists.getAll()
    expect(lists.filter((l) => l.isInbox)).toHaveLength(1)
    expect((await phone.repos.tags.getAll()).map((t) => t.id)).toEqual([tag.id])
    const moved = (await phone.repos.tasks.getAll()).find((t) => t.title === 'С телефона')
    expect(moved?.tags).toEqual([tag.id])
    expect(moved?.listId).toBe(lists.find((l) => l.isInbox)?.id)

    await laptop.account.sync()
    expect(await titles(laptop)).toEqual(['С ноутбука', 'С телефона'])
  })

  it('a choice that failed for lack of network can be made again', async () => {
    const server = new FakeServer()
    const laptop = await device(server)
    await laptop.account.signUp('k@example.com', 'secret1', 'К')
    const phone = await device(server)
    await phone.repos.tags.create({ name: 'только тег' })
    expect(await phone.account.signIn('k@example.com', 'secret1')).toEqual({ ok: 'choose', deviceTasks: 0 })

    phone.remote.online = false
    await expect(phone.account.resolveDeviceData(true)).rejects.toThrow()
    phone.remote.online = true
    await phone.account.resolveDeviceData(true)
    await phone.reload()
    expect((await phone.repos.tags.getAll()).map((t) => t.name)).toEqual(['только тег'])
    expect(await phone.account.current()).toMatchObject({ email: 'k@example.com' })
  })

  it('dropping the device data leaves only the account', async () => {
    const server = new FakeServer()
    const laptop = await device(server)
    await laptop.repos.tasks.create({ title: 'Аккаунт', notes: '', listId: (await laptop.repos.lists.ensureInbox()).id, status: 'active', priority: 0, tags: [], order: 0 })
    await laptop.account.signUp('k@example.com', 'secret1', 'К')

    const phone = await device(server)
    await phone.repos.tasks.create({ title: 'Лишнее', notes: '', listId: (await phone.repos.lists.ensureInbox()).id, status: 'active', priority: 0, tags: [], order: 0 })
    await phone.account.signIn('k@example.com', 'secret1')
    await phone.account.resolveDeviceData(false)
    await phone.reload()
    expect(await titles(phone)).toEqual(['Аккаунт'])
    expect(await phone.account.pendingChanges()).toBe(0)
  })

  it.each([false, true])('can resolve device data whose ids collide with the account being signed into (keep=%s)', async (keep) => {
    const server = new FakeServer()
    const laptop = await device(server)
    const task = await laptop.repos.tasks.create({ title: 'Account', notes: '', listId: (await laptop.repos.lists.ensureInbox()).id, status: 'active', priority: 0, tags: [], order: 0 })
    await laptop.account.signUp('k@example.com', 'secret1', 'К')
    const phone = await device(server)
    const { space } = await phone.reload()
    const db = new TrackMeDB(phone.dbName)
    await db.tasks.put({ ...task, spaceId: space.id, title: 'Device copy' })
    db.close()
    expect(await phone.account.signIn('k@example.com', 'secret1')).toEqual({ ok: 'choose', deviceTasks: 1 })
    await phone.account.resolveDeviceData(keep)
    await phone.reload()
    expect(await phone.repos.tasks.getById(task.id)).toEqual(task)
    expect(await titles(phone)).toEqual(keep ? ['Account', 'Device copy'] : ['Account'])
  })

  it('merges an empty device with the legacy fixed Inbox id into an existing account', async () => {
    const server = new FakeServer()
    const laptop = await device(server)
    const phone = await device(server)
    for (const browser of [laptop, phone]) {
      const inbox = await browser.repos.lists.ensureInbox()
      const db = new TrackMeDB(browser.dbName)
      await db.lists.delete(inbox.id)
      await db.lists.put({ ...inbox, id: 'inbox' })
      await db.outbox.clear()
      db.close()
    }
    await laptop.account.signUp('k@example.com', 'secret1', 'К')
    expect(await phone.account.signIn('k@example.com', 'secret1')).toEqual({ ok: true })
    await phone.reload()
    expect((await phone.repos.lists.getAll()).filter((l) => l.isInbox).map((l) => l.id)).toEqual(['inbox'])
  })

  it('keeps colliding backup copies with their task, list, folder and tag relationships when merging', async () => {
    const server = new FakeServer()
    const laptop = await device(server)
    const folder = await laptop.repos.folders.create({ name: 'Folder', order: 0 })
    const list = await laptop.repos.lists.create({ name: 'List', folderId: folder.id, defaultView: 'list', order: 0 })
    const tag = await laptop.repos.tags.create({ name: 'Tag' })
    const parent = await laptop.repos.tasks.create({ title: 'Parent', notes: '', listId: list.id, status: 'active', priority: 0, tags: [tag.id], order: 0 })
    await laptop.repos.tasks.create({ ...parent, title: 'Child', parentId: parent.id })
    await laptop.account.signUp('k@example.com', 'secret1', 'К')
    const { data } = await laptop.repos.backup.exportAll()
    const phone = await device(server)
    const { space } = await phone.reload()
    const here = <T extends { spaceId: string }>(rows: T[]) => rows.map((row) => ({ ...row, spaceId: space.id }))
    await phone.repos.backup.replaceAll({
      ...data,
      tasks: here(data.tasks).map((t) => ({ ...t, title: `Device ${t.title}` })),
      lists: here(data.lists), folders: here(data.folders),
      tags: here(data.tags).map((t) => ({ ...t, name: 'Device tag' })),
    })
    await phone.account.signIn('k@example.com', 'secret1')
    await phone.account.resolveDeviceData(true)
    await phone.reload()
    const tasks = await phone.repos.tasks.getAll()
    expect(tasks.map((t) => t.title).sort()).toEqual(['Child', 'Device Child', 'Device Parent', 'Parent'])
    const copy = tasks.find((t) => t.title === 'Device Parent')
    const child = tasks.find((t) => t.title === 'Device Child')
    expect(copy?.id).not.toBe(parent.id)
    expect(child?.parentId).toBe(copy?.id)
    expect(copy?.listId).not.toBe(list.id)
    const copiedList = (await phone.repos.lists.getAll()).find((l) => l.id === copy?.listId)
    expect(copiedList?.folderId).toBeTruthy()
    expect(copiedList?.folderId).not.toBe(folder.id)
    expect((await phone.repos.folders.getAll()).some((f) => f.id === copiedList?.folderId)).toBe(true)
    expect(copy?.tags).toEqual([(await phone.repos.tags.getAll()).find((t) => t.name === 'Device tag')?.id])
  })
})

describe('sync', () => {
  async function pair() {
    const server = new FakeServer()
    const laptop = await device(server)
    await laptop.account.signUp('k@example.com', 'secret1', 'К')
    await laptop.reload()
    const phone = await device(server)
    await phone.account.signIn('k@example.com', 'secret1')
    await phone.reload()
    const inbox = await laptop.repos.lists.ensureInbox()
    return { server, laptop, phone, inbox }
  }

  it('carries edits and deletions both ways, and a deletion stays deleted', async () => {
    const { laptop, phone, inbox } = await pair()
    const task = await laptop.repos.tasks.create({ title: 'Позвонить', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0 })
    expect(await laptop.account.sync()).toMatchObject({ pushed: 1 })
    expect(await phone.account.sync()).toMatchObject({ pulled: 1 })

    await pause()
    await phone.repos.tasks.update(task.id, { title: 'Позвонить маме' })
    await phone.account.sync()
    await laptop.account.sync()
    expect(await titles(laptop)).toEqual(['Позвонить маме'])

    await pause()
    await laptop.repos.tasks.delete(task.id)
    await laptop.account.sync()
    await phone.account.sync()
    expect(await titles(phone)).toEqual([])
    // Nothing on the phone brings it back.
    await phone.account.sync()
    await laptop.account.sync()
    expect(await titles(laptop)).toEqual([])
  })

  it('a second sync with nothing new changes nothing', async () => {
    const { laptop } = await pair()
    await laptop.account.sync()
    expect(await laptop.account.sync()).toEqual({ pushed: 0, pulled: 0 })
  })

  it('the later edit wins when both devices changed the same task offline', async () => {
    const { laptop, phone, inbox } = await pair()
    const task = await laptop.repos.tasks.create({ title: 'Исходное', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0 })
    await laptop.account.sync()
    await phone.account.sync()

    laptop.remote.online = false
    phone.remote.online = false
    await pause()
    await laptop.repos.tasks.update(task.id, { title: 'С ноутбука' })
    await pause()
    await phone.repos.tasks.update(task.id, { title: 'С телефона' })

    phone.remote.online = true
    laptop.remote.online = true
    // The older edit arrives last and still loses.
    await phone.account.sync()
    await laptop.account.sync()
    await phone.account.sync()
    expect(await titles(laptop)).toEqual(['С телефона'])
    expect(await titles(phone)).toEqual(['С телефона'])
  })

  it('keeps changes made offline and sends them later', async () => {
    const { laptop, phone, inbox } = await pair()
    laptop.remote.online = false
    await laptop.repos.tasks.create({ title: 'В метро', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0 })
    await expect(laptop.account.sync()).rejects.toThrow()
    expect(await laptop.account.pendingChanges()).toBe(1)

    laptop.remote.online = true
    await laptop.account.sync()
    await phone.account.sync()
    expect(await titles(phone)).toEqual(['В метро'])
  })

  it('a device clock running ahead does not win forever', async () => {
    const { server, laptop, phone, inbox } = await pair()
    const task = await laptop.repos.tasks.create({ title: 'А', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0 })
    await laptop.account.sync()
    await phone.account.sync()

    // The laptop's clock is an hour ahead; the server's is right.
    const hour = 3_600_000
    vi.setSystemTime(Date.now() + hour)
    server.offsetMs = -hour
    await laptop.repos.tasks.update(task.id, { title: 'Из будущего' })
    await laptop.account.sync()
    vi.useRealTimers()
    server.offsetMs = 0

    await pause()
    await phone.account.sync()
    await phone.repos.tasks.update(task.id, { title: 'Сейчас' })
    await phone.account.sync()
    await laptop.account.sync()
    // Without the server's cap the laptop's edit would be stamped an hour ahead and beat this one.
    expect(await titles(laptop)).toEqual(['Сейчас'])
  })

  it('another account with the same record ids keeps its own copies', async () => {
    const { server, laptop, inbox } = await pair()
    const task = await laptop.repos.tasks.create({ title: 'Моя', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0 })
    await laptop.account.sync()
    const { data } = await laptop.repos.backup.exportAll()

    // A tester restores that backup and signs up: same ids, different account.
    const tester = await device(server)
    // What restoring a file does: the records move into this device's space.
    const { space } = await tester.reload()
    const here = <T extends { spaceId: string }>(rows: T[]) => rows.map((r) => ({ ...r, spaceId: space.id }))
    await tester.repos.backup.replaceAll({
      ...data,
      tasks: here(data.tasks),
      lists: here(data.lists),
      folders: here(data.folders),
      tags: here(data.tags),
    })
    await tester.account.signUp('t@example.com', 'secret1', 'Т')
    await tester.reload()
    await tester.repos.tasks.update(task.id, { title: 'Его' })
    await tester.account.sync()

    const testerPhone = await device(server)
    await testerPhone.account.signIn('t@example.com', 'secret1')
    await testerPhone.reload()
    expect(await titles(testerPhone)).toEqual(['Его'])
    await laptop.account.sync()
    expect(await titles(laptop)).toEqual(['Моя'])
  })

  it('throws SignedOutError when the server forgets the session', async () => {
    const { laptop } = await pair()
    laptop.remote.expireSession()
    await expect(laptop.account.sync()).rejects.toBeInstanceOf(SignedOutError)
  })

  it('signing out wipes the device; signing in again restores it', async () => {
    const { laptop, inbox } = await pair()
    await laptop.repos.tasks.create({ title: 'Важное', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0 })
    // Downloaded calendars hold the account's meetings: they go too.
    const db = new TrackMeDB(laptop.dbName)
    await db.calendars.put({ id: 'c1', name: 'Работа', host: 'calendar.google.com', ics: 'BEGIN:VCALENDAR' })
    db.close()
    await laptop.account.signOut()
    expect(await laptop.account.current()).toBeNull()
    expect(await laptop.repos.calendars.cached()).toEqual([])
    await laptop.reload()
    expect(await titles(laptop)).toEqual([])

    expect(await laptop.account.signIn('k@example.com', 'secret1')).toEqual({ ok: true })
    await laptop.reload()
    expect(await titles(laptop)).toEqual(['Важное'])
  })
})

describe('email confirmation', () => {
  it('signs in only after confirming, with the name given at sign-up, on any device', async () => {
    const server = new FakeServer()
    server.confirmEmail = true
    const laptop = await device(server)
    expect(await laptop.account.signUp('k@example.com', 'secret12', 'Алиса')).toEqual({ ok: false, error: 'confirm-email' })
    expect(await laptop.account.signIn('k@example.com', 'secret12')).toEqual({ ok: false, error: 'confirm-email' })
    expect(await laptop.account.current()).toBeNull()
    expect(await laptop.account.resendConfirmation('k@example.com')).toBeNull()

    const created = server.accounts.get('k@example.com')
    if (created) created.confirmed = true
    const phone = await device(server)
    expect(await phone.account.signIn('k@example.com', 'secret12')).toEqual({ ok: true })
    expect((await phone.reload()).user.name).toBe('Алиса')
  })
})

describe('password reset', () => {
  const back = 'https://track.example/settings'

  async function forgetful() {
    const server = new FakeServer()
    const laptop = await device(server)
    const inbox = await laptop.repos.lists.ensureInbox()
    await laptop.repos.tasks.create({ title: 'Отчёт', notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0 })
    await laptop.account.signUp('k@example.com', 'secret1', 'Алиса')
    await laptop.reload()
    return { server, laptop }
  }

  it('a link opened on a new device sets the password, then the user signs in as usual', async () => {
    const { server } = await forgetful()
    const phone = await device(server)
    expect(await phone.account.requestPasswordReset('k@example.com', back)).toBeNull()
    const [mail] = server.mail
    expect(mail?.redirectTo).toBe(back)

    expect(await phone.account.openRecoveryLink(mail?.hash ?? '')).toEqual({ kind: 'ready', email: 'k@example.com' })
    expect(await phone.account.setNewPassword('новый-пароль')).toEqual({ ok: true, signedIn: false })
    // Not pulled into the account by the link alone.
    expect(await phone.account.current()).toBeNull()

    expect(await phone.account.signIn('k@example.com', 'secret1')).toMatchObject({ ok: false, error: 'invalid-credentials' })
    expect(await phone.account.signIn('k@example.com', 'новый-пароль')).toEqual({ ok: true })
    await phone.reload()
    expect(await titles(phone)).toEqual(['Отчёт'])
  })

  it("someone else's reset link can't take over a device signed in to another account", async () => {
    const { server, laptop } = await forgetful()
    const stranger = await device(server)
    await stranger.account.signUp('x@example.com', 'secret2', 'Чужой')
    await stranger.account.requestPasswordReset('x@example.com', back)
    const strangersLink = server.mail.find((m) => m.email === 'x@example.com')?.hash ?? ''

    expect(await laptop.account.openRecoveryLink(strangersLink)).toEqual({ kind: 'failed', error: 'other-account' })
    expect(await laptop.account.setNewPassword('захват12')).toMatchObject({ ok: false, error: 'link-expired' })
    // The laptop's own session is untouched.
    await expect(laptop.account.sync()).resolves.toBeDefined()
  })

  it('a used link and an error from the server read as expired; other addresses are ignored', async () => {
    const { server } = await forgetful()
    const phone = await device(server)
    await phone.account.requestPasswordReset('k@example.com', back)
    const hash = server.mail[0]?.hash ?? ''
    await phone.account.openRecoveryLink(hash)
    expect(await phone.account.openRecoveryLink(hash)).toEqual({ kind: 'failed', error: 'link-expired' })
    expect(await phone.account.openRecoveryLink('#error=access_denied&error_code=otp_expired')).toEqual({ kind: 'failed', error: 'link-expired' })
    expect(await phone.account.openRecoveryLink('')).toEqual({ kind: 'none' })
    expect(await phone.account.setNewPassword('другой1')).toMatchObject({ ok: false, error: 'link-expired' })
  })

  it('leaving a reset link unused drops its session and keeps the password', async () => {
    const { server } = await forgetful()
    const phone = await device(server)
    await phone.account.requestPasswordReset('k@example.com', back)
    await phone.account.openRecoveryLink(server.mail[0]?.hash ?? '')
    await phone.account.cancelRecovery()
    expect(await phone.account.setNewPassword('новый-пароль')).toMatchObject({ ok: false, error: 'link-expired' })
    expect(await phone.remote.authUser()).toBeNull()
    expect(await phone.account.signIn('k@example.com', 'secret1')).toEqual({ ok: true })
  })

  it('on a device already signed in to the account it just changes the password', async () => {
    const { server, laptop } = await forgetful()
    await laptop.account.requestPasswordReset('k@example.com', back)
    await laptop.account.openRecoveryLink(server.mail[0]?.hash ?? '')
    expect(await laptop.account.setNewPassword('новый-пароль')).toEqual({ ok: true, signedIn: true })
    expect(await laptop.account.current()).toMatchObject({ email: 'k@example.com' })
    await expect(laptop.account.sync()).resolves.toBeDefined()
  })
})


describe('a browser used by two people', () => {
  /** Alice's browser, her session dropped by the server; Boris has an account of his own. */
  async function expired() {
    const server = new FakeServer()
    const boris = await device(server)
    await boris.account.signUp('b@example.com', 'secret1', 'Борис')
    await boris.reload()
    const shared = await device(server)
    await shared.account.signUp('a@example.com', 'secret1', 'Алиса')
    await shared.reload()
    const inbox = await shared.repos.lists.ensureInbox()
    const add = (title: string) =>
      shared.repos.tasks.create({ title, notes: '', listId: inbox.id, status: 'active', priority: 0, tags: [], order: 0 })
    await add('Алисино')
    await shared.account.sync()
    const db = new TrackMeDB(shared.dbName)
    await db.calendars.put({ id: 'c1', name: 'Алисин', host: 'calendar.google.com', ics: 'BEGIN:VCALENDAR' })
    db.close()
    shared.remote.expireSession()
    return { server, boris, shared, add }
  }
  const cloud = (server: FakeServer, title: string) => [...server.records.values()].filter((r) => r.data?.title === title)

  it('never offers one account’s tasks to another', async () => {
    const { server, boris, shared } = await expired()
    expect(await shared.account.signIn('b@example.com', 'secret1')).toEqual({ ok: true })
    await shared.reload()
    expect(await titles(shared)).toEqual([])
    expect(await shared.repos.calendars.cached()).toEqual([])
    await boris.account.sync()
    expect(await titles(boris)).toEqual([])
    expect(cloud(server, 'Алисино')).toHaveLength(1)
  })

  it('a new account does not take over the identity left on the device', async () => {
    const { server, shared } = await expired()
    expect(await shared.account.signUp('c@example.com', 'secret1', 'Вера')).toEqual({ ok: true })
    const { user } = await shared.reload()
    expect(server.profiles.filter((p) => p.id === user.id)).toHaveLength(1)
    expect(await titles(shared)).toEqual([])
  })

  it('asks before dropping unsent changes, and can only drop or leave them', async () => {
    const { server, shared, add } = await expired()
    await add('Не отправлено')
    expect(await shared.account.signIn('b@example.com', 'secret1')).toEqual({ ok: 'other-account', unsent: 1 })
    await expect(shared.account.resolveDeviceData(true)).rejects.toThrow()
    await shared.account.cancelSignIn()
    expect(shared.remote.authId).toBeNull()
    expect(await titles(shared)).toEqual(['Алисино', 'Не отправлено'])

    // Alice comes back: her change goes out.
    expect(await shared.account.signIn('a@example.com', 'secret1')).toEqual({ ok: true })
    expect(cloud(server, 'Не отправлено')).toHaveLength(1)

    shared.remote.expireSession()
    await add('Ещё одно')
    await shared.account.signIn('b@example.com', 'secret1')
    await shared.account.resolveDeviceData(false)
    await shared.reload()
    expect(await titles(shared)).toEqual([])
    expect(cloud(server, 'Ещё одно')).toEqual([])
    expect(await shared.account.current()).toMatchObject({ email: 'b@example.com' })
  })

  it('a download in another tab does not bring the tasks back after signing out', async () => {
    const { server, shared } = await expired()
    await shared.account.signIn('a@example.com', 'secret1')
    for (const r of server.records.values()) r.updated_at = new Date(Date.now() + 1000).toISOString()
    const remote = new FakeRemote(server)
    remote.authId = shared.remote.authId
    const tab = createRepositories(() => ({ spaceId: '', userId: '' }), { dbName: shared.dbName, remote })
    const pull = remote.pull.bind(remote)
    vi.spyOn(remote, 'pull').mockImplementation(async (spaceId) => {
      const rows = await pull(spaceId, null)
      await shared.account.signOut()
      return rows
    })
    await expect(tab.account.sync()).rejects.toThrow(SignedOutError)
    expect(await titles(shared)).toEqual([])
    expect(await shared.account.current()).toBeNull()
  })
})
