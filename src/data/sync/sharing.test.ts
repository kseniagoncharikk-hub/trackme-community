import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { createRepositories } from '../index'
import type { DataContext } from '../repositories'
import { FakeRemote, FakeServer } from './fakeRemote'

let dbCount = 0
const names: string[] = []

afterEach(async () => {
  for (const name of names.splice(0)) await Dexie.delete(name)
})

/** A signed-in browser of one person. */
async function person(server: FakeServer, email: string, name: string) {
  const dbName = `sharing-test-${++dbCount}`
  names.push(dbName)
  let ctx: DataContext = { spaceId: '', userId: '' }
  const remote = new FakeRemote(server)
  const repos = createRepositories(() => ctx, { dbName, remote })
  const reload = async () => {
    const { space, user } = await repos.session.ensureLocal()
    ctx = { spaceId: space.id, userId: user.id }
    await repos.lists.ensureInbox()
    return { space, user }
  }
  await reload()
  expect(await repos.account.signUp(email, 'secret1', name)).toEqual({ ok: true })
  const { space, user } = await reload()
  return { repos, remote, me: user, personal: space.id }
}

const task = (listId: string, title: string, extra: Record<string, unknown> = {}) => ({
  title,
  notes: '',
  listId,
  status: 'active' as const,
  priority: 0 as const,
  tags: [],
  order: 0,
  ...extra,
})

/** Alice shares «STUDIO» with Anna, who accepts. */
async function sharedStudio(role: 'editor' | 'viewer' = 'editor') {
  const server = new FakeServer()
  const alice = await person(server, 'k@example.com', 'Алиса')
  const anna = await person(server, 'anna@example.com', 'Анна')

  const studio = await alice.repos.lists.create({ name: 'STUDIO', defaultView: 'list', order: 0 })
  const brief = await alice.repos.tasks.create(task(studio.id, 'Бриф'))
  await alice.repos.tasks.create(task(studio.id, 'Шаг', { parentId: brief.id }))
  await alice.repos.account.sync()

  const ids = await alice.repos.sharing.share('list', studio.id)
  const shared = await alice.repos.lists.getById(ids.get(studio.id) ?? '')
  if (!shared) throw new Error('no shared list')
  await alice.repos.account.sync()

  const invite = await alice.repos.sharing.invite(shared.spaceId, 'Anna@example.com', role, 'STUDIO')
  expect(invite).toMatchObject({ kind: 'sent' })
  // Anna's account is older than the invitation: it shows up inside her TrackMe.
  const { incoming } = await anna.repos.sharing.invites()
  expect(incoming).toEqual([{ id: expect.any(String), spaceName: 'STUDIO', inviterName: 'Алиса', role }])
  await anna.repos.sharing.accept(incoming[0]?.id ?? '')
  await anna.repos.account.sync()
  return { server, alice, anna, list: shared }
}

const titles = async (p: Awaited<ReturnType<typeof person>>) => (await p.repos.tasks.getAll()).map((t) => t.title).sort()

describe('sharing a list', () => {
  it('moves the list with its tasks into a shared space the invited person then sees', async () => {
    const { server, alice, anna, list } = await sharedStudio()

    expect(list.spaceId).not.toBe(alice.personal)
    expect(await titles(anna)).toEqual(['Бриф', 'Шаг'])
    const tasks = await anna.repos.tasks.getAll()
    const parent = tasks.find((t) => t.title === 'Бриф')
    expect(tasks.find((t) => t.title === 'Шаг')?.parentId).toBe(parent?.id)
    // Nothing of it is left in Alice's personal space on the server.
    const personalRows = [...server.records.values()].filter((r) => r.space_id === alice.personal && !r.deleted && r.kind !== 'list')
    expect(personalRows).toEqual([])
    const inStudio = (await anna.repos.sharing.members()).filter((m) => m.spaceId === list.spaceId)
    expect(Object.fromEntries(inStudio.map((m) => [m.userId, m.role]))).toEqual({ [alice.me.id]: 'owner', [anna.me.id]: 'editor' })
    expect((await anna.repos.sharing.users()).map((u) => u.name).sort()).toEqual(['Алиса', 'Анна'])
  })

  it('both can change tasks and assign each other', async () => {
    const { alice, anna, list } = await sharedStudio()
    const [brief] = (await anna.repos.tasks.getAll()).filter((t) => t.title === 'Бриф')
    if (!brief) throw new Error('no task')
    await anna.repos.tasks.update(brief.id, { assignedTo: alice.me.id, title: 'Бриф готов' })
    await anna.repos.tasks.create(task(list.id, 'Новая от Анны'))
    await anna.repos.account.sync()
    await alice.repos.account.sync()

    expect(await titles(alice)).toEqual(['Бриф готов', 'Новая от Анны', 'Шаг'])
    expect((await alice.repos.tasks.getById(brief.id))?.assignedTo).toBe(alice.me.id)
    // Created in a shared list, a task lives in its space.
    expect((await alice.repos.tasks.getAll()).find((t) => t.title === 'Новая от Анны')?.spaceId).toBe(list.spaceId)
  })

  it('a viewer reads; a change slipped through is dropped and the server copy comes back', async () => {
    const { alice, anna } = await sharedStudio('viewer')
    const [brief] = (await anna.repos.tasks.getAll()).filter((t) => t.title === 'Бриф')
    if (!brief) throw new Error('no task')
    await anna.repos.tasks.update(brief.id, { title: 'Взлом' })
    await anna.repos.account.sync()
    expect(await anna.repos.account.pendingChanges()).toBe(0)
    expect((await anna.repos.tasks.getById(brief.id))?.title).toBe('Бриф')

    await alice.repos.account.sync()
    expect(await titles(alice)).toEqual(['Бриф', 'Шаг'])
  })

  it('removing someone or deleting the space takes it off their device', async () => {
    const { alice, anna, list } = await sharedStudio()
    await alice.repos.sharing.removeMember(list.spaceId, anna.me.id)
    await anna.repos.account.sync()
    expect(await titles(anna)).toEqual([])
    expect((await anna.repos.sharing.spaces()).map((s) => s.type)).toEqual(['personal'])

    await alice.repos.sharing.deleteSpace(list.spaceId)
    expect(await titles(alice)).toEqual([])
    await alice.repos.account.sync()
    expect(await titles(alice)).toEqual([])
  })

  it('a member leaves on their own', async () => {
    const { alice, anna, list } = await sharedStudio()
    await anna.repos.sharing.removeMember(list.spaceId, anna.me.id)
    expect(await titles(anna)).toEqual([])
    await alice.repos.account.sync()
    expect((await alice.repos.sharing.members()).filter((m) => m.spaceId === list.spaceId).map((m) => m.role)).toEqual(['owner'])
  })

  it('an invitation works only for the address it was sent to', async () => {
    const server = new FakeServer()
    const alice = await person(server, 'k@example.com', 'Алиса')
    const stranger = await person(server, 'x@example.com', 'Чужой')
    const studio = await alice.repos.lists.create({ name: 'STUDIO', defaultView: 'list', order: 0 })
    const ids = await alice.repos.sharing.share('list', studio.id)
    const spaceId = (await alice.repos.lists.getById(ids.get(studio.id) ?? ''))?.spaceId ?? ''
    const sent = await alice.repos.sharing.invite(spaceId, 'new@example.com', 'editor', 'STUDIO')
    if (sent.kind !== 'sent') throw new Error('not sent')

    expect((await stranger.repos.sharing.invites()).incoming).toEqual([])
    expect(await stranger.repos.sharing.inviteByLink(sent.token)).toBeNull()
    await expect(stranger.repos.sharing.acceptLink(sent.token)).rejects.toThrow()
    expect((await alice.repos.sharing.invites()).outgoing.map((i) => i.email)).toEqual(['new@example.com'])
  })

  it('someone who signs up after the invitation needs the link; the app alone does not let them in', async () => {
    const server = new FakeServer()
    const alice = await person(server, 'k@example.com', 'Алиса')
    const studio = await alice.repos.lists.create({ name: 'STUDIO', defaultView: 'list', order: 0 })
    const ids = await alice.repos.sharing.share('list', studio.id)
    const spaceId = (await alice.repos.lists.getById(ids.get(studio.id) ?? ''))?.spaceId ?? ''
    const sent = await alice.repos.sharing.invite(spaceId, 'new@example.com', 'viewer', 'STUDIO')
    if (sent.kind !== 'sent') throw new Error('not sent')

    // Addresses aren't confirmed: anyone could sign up with this one.
    const newcomer = await person(server, 'new@example.com', 'Новенькая')
    expect((await newcomer.repos.sharing.invites()).incoming).toEqual([])
    expect(await newcomer.repos.sharing.inviteByLink(sent.token)).toEqual({ spaceName: 'STUDIO', inviterName: 'Алиса', role: 'viewer' })
    await newcomer.repos.sharing.acceptLink(sent.token)
    await newcomer.repos.account.sync()
    expect((await newcomer.repos.sharing.members()).some((m) => m.spaceId === spaceId && m.role === 'viewer')).toBe(true)
    // The link is used up.
    expect((await alice.repos.sharing.invites()).outgoing).toEqual([])
  })

  it('sending again or taking over the address later does not move an invitation into someone else\'s app', async () => {
    const server = new FakeServer()
    const alice = await person(server, 'k@example.com', 'Алиса')
    const studio = await alice.repos.lists.create({ name: 'STUDIO', defaultView: 'list', order: 0 })
    const ids = await alice.repos.sharing.share('list', studio.id)
    const spaceId = (await alice.repos.lists.getById(ids.get(studio.id) ?? ''))?.spaceId ?? ''
    await alice.repos.sharing.invite(spaceId, 'anna@example.com', 'editor', 'STUDIO')

    // Someone signs up with the address after the first invitation; the invitation is sent again.
    const impostor = await person(server, 'anna@example.com', 'Не Анна')
    await alice.repos.sharing.invite(spaceId, 'anna@example.com', 'editor', 'STUDIO')
    expect((await impostor.repos.sharing.invites()).incoming).toEqual([])
  })

  it('a sync running while a list is shared does not take the new space for deleted', async () => {
    const server = new FakeServer()
    const alice = await person(server, 'k@example.com', 'Алиса')
    const studio = await alice.repos.lists.create({ name: 'STUDIO', defaultView: 'list', order: 0 })
    await alice.repos.tasks.create(task(studio.id, 'Бриф'))

    const [, ids] = await Promise.all([alice.repos.account.sync(), alice.repos.sharing.share('list', studio.id)])
    await alice.repos.account.sync()

    expect(await titles(alice)).toEqual(['Бриф'])
    const shared = await alice.repos.lists.getById(ids.get(studio.id) ?? '')
    const onServer = [...server.records.values()].filter((r) => r.space_id === shared?.spaceId && !r.deleted)
    expect(onServer.map((r) => r.kind).sort()).toEqual(['list', 'task'])
  })

  it('a task moved between a personal and a shared list gets a new id in the other space', async () => {
    const { alice, anna, list } = await sharedStudio()
    const inbox = await alice.repos.lists.ensureInbox()
    const mine = await alice.repos.tasks.create(task(inbox.id, 'Личное'))
    const ids = await alice.repos.tasks.moveAcross([mine.id], list.id)
    const moved = await alice.repos.tasks.getById(ids.get(mine.id) ?? '')
    expect(moved).toMatchObject({ title: 'Личное', listId: list.id, spaceId: list.spaceId })
    expect(await alice.repos.tasks.getById(mine.id)).toBeUndefined()

    await alice.repos.account.sync()
    await anna.repos.account.sync()
    expect(await titles(anna)).toEqual(['Бриф', 'Личное', 'Шаг'])
  })
})

describe('comments and notifications', () => {
  const comment = (taskId: string, text: string, mentions: string[] = []) => ({ taskId, text, mentions })
  const briefOf = async (p: Awaited<ReturnType<typeof person>>) => {
    const brief = (await p.repos.tasks.getAll()).find((t) => t.title === 'Бриф')
    if (!brief) throw new Error('no task')
    return brief
  }

  it('a viewer comments; the creator of the task and the person named hear about it', async () => {
    const { alice, anna } = await sharedStudio('viewer')
    const brief = await briefOf(anna)
    await anna.repos.comments.create(comment(brief.id, 'Глянь, @Алиса', [alice.me.id]))
    await anna.repos.account.sync()
    expect(await anna.repos.account.pendingChanges()).toBe(0)

    await alice.repos.account.sync()
    const [onAlice] = await alice.repos.comments.getAll()
    expect(onAlice).toMatchObject({ text: 'Глянь, @Алиса', createdBy: anna.me.id, taskId: brief.id })
    const [note] = await alice.repos.sharing.notifications()
    // Named and also the creator: one notification, as a mention.
    expect(note).toMatchObject({ kind: 'mention', actorName: 'Анна', taskTitle: 'Бриф', text: 'Глянь, @Алиса', read: false })
    expect(await anna.repos.sharing.notifications()).toEqual([])

    await alice.repos.sharing.readNotifications('all')
    expect((await alice.repos.sharing.notifications()).map((n) => n.read)).toEqual([true])
  })

  it('only the author changes a comment; the owner may delete it', async () => {
    const { alice, anna } = await sharedStudio()
    const brief = await briefOf(anna)
    const mine = await anna.repos.comments.create(comment(brief.id, 'Готово'))
    await anna.repos.account.sync()
    await alice.repos.account.sync()

    await alice.repos.comments.update(mine.id, { text: 'Подделка' })
    await alice.repos.account.sync()
    await anna.repos.account.sync()
    expect((await anna.repos.comments.getById(mine.id))?.text).toBe('Готово')

    await alice.repos.comments.delete(mine.id)
    await alice.repos.account.sync()
    await anna.repos.account.sync()
    expect(await anna.repos.comments.getAll()).toEqual([])
  })

  it('assigning someone else tells them once', async () => {
    const { alice, anna } = await sharedStudio()
    const brief = await briefOf(alice)
    await alice.repos.tasks.update(brief.id, { assignedTo: anna.me.id })
    await alice.repos.account.sync()
    await alice.repos.tasks.update(brief.id, { title: 'Бриф v2' })
    await alice.repos.account.sync()
    expect((await anna.repos.sharing.notifications()).map((n) => [n.kind, n.taskTitle, n.actorName])).toEqual([['assigned', 'Бриф', 'Алиса']])
  })

  it('a mention counts only when the name is in the text; a comment on a brand-new task arrives with it', async () => {
    const { alice, anna, list } = await sharedStudio()
    const fresh = await anna.repos.tasks.create(task(list.id, 'Новая'))
    await anna.repos.comments.create(comment(fresh.id, 'просто заметка', [alice.me.id]))
    await anna.repos.account.sync()
    expect(await anna.repos.account.pendingChanges()).toBe(0)
    await alice.repos.account.sync()
    expect((await alice.repos.comments.getAll()).map((c) => [c.text, c.mentions])).toEqual([['просто заметка', []]])
    // Created by Anna, assigned to nobody: nothing reaches Alice.
    expect(await alice.repos.sharing.notifications()).toEqual([])
  })

  it('a comment the server refuses leaves the device too', async () => {
    const { alice, anna } = await sharedStudio()
    const brief = await briefOf(anna)
    await alice.repos.tasks.delete(brief.id)
    await alice.repos.account.sync()
    // Anna hasn't heard of the deletion yet and comments on the task.
    await anna.repos.comments.create(comment(brief.id, 'в пустоту'))
    await anna.repos.account.sync()
    expect(await anna.repos.comments.getAll()).toEqual([])
    expect(await anna.repos.tasks.getById(brief.id)).toBeUndefined()
  })

  it('adding a name while editing tells that person; moving an assigned task does not tell them again', async () => {
    const { alice, anna } = await sharedStudio()
    const brief = await briefOf(alice)
    const mine = await alice.repos.comments.create(comment(brief.id, 'глянь бриф'))
    await alice.repos.account.sync()
    await alice.repos.comments.update(mine.id, { text: '@Анна глянь бриф', mentions: [anna.me.id], editedAt: new Date() })
    await alice.repos.tasks.update(brief.id, { assignedTo: anna.me.id })
    await alice.repos.account.sync()
    expect((await anna.repos.sharing.notifications()).map((n) => n.kind).sort()).toEqual(['assigned', 'mention'])

    // Into another shared space where Anna is too: same task, same assignee, a new id.
    const other = await alice.repos.lists.create({ name: 'Другой', defaultView: 'list', order: 1 })
    const ids = await alice.repos.sharing.share('list', other.id)
    const otherList = ids.get(other.id) ?? ''
    const otherSpace = (await alice.repos.lists.getById(otherList))?.spaceId ?? ''
    await alice.repos.account.sync()
    await alice.repos.sharing.invite(otherSpace, 'anna@example.com', 'editor', 'Другой')
    const { incoming } = await anna.repos.sharing.invites()
    await anna.repos.sharing.accept(incoming[0]?.id ?? '')
    await alice.repos.account.sync()
    const moved = await alice.repos.tasks.moveAcross([brief.id], otherList)
    expect((await alice.repos.tasks.getById(moved.get(brief.id) ?? ''))?.assignedTo).toBe(anna.me.id)
    await alice.repos.account.sync()
    expect(await anna.repos.sharing.notifications()).toHaveLength(2)
  })
})

describe('invitations', () => {
  it('are hidden from viewers and die with the rights of whoever sent them', async () => {
    const viewers = await sharedStudio('viewer')
    await viewers.alice.repos.sharing.invite(viewers.list.spaceId, 'boris@example.com', 'editor', 'STUDIO')
    expect((await viewers.alice.repos.sharing.invites()).outgoing).toHaveLength(1)
    expect((await viewers.anna.repos.sharing.invites()).outgoing).toEqual([])

    const { server, alice, anna, list } = await sharedStudio('editor')
    const alias = await person(server, 'anna2@example.com', 'Анна 2')
    const sent = await anna.repos.sharing.invite(list.spaceId, 'anna2@example.com', 'editor', 'STUDIO')
    await alice.repos.sharing.removeMember(list.spaceId, anna.me.id)
    expect((await alias.repos.sharing.invites()).incoming).toEqual([])
    await expect(alias.repos.sharing.acceptLink(sent.kind === 'sent' ? sent.token : '')).rejects.toThrow('invite not found')
  })
})
