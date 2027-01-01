import { readTimeLog, readTimer } from '@/domain/focus'
import type { RecordKind, RecordTypes } from '../dexie/db'
import type { PushRow, RemoteRow } from './remote'

/** Fields stored as `Date` locally and as ISO strings on the server. */
const DATE_FIELDS = ['createdAt', 'updatedAt', 'completedAt', 'waitingSince', 'editedAt'] as const

export function encode<K extends RecordKind>(kind: K, record: RecordTypes[K]): PushRow {
  return {
    id: record.id,
    space_id: record.spaceId,
    kind,
    data: JSON.parse(JSON.stringify(record)) as Record<string, unknown>,
    deleted: false,
    updated_at: record.updatedAt.toISOString(),
  }
}

export function tombstone(kind: RecordKind, id: string, spaceId: string, at: Date): PushRow {
  return { id, space_id: spaceId, kind, data: null, deleted: true, updated_at: at.toISOString() }
}

/**
 * The server's copy as a local record. `updatedAt` comes from the row: the
 * server may have capped it, and it's the value conflicts are decided by.
 */
export function decode(row: RemoteRow): RecordTypes[RecordKind] | null {
  if (row.deleted || !row.data) return null
  const record: Record<string, unknown> = { ...row.data, id: row.id, spaceId: row.space_id }
  for (const field of DATE_FIELDS) {
    const value = record[field]
    if (typeof value === 'string') record[field] = new Date(value)
  }
  if (row.kind === 'task') reviveTaskDates(record)
  record.updatedAt = new Date(row.updated_at)
  return record as unknown as RecordTypes[RecordKind]
}

/**
 * The time log and timer come back as JSON: dates are strings, and nothing
 * guarantees the shape. Invalid parts are dropped rather than failing the pull.
 */
function reviveTaskDates(task: Record<string, unknown>) {
  const timeLog = readTimeLog(task.timeLog)
  const timer = readTimer(task.timer)
  delete task.timeLog
  delete task.timer
  if (timeLog?.length) task.timeLog = timeLog
  if (timer) task.timer = timer
}
