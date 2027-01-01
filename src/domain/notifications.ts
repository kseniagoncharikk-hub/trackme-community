export type NotificationKind = 'assigned' | 'mention' | 'comment'

/** Something that happened to me in a shared list; made by the server, read in the bell. */
export interface AppNotification {
  id: string
  kind: NotificationKind
  actorId: string | null
  /** As it was when it happened: the person may have left since. */
  actorName: string
  spaceId: string
  taskId: string
  taskTitle: string
  /** The start of the comment, for `mention` and `comment`. */
  text?: string
  read: boolean
  createdAt: Date
}

/**
 * Who hears about a change, and how. The server decides this in push_records
 * (supabase/006_comments_fixes.sql); this copy drives the test server.
 */
export function assignmentRecipient(before: string | undefined, after: string | undefined, actor: string, members: ReadonlySet<string>): string | null {
  return after && after !== before && after !== actor && members.has(after) ? after : null
}

/**
 * For a comment: the people it names for the first time; when it's new (`before` undefined),
 * also whoever does the task and whoever created it.
 */
export function commentRecipients(
  mentions: readonly string[],
  task: { createdBy: string; assignedTo?: string },
  actor: string,
  members: ReadonlySet<string>,
  before?: readonly string[],
): { userId: string; kind: 'mention' | 'comment' }[] {
  const result = new Map<string, 'mention' | 'comment'>()
  for (const id of mentions) if (!before?.includes(id)) result.set(id, 'mention')
  if (!before) for (const id of [task.assignedTo, task.createdBy]) if (id && !result.has(id)) result.set(id, 'comment')
  return [...result]
    .filter(([id]) => id !== actor && members.has(id))
    .map(([userId, kind]) => ({ userId, kind }))
}
