import { useState } from 'react'
import { useSettingsStore } from '@/stores/settingsStore'

export type Creating = { kind: 'list' | 'folder'; folderId?: string } | null

/** The inline field for a new list or folder; opening it inside a collapsed folder expands that folder. */
export function useCreating() {
  const [creating, setCreating] = useState<Creating>(null)
  const collapsed = useSettingsStore((s) => s.settings.collapsedFolders)
  const toggleCollapsed = useSettingsStore((s) => s.toggleFolderCollapsed)
  const startCreate = (next: NonNullable<Creating>) => {
    if (next.folderId && collapsed.includes(next.folderId)) void toggleCollapsed(next.folderId)
    setCreating(next)
  }
  return { creating, setCreating, startCreate }
}
