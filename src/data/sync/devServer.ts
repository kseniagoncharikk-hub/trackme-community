import { FakeRemote, FakeServer } from './fakeRemote'

/**
 * `vite --mode fake`: the test server inside the page, kept in localStorage, so the
 * UI can be tried with several accounts without touching the real project.
 * Seeded with Анна (anna@test.local / secret1), who shares «STUDIO (демо)» with
 * me@test.local; the link is /invite/dev-invite. Анна also reads the feedback, at /feedback. Never part of a real build.
 */
const KEY = 'trackme-community.devServer'
const AUTH_KEY = 'trackme-community.devAuth'

interface Saved {
  accounts: [string, { authId: string; password: string; name: string; confirmed: boolean }][]
  profiles: FakeServer['profiles']
  spaces: FakeServer['spaces']
  members: FakeServer['members']
  records: [string, FakeServer['records'] extends Map<string, infer R> ? R : never][]
  invites: FakeServer['invites']
  /** Missing in servers saved before comments. */
  notifications?: FakeServer['notifications']
  calendarAccounts?: FakeServer['calendarAccounts']
  feedback?: FakeServer['feedback']
}

const revive = <T extends { createdAt: Date; updatedAt: Date }>(rows: T[]) =>
  rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt), updatedAt: new Date(r.updatedAt) }))

function load(): FakeServer {
  const server = new FakeServer()
  server.productOwners = ['dev-anna-auth']
  const raw = localStorage.getItem(KEY)
  if (!raw) return seed(server)
  const saved = JSON.parse(raw) as Saved
  server.accounts = new Map(saved.accounts)
  server.profiles = revive(saved.profiles)
  server.spaces = revive(saved.spaces)
  server.members = saved.members
  server.records = new Map(saved.records)
  server.invites = saved.invites
  server.notifications = saved.notifications ?? []
  server.calendarAccounts = saved.calendarAccounts ?? []
  server.feedback = saved.feedback ?? []
  return server
}

function save(server: FakeServer) {
  const saved: Saved = {
    accounts: [...server.accounts],
    profiles: server.profiles,
    spaces: server.spaces,
    members: server.members,
    records: [...server.records],
    invites: server.invites,
    notifications: server.notifications,
    calendarAccounts: server.calendarAccounts,
    feedback: server.feedback,
  }
  localStorage.setItem(KEY, JSON.stringify(saved))
}

function seed(server: FakeServer): FakeServer {
  const now = new Date()
  const anna = { id: 'dev-anna', authId: 'dev-anna-auth' }
  const at = now.toISOString()
  server.accounts.set('anna@test.local', { authId: anna.authId, password: 'secret1', name: 'Анна', confirmed: true })
  server.profiles.push({ id: anna.id, authId: anna.authId, name: 'Анна', color: '#5e5952', createdAt: now, updatedAt: now })
  server.spaces.push({ id: 'dev-anna-personal', name: 'Личное', type: 'personal', createdAt: now, updatedAt: now })
  server.spaces.push({ id: 'dev-studio', name: 'STUDIO (демо)', type: 'shared', createdAt: now, updatedAt: now })
  server.members.push({ spaceId: 'dev-anna-personal', userId: anna.id, role: 'owner' })
  server.members.push({ spaceId: 'dev-studio', userId: anna.id, role: 'owner' })
  const record = (kind: 'list' | 'task', id: string, data: Record<string, unknown>) =>
    server.records.set(`dev-studio:${id}`, {
      id,
      space_id: 'dev-studio',
      kind,
      data: { ...data, id, spaceId: 'dev-studio', createdBy: anna.id, createdAt: at, updatedAt: at },
      deleted: false,
      updated_at: at,
      server_updated_at: at,
    })
  record('list', 'dev-studio-list', { name: 'STUDIO (демо)', defaultView: 'list', order: 0 })
  const today = now.toISOString().slice(0, 10)
  const task = (id: string, title: string, extra: Record<string, unknown> = {}) =>
    record('task', id, { title, notes: '', listId: 'dev-studio-list', status: 'active', priority: 0, tags: [], order: 0, ...extra })
  task('dev-t1', 'Бриф для клиента', { dueDate: today, assignedTo: anna.id, priority: 2 })
  task('dev-t2', 'Сверить смету', { dueDate: today })
  task('dev-t3', 'Подзадача брифа', { parentId: 'dev-t1', order: 1 })
  server.invites.push({
    token: 'dev-invite',
    id: 'dev-invite-id',
    // me@test.local has no account yet: it takes the link, /invite/dev-invite.
    invited_user: null,
    invited_by: anna.id,
    created_at: at,
    space_id: 'dev-studio',
    email: 'me@test.local',
    role: 'editor',
    inviter_name: 'Анна',
    space_name: 'STUDIO (демо)',
    expires_at: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
  })
  save(server)
  return server
}

/** A FakeRemote whose server survives reloads and is shared by the tabs of this origin. */
export function devRemote(): FakeRemote {
  const server = load()
  const remote = new FakeRemote(server)
  remote.authId = localStorage.getItem(AUTH_KEY)
  // Every call may change the server: save after each one, re-read before, so two tabs (two people) agree.
  return new Proxy(remote, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      return async (...args: unknown[]) => {
        Object.assign(server, pick(load()))
        const result: unknown = await (value as (...a: unknown[]) => unknown).apply(target, args)
        save(server)
        if (target.authId) localStorage.setItem(AUTH_KEY, target.authId)
        else localStorage.removeItem(AUTH_KEY)
        return result
      }
    },
  })
}

function pick(fresh: FakeServer) {
  const { accounts, profiles, spaces, members, records, invites, notifications, calendarAccounts, feedback } = fresh
  return { accounts, profiles, spaces, members, records, invites, notifications, calendarAccounts, feedback }
}
