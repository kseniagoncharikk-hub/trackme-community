import { useAccountStore } from './accountStore'
import { startCalendarRefresh } from './calendarsStore'
import { useCommentsStore } from './commentsStore'
import { startFocusClock } from './focusClock'
import { useListsStore } from './listsStore'
import { useSessionStore } from './sessionStore'
import { useSettingsStore } from './settingsStore'
import { useSharingStore } from './sharingStore'
import { useTagsStore } from './tagsStore'
import { useTasksStore } from './tasksStore'

export async function loadAll() {
  await useSessionStore.getState().load()
  await Promise.all([
    useListsStore.getState().load(),
    useTasksStore.getState().load(),
    useTagsStore.getState().load(),
    useSettingsStore.getState().load(),
    useSharingStore.getState().load(),
    useCommentsStore.getState().load(),
  ])
  startFocusClock()
  // After the data: a pull right away may reload the stores.
  await useAccountStore.getState().load()
  // After the account: downloading needs to know whether the device is signed in.
  void startCalendarRefresh()
}
