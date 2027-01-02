import { create } from 'zustand'
import { DEFAULT_POMODORO, readPomodoroLengths } from '@/domain/focus'
import { DEFAULT_SETTINGS, type GroupBy, type ListView, type Settings } from '@/domain/types'
import { sound } from '@/lib/sound'
import { createLoader } from './loader'
import { repositories } from './repositories'

interface SettingsState {
  settings: Settings
  loaded: boolean
  load: () => Promise<void>
  update: (patch: Partial<Settings>) => Promise<void>
  setGroupBy: (viewKey: string, groupBy: GroupBy) => Promise<void>
  setView: (viewKey: string, view: ListView) => Promise<void>
  toggleFolderCollapsed: (folderId: string) => Promise<void>
}

const applySound = (s: Settings) => sound.configure({ enabled: s.soundEnabled, volume: s.soundVolume })

export const useSettingsStore = create<SettingsState>()((set, get) => {
  const loader = createLoader(async () => {
    const saved = await repositories.settings.load()
    const settings = { ...DEFAULT_SETTINGS, ...saved, pomodoro: readPomodoroLengths(saved?.pomodoro) ?? DEFAULT_POMODORO }
    applySound(settings)
    set({ settings, loaded: true })
  })

  const update = async (patch: Partial<Settings>) => {
    await loader.load()
    const settings = { ...get().settings, ...patch }
    set({ settings })
    applySound(settings)
    await repositories.settings.save(settings)
  }

  return {
    settings: DEFAULT_SETTINGS,
    loaded: false,
    load: loader.load,
    update,

    setGroupBy: (viewKey, groupBy) => update({ groupBy: { ...get().settings.groupBy, [viewKey]: groupBy } }),

    setView: (viewKey, view) => update({ views: { ...get().settings.views, [viewKey]: view } }),

    toggleFolderCollapsed: (folderId) => {
      const collapsed = get().settings.collapsedFolders
      return update({
        collapsedFolders: collapsed.includes(folderId)
          ? collapsed.filter((id) => id !== folderId)
          : [...collapsed, folderId],
      })
    },
  }
})
