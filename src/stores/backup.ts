import { parseBackup, toBackupFile } from '@/domain/backup'
import { getDataContext } from './context'
import { useListsStore } from './listsStore'
import { repositories } from './repositories'
import { useTagsStore } from './tagsStore'
import { useTasksStore } from './tasksStore'

export async function exportBackup(): Promise<string> {
  const { space, data } = await repositories.backup.exportAll()
  return JSON.stringify(toBackupFile(space, data, new Date()), null, 2)
}

/**
 * Replaces the current space's data with the file's contents. Returns an error
 * message when nothing was changed. Throws only if the data was replaced but the
 * stores failed to reload it.
 */
export async function importBackup(text: string): Promise<string | null> {
  const { spaceId, userId } = getDataContext()
  const result = parseBackup(text, { spaceId, userId, now: new Date() })
  if (!result.ok) return result.error
  try {
    await repositories.backup.replaceAll(result.data)
  } catch (error) {
    // replaceAll is one transaction, so a failure leaves the old data intact.
    console.error('Backup restore failed', error)
    return 'Не удалось записать данные, текущие данные не изменены. Возможно, в браузере не хватает места.'
  }
  await Promise.all([
    useTasksStore.getState().reload(),
    useListsStore.getState().reload(),
    useTagsStore.getState().reload(),
  ])
  return null
}
