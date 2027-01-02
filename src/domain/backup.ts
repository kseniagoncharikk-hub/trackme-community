import { isDateKey, isTimeOfDay } from './date'
import type { TimeEntry } from './focus'
import type { BoardColumn, Folder, List, Owned, Priority, Space, Tag, Task, TaskStatus, User, ViewType } from './types'

export const BACKUP_FORMAT = 'trackme-backup'
export const BACKUP_VERSION = 2

export interface BackupData {
  users: User[]
  tasks: Task[]
  lists: List[]
  folders: Folder[]
  tags: Tag[]
}

export interface BackupFile extends BackupData {
  format: typeof BACKUP_FORMAT
  version: typeof BACKUP_VERSION
  exportedAt: string
  space: Space
}

export function toBackupFile(space: Space, data: BackupData, now: Date): BackupFile {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), space, ...data }
}

/** Where an imported copy lands: records are re-homed to the current space. */
export interface ImportTarget {
  spaceId: string
  userId: string
  now: Date
}

export type ParseResult = { ok: true; data: BackupData } | { ok: false; error: string }

class BackupError extends Error {}

type Rec = Record<string, unknown>

const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(where: string, what: string): never {
  throw new BackupError(`${where}: ${what}`)
}

function str(r: Rec, key: string, where: string): string {
  const v = r[key]
  if (typeof v !== 'string') fail(where, `поле ${key} должно быть строкой`)
  return v
}

function optStr(r: Rec, key: string, where: string): string | undefined {
  return r[key] === undefined ? undefined : str(r, key, where)
}

function num(r: Rec, key: string, where: string): number {
  const v = r[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(where, `поле ${key} должно быть числом`)
  return v
}

function date(r: Rec, key: string, where: string): Date {
  const d = new Date(str(r, key, where))
  if (Number.isNaN(d.getTime())) fail(where, `поле ${key} — не дата`)
  return d
}

function optDate(r: Rec, key: string, where: string): Date | undefined {
  return r[key] === undefined ? undefined : date(r, key, where)
}

function oneOf<T extends string | number>(r: Rec, key: string, allowed: readonly T[], where: string): T {
  const v = r[key]
  const found = allowed.find((a) => a === v)
  if (found === undefined) fail(where, `недопустимое значение поля ${key}`)
  return found
}

/** Copies only the known fields and drops undefined ones. */
function withOptional<T extends object>(base: T, optional: Record<string, unknown>): T {
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) Object.assign(base, { [key]: value })
  }
  return base
}

const STATUSES: readonly TaskStatus[] = ['active', 'done', 'waiting']
const PRIORITIES: readonly Priority[] = [0, 1, 2, 3]
const VIEWS: readonly ViewType[] = ['list', 'kanban', 'calendar', 'matrix']

interface ParseCtx {
  version: 1 | 2
  target: ImportTarget
}

/**
 * v2 records carry their own ownership; v1 records predate it and get the
 * importing user, and the import time where they had no createdAt.
 */
function owned(r: Rec, where: string, { version, target }: ParseCtx): Owned {
  if (version === 1) {
    const createdAt = r.createdAt === undefined ? target.now : date(r, 'createdAt', where)
    return { spaceId: target.spaceId, createdBy: target.userId, createdAt, updatedAt: createdAt }
  }
  return {
    spaceId: target.spaceId,
    createdBy: str(r, 'createdBy', where),
    createdAt: date(r, 'createdAt', where),
    updatedAt: date(r, 'updatedAt', where),
  }
}

function parseUser(v: unknown, i: number): User {
  const where = `Пользователь №${i + 1}`
  if (!isRecord(v)) fail(where, 'не объект')
  return {
    id: str(v, 'id', where),
    name: str(v, 'name', where),
    color: str(v, 'color', where),
    createdAt: date(v, 'createdAt', where),
    updatedAt: date(v, 'updatedAt', where),
  }
}

function parseTask(v: unknown, i: number, ctx: ParseCtx): Task {
  const where = `Задача №${i + 1}`
  if (!isRecord(v)) fail(where, 'не объект')
  const tags = v.tags
  if (!Array.isArray(tags) || !tags.every((t) => typeof t === 'string')) fail(where, 'поле tags должно быть списком строк')
  const dueDate = optStr(v, 'dueDate', where)
  if (dueDate !== undefined && !isDateKey(dueDate)) fail(where, 'dueDate не в формате YYYY-MM-DD')
  const startDate = optStr(v, 'startDate', where)
  if (startDate !== undefined && (!dueDate || !isDateKey(startDate) || startDate >= dueDate)) fail(where, 'startDate не раньше dueDate')
  const dueTime = optStr(v, 'dueTime', where)
  if (dueTime !== undefined && !isTimeOfDay(dueTime)) fail(where, 'dueTime не в формате HH:mm')

  return withOptional<Task>(
    {
      id: str(v, 'id', where),
      title: str(v, 'title', where),
      notes: str(v, 'notes', where),
      listId: str(v, 'listId', where),
      status: oneOf(v, 'status', STATUSES, where),
      priority: oneOf(v, 'priority', PRIORITIES, where),
      tags: tags as string[],
      order: num(v, 'order', where),
      ...owned(v, where, ctx),
    },
    {
      parentId: optStr(v, 'parentId', where),
      dueDate,
      startDate,
      dueTime,
      duration: v.duration === undefined ? undefined : num(v, 'duration', where),
      assignedTo: optStr(v, 'assignedTo', where),
      waitingSince: optDate(v, 'waitingSince', where),
      waitingFor: optStr(v, 'waitingFor', where),
      completedAt: optDate(v, 'completedAt', where),
      columnId: optStr(v, 'columnId', where),
      boardOrder: v.boardOrder === undefined ? undefined : num(v, 'boardOrder', where),
      clearedAt: v.clearedAt === undefined ? undefined : num(v, 'clearedAt', where),
      // A running timer isn't restored: the copy is of what was done.
      timeLog: parseTimeLog(v, where),
    },
  )
}

function parseTimeLog(r: Rec, where: string): TimeEntry[] | undefined {
  const v = r.timeLog
  if (v === undefined) return undefined
  if (!Array.isArray(v)) fail(where, 'поле timeLog должно быть списком')
  return v.map((e) => {
    if (!isRecord(e)) fail(where, 'запись в timeLog не объект')
    return { start: date(e, 'start', where), end: date(e, 'end', where) }
  })
}

function parseColumns(r: Rec, where: string): BoardColumn[] | undefined {
  const v = r.columns
  if (v === undefined) return undefined
  if (!Array.isArray(v)) fail(where, 'поле columns должно быть списком')
  return v.map((c) => {
    if (!isRecord(c)) fail(where, 'колонка в columns не объект')
    return withOptional<BoardColumn>({ id: str(c, 'id', where), name: str(c, 'name', where) }, { home: c.home === true ? true : undefined })
  })
}

function parseList(v: unknown, i: number, ctx: ParseCtx): List {
  const where = `Список №${i + 1}`
  if (!isRecord(v)) fail(where, 'не объект')
  const id = str(v, 'id', where)
  // v1 had a single fixed-id Inbox instead of the flag.
  const isInbox = ctx.version === 1 ? id === 'inbox' : v.isInbox === true
  return withOptional<List>(
    {
      id,
      name: str(v, 'name', where),
      defaultView: oneOf(v, 'defaultView', VIEWS, where),
      order: num(v, 'order', where),
      ...owned(v, where, ctx),
    },
    {
      icon: optStr(v, 'icon', where),
      color: optStr(v, 'color', where),
      folderId: optStr(v, 'folderId', where),
      isInbox: isInbox ? true : undefined,
      columns: parseColumns(v, where),
    },
  )
}

function parseFolder(v: unknown, i: number, ctx: ParseCtx): Folder {
  const where = `Папка №${i + 1}`
  if (!isRecord(v)) fail(where, 'не объект')
  return withOptional<Folder>(
    { id: str(v, 'id', where), name: str(v, 'name', where), order: num(v, 'order', where), ...owned(v, where, ctx) },
    { parentId: optStr(v, 'parentId', where) },
  )
}

function parseTag(v: unknown, i: number, ctx: ParseCtx): Tag {
  const where = `Тег №${i + 1}`
  if (!isRecord(v)) fail(where, 'не объект')
  return withOptional<Tag>(
    { id: str(v, 'id', where), name: str(v, 'name', where), ...owned(v, where, ctx) },
    { color: optStr(v, 'color', where) },
  )
}

function array(r: Rec, key: string): unknown[] {
  const v = r[key]
  if (!Array.isArray(v)) fail('Файл', `нет раздела ${key}`)
  return v
}

function checkReferences({ users, tasks, lists, folders, tags }: BackupData, target: ImportTarget) {
  const userIds = new Set([...users.map((u) => u.id), target.userId])
  const listIds = new Set(lists.map((l) => l.id))
  const folderIds = new Set(folders.map((f) => f.id))
  const tagIds = new Set(tags.map((t) => t.id))
  const taskIds = new Set(tasks.map((t) => t.id))
  const unknownAuthor = (where: string, r: Owned) => {
    if (!userIds.has(r.createdBy)) fail(where, 'автор не найден среди пользователей')
  }

  tasks.forEach((t, i) => {
    const where = `Задача №${i + 1}`
    unknownAuthor(where, t)
    if (!listIds.has(t.listId)) fail(where, 'ссылается на несуществующий список')
    if (t.parentId && !taskIds.has(t.parentId)) fail(where, 'ссылается на несуществующую родительскую задачу')
    if (t.tags.some((id) => !tagIds.has(id))) fail(where, 'ссылается на несуществующий тег')
    if (t.assignedTo && !userIds.has(t.assignedTo)) fail(where, 'назначена несуществующему пользователю')
  })
  lists.forEach((l, i) => {
    unknownAuthor(`Список №${i + 1}`, l)
    if (l.folderId && !folderIds.has(l.folderId)) fail(`Список №${i + 1}`, 'ссылается на несуществующую папку')
  })
  folders.forEach((f, i) => {
    unknownAuthor(`Папка №${i + 1}`, f)
    if (f.parentId && !folderIds.has(f.parentId)) fail(`Папка №${i + 1}`, 'ссылается на несуществующую папку')
  })
  tags.forEach((t, i) => unknownAuthor(`Тег №${i + 1}`, t))
  if (lists.filter((l) => l.isInbox).length > 1) fail('Файл', 'больше одного списка «Входящие»')
}

/** Validates a copy and re-homes its records to `target.spaceId`. */
export function parseBackup(text: string, target: ImportTarget): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'Файл не похож на JSON.' }
  }
  try {
    if (!isRecord(raw) || raw.format !== BACKUP_FORMAT) fail('Файл', 'это не копия TrackMe')
    const version = raw.version
    if (version !== 1 && version !== 2) fail('Файл', `версия ${String(version)} не поддерживается`)
    const ctx: ParseCtx = { version, target }
    const data: BackupData = {
      users: version === 1 ? [] : array(raw, 'users').map(parseUser),
      tasks: array(raw, 'tasks').map((v, i) => parseTask(v, i, ctx)),
      lists: array(raw, 'lists').map((v, i) => parseList(v, i, ctx)),
      folders: array(raw, 'folders').map((v, i) => parseFolder(v, i, ctx)),
      tags: array(raw, 'tags').map((v, i) => parseTag(v, i, ctx)),
    }
    checkReferences(data, target)
    return { ok: true, data }
  } catch (e) {
    if (e instanceof BackupError) return { ok: false, error: `${e.message}.` }
    throw e
  }
}
