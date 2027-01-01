import { TrackMeDB } from './dexie/db'
import type { OnChange } from './dexie/DexieRepository'
import {
  DexieBackupRepository,
  DexieCommentRepository,
  DexieFolderRepository,
  DexieListRepository,
  DexieSessionRepository,
  DexieSettingsRepository,
  DexieTagRepository,
  DexieTaskRepository,
} from './dexie/repositories'
import type { DataContext, FeedbackService, Repositories } from './repositories'
import { SUPABASE_KEY, SUPABASE_URL } from './sync/config'
import { devRemote } from './sync/devServer'
import { CalendarSync, type CalendarRemote } from './sync/calendars'
import { SyncEngine } from './sync/engine'
import type { Remote } from './sync/remote'
import { SharingSync, type SharingRemote } from './sync/sharing'
import { SupabaseRemote } from './sync/supabaseRemote'

export type * from './repositories'
export { SignedOutError } from './repositories'

interface Options {
  dbName?: string
  /** Called after every local write. */
  onChange?: OnChange
  /** Server to sync with; defaults to the configured Supabase project, null for none. */
  remote?: (Remote & Partial<CalendarRemote> & Partial<SharingRemote> & Partial<FeedbackService>) | null
}

function defaultRemote(): NonNullable<Options['remote']> | null {
  if (import.meta.env.MODE === 'fake') return devRemote()
  return SUPABASE_URL && SUPABASE_KEY ? new SupabaseRemote(SUPABASE_URL, SUPABASE_KEY) : null
}

/**
 * The only place that knows the storage is Dexie and the server is Supabase.
 * `context` is read on every call, so it can be set after the session loads.
 */
export function createRepositories(context: () => DataContext, options: Options = {}): Repositories {
  const db = new TrackMeDB(options.dbName)
  const onChange = options.onChange ?? (() => {})
  const remote = options.remote === undefined ? defaultRemote() : options.remote
  const account = new SyncEngine(db, remote)
  return {
    tasks: new DexieTaskRepository(db, context, onChange),
    lists: new DexieListRepository(db, context, onChange),
    folders: new DexieFolderRepository(db, context, onChange),
    tags: new DexieTagRepository(db, context, onChange),
    comments: new DexieCommentRepository(db, context, onChange),
    session: new DexieSessionRepository(db),
    settings: new DexieSettingsRepository(db),
    backup: new DexieBackupRepository(db, context, onChange),
    account,
    calendars: new CalendarSync(db, remote && isCalendarRemote(remote) ? remote : null),
    sharing: new SharingSync(db, remote && isSharingRemote(remote) ? remote : null, onChange, (work) => account.exclusive(work)),
    feedback: remote && isFeedbackRemote(remote) ? remote : null,
  }
}

function isFeedbackRemote(remote: Partial<FeedbackService>): remote is FeedbackService {
  return typeof remote.feedbackAccess === 'function'
}

function isSharingRemote(remote: Partial<SharingRemote>): remote is SharingRemote {
  return typeof remote.inviteMember === 'function' && typeof remote.createSharedSpace === 'function'
}

function isCalendarRemote(remote: Partial<CalendarRemote>): remote is CalendarRemote {
  return typeof remote.listCalendars === 'function' && typeof remote.fetchFeed === 'function'
}
