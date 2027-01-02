import type { DateKey } from './date'
import { DEFAULT_POMODORO, type FocusTimer, type PomodoroLengths, type TimeEntry } from './focus'

export type SpaceType = 'personal' | 'shared'

/** A personal space, or a shared one for two people. No roles: every member has the same rights. */
export interface Space {
  id: string
  name: string
  type: SpaceType
  createdAt: Date
  updatedAt: Date
}

export interface User {
  id: string
  name: string
  /** Hex; the avatar background when there's no photo. */
  color: string
  /** Small photo as a data URL. */
  avatar?: string
  createdAt: Date
  updatedAt: Date
}

/** `owner` shared it; `editor` has full access; `viewer` reads and comments. */
export type Role = 'owner' | 'editor' | 'viewer'

export interface Member {
  spaceId: string
  userId: string
  role: Role
}

/**
 * Fields every stored record in a space carries. `updatedAt` changes on every
 * write: future sync resolves conflicts by last write wins.
 */
export interface Owned {
  spaceId: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type OwnedKeys = keyof Owned

export type TaskStatus = 'active' | 'done' | 'waiting'

/** 0 — none, 1 — low, 2 — medium, 3 — high. */
export type Priority = 0 | 1 | 2 | 3

export type ViewType = 'list' | 'kanban' | 'calendar' | 'matrix'

/** How a list is shown. */
export type ListView = Extract<ViewType, 'list' | 'kanban'>

export type GroupBy = 'date' | 'priority' | 'tag' | 'none'

export interface Task extends Owned {
  id: string
  title: string
  /** Markdown. */
  notes: string
  listId: string
  /** Subtasks are one level deep: a subtask never has its own subtasks. */
  parentId?: string
  status: TaskStatus
  priority: Priority
  dueDate?: DateKey
  /** First day of a period that ends on `dueDate`; only with `dueDate` and always before it. */
  startDate?: DateKey
  /** `HH:mm`, only when the task is pinned to a time of day. */
  dueTime?: string
  /** Estimate in minutes. Kept for imported tasks; the app no longer shows it. */
  duration?: number
  /** Tag ids, not names, so renaming a tag doesn't touch tasks. */
  tags: string[]
  /** User id; meaningful only in a shared space. */
  assignedTo?: string
  /** Id before moving to another space; tells the server its assignee already knows about it. */
  movedFrom?: string
  waitingSince?: Date
  waitingFor?: string
  order: number
  /** Column on the list's board; see `columnOf`. Kept while the task is done, so it can return there. */
  columnId?: string
  /** Place among the cards of its column; `order` until the card is first moved. */
  boardOrder?: number
  /** When the done card was cleared off the board, in ms since the epoch; see `isCleared`. */
  clearedAt?: number
  completedAt?: Date
  /** Time spent, written by the focus timer. */
  timeLog?: TimeEntry[]
  timer?: FocusTimer
}

/** A column of a list's board. */
export interface BoardColumn {
  id: string
  name: string
  /** Holds the cards nobody has put anywhere; missing while that is the default first column. See `homeColumn`. */
  home?: true
}

export interface List extends Owned {
  id: string
  name: string
  icon?: string
  color?: string
  folderId?: string
  /** Each space has exactly one Inbox: can't be renamed or deleted. */
  isInbox?: true
  defaultView: ViewType
  /** Columns of the board, left to right; missing until someone changes the default ones. Read with `columnsOf`. */
  columns?: BoardColumn[]
  order: number
}

export interface Folder extends Owned {
  id: string
  name: string
  /** Folders nest at most two levels deep. */
  parentId?: string
  order: number
}

/** A comment on a task in a shared list; `createdBy` is the author. */
export interface Comment extends Owned {
  id: string
  taskId: string
  text: string
  /** People named with «@»: they get a notification. */
  mentions: string[]
  /** When the author last changed the text. */
  editedAt?: Date
}

export interface Tag extends Owned {
  id: string
  name: string
  color?: string
}

/** Device preferences; not part of a space and not synced. */
export interface Settings {
  soundEnabled: boolean
  /** 0…1 */
  soundVolume: number
  /** Grouping per view, keyed by `viewKey()`. */
  groupBy: Record<string, GroupBy>
  /** Lists shown as a board on this device, keyed by `viewKey()`. */
  views: Record<string, ListView>
  collapsedFolders: string[]
  /** Applies to pomodoros started on this device. */
  pomodoro: PomodoroLengths
}

export const DEFAULT_SETTINGS: Settings = {
  soundEnabled: true,
  soundVolume: 0.7,
  groupBy: {},
  views: {},
  collapsedFolders: [],
  pomodoro: DEFAULT_POMODORO,
}
