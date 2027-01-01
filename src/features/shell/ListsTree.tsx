import { useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { canHaveSubfolders } from '@/domain/lists'
import { canEdit } from '@/domain/sharing'
import type { Folder, List, Role } from '@/domain/types'
import { ShareDialog, type ShareTarget } from '@/features/sharing/ShareDialog'
import { useListsStore } from '@/stores/listsStore'
import { useSessionStore } from '@/stores/sessionStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useSharingStore } from '@/stores/sharingStore'
import { useTasksStore } from '@/stores/tasksStore'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { InlineInput } from '@/ui/InlineInput'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuSub, MenuTrigger } from '@/ui/Menu'
import { pluralRu } from '@/lib/plural'
import { DEPTH_PADDING } from '@/ui/depth'
import { RowActionsButton, SidebarItem } from '@/ui/SidebarItem'
import { useCreating, type Creating } from './useCreating'

type Depth = 0 | 1 | 2

type Confirm =
  | { kind: 'list'; list: List }
  | { kind: 'folder'; folder: Folder }
  | { kind: 'delete-shared'; name: string; spaceId: string }
  | { kind: 'leave'; name: string; spaceId: string }
  | null

const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order

/** The user's own lists and folders, under «Списки». */
export function ListsTree() {
  const spaceId = useSessionStore((s) => s.currentSpaceId)
  const { creating, setCreating, startCreate } = useCreating()

  if (!spaceId) return null
  return (
    <section className="flex flex-col">
      <div className="mt-6 mb-1 flex items-center justify-between pr-1 pl-5">
        <h2 className="text-mono text-ink-3">Списки</h2>
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="Создать список или папку"
              className="hover-tint mono grid h-6 w-6 place-items-center rounded-sm text-mono text-ink-2"
            >
              +
            </button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem handoffFocus onSelect={() => startCreate({ kind: 'list' })}>Новый список</MenuItem>
            <MenuItem handoffFocus onSelect={() => startCreate({ kind: 'folder' })}>Новая папка</MenuItem>
          </MenuContent>
        </Menu>
      </div>
      <SpaceTree spaceId={spaceId} role={undefined} creating={creating} setCreating={setCreating} startCreate={startCreate} />
    </section>
  )
}

interface SpaceTreeProps {
  spaceId: string
  /** Undefined for the personal space. */
  role: Role | undefined
  /** Shown after the name of the top-level items of a shared space: the owner, «просмотр». */
  badge?: ReactNode
  creating: Creating
  setCreating: (creating: Creating) => void
  startCreate: (next: NonNullable<Creating>) => void
}

/** Folders and lists of one space, with their menus. */
export function SpaceTree({ spaceId, role, badge, creating, setCreating, startCreate }: SpaceTreeProps) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const allLists = useListsStore((s) => s.lists)
  const allFolders = useListsStore((s) => s.folders)
  const { createList, renameList, moveList, deleteList, createFolder, renameFolder, deleteFolder } =
    useListsStore.getState()
  const { removeMember, deleteSpace } = useSharingStore.getState()
  const sharingAvailable = useSharingStore((s) => s.available)
  const userId = useSessionStore((s) => s.currentUserId)
  const tasks = useTasksStore((s) => s.tasks)
  const collapsed = useSettingsStore((s) => s.settings.collapsedFolders)
  const toggleCollapsed = useSettingsStore((s) => s.toggleFolderCollapsed)

  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [sharing, setSharing] = useState<ShareTarget | null>(null)

  const shared = role !== undefined
  const editable = canEdit(role)
  const lists = allLists.filter((l) => l.spaceId === spaceId && !l.isInbox)
  const folders = allFolders.filter((f) => f.spaceId === spaceId)
  const activeCount = (listId: string) => tasks.filter((t) => t.listId === listId && t.status === 'active').length
  const folderPath = (f: Folder) => {
    const parent = f.parentId ? folders.find((p) => p.id === f.parentId) : undefined
    return parent ? `${parent.name} / ${f.name}` : f.name
  }
  /** Top level of its space: not inside a folder. */
  const isRoot = (item: List | Folder) => !('folderId' in item && item.folderId) && !('parentId' in item && item.parentId)

  const commitCreate = async (name: string) => {
    if (!creating) return
    const target = creating
    setCreating(null)
    if (target.kind === 'list') {
      const list = await createList(name, target.folderId)
      void navigate(`/list/${list.id}`)
    } else {
      await createFolder(name, target.folderId)
    }
  }

  /** Personal: «Поделиться»; the top of a shared space: who has access. */
  const shareItem = (kind: 'list' | 'folder', item: List | Folder) =>
    sharingAvailable && (!shared || isRoot(item)) ? (
      <MenuItem handoffFocus onSelect={() => setSharing({ kind, id: item.id, name: item.name, spaceId: shared ? spaceId : undefined })}>
        {shared ? 'Доступ…' : 'Поделиться…'}
      </MenuItem>
    ) : null

  /** Deleting the top of a shared space removes it for everyone; others can only leave. */
  const removeItems = (kind: 'list' | 'folder', item: List | Folder) => {
    if (shared && isRoot(item)) {
      return role === 'owner' ? (
        <MenuItem handoffFocus onSelect={() => setConfirm({ kind: 'delete-shared', name: item.name, spaceId })}>Удалить для всех</MenuItem>
      ) : (
        <MenuItem handoffFocus onSelect={() => setConfirm({ kind: 'leave', name: item.name, spaceId })}>Выйти</MenuItem>
      )
    }
    if (!editable) return null
    return kind === 'list' ? (
      <MenuItem handoffFocus onSelect={() => setConfirm({ kind: 'list', list: item as List })}>Удалить список</MenuItem>
    ) : (
      <MenuItem handoffFocus onSelect={() => setConfirm({ kind: 'folder', folder: item as Folder })}>Удалить папку</MenuItem>
    )
  }

  const createRow = (folderId: string | undefined, depth: Depth) =>
    creating && creating.folderId === folderId ? (
      <div className={`flex h-[30px] items-center rounded-sm bg-select pr-2 ${DEPTH_PADDING[depth]}`}>
        <span className="w-3 shrink-0" />
        <InlineInput
          className="text-ui"
          placeholder={creating.kind === 'list' ? 'Название списка' : 'Название папки'}
          onCommit={(name) => void commitCreate(name)}
          onCancel={() => setCreating(null)}
        />
      </div>
    ) : null

  const renameRow = (initial: string, depth: Depth, onCommit: (name: string) => Promise<void>) => (
    <div className={`flex h-[30px] items-center rounded-sm bg-select pr-2 ${DEPTH_PADDING[depth]}`}>
      <span className="w-3 shrink-0" />
      <InlineInput
        className="text-ui"
        initial={initial}
        onCommit={(name) => {
          setRenaming(null)
          void onCommit(name)
        }}
        onCancel={() => setRenaming(null)}
      />
    </div>
  )

  const renderList = (list: List, depth: Depth) =>
    renaming === list.id ? (
      <div key={list.id}>{renameRow(list.name, depth, (name) => renameList(list.id, name))}</div>
    ) : (
      <SidebarItem
        key={list.id}
        to={`/list/${list.id}`}
        label={list.name}
        badge={isRoot(list) ? badge : undefined}
        count={activeCount(list.id)}
        depth={depth}
        actions={
          <Menu>
            <MenuTrigger asChild>
              <RowActionsButton label={`Действия со списком «${list.name}»`} />
            </MenuTrigger>
            <MenuContent align="end">
              {editable ? <MenuItem handoffFocus onSelect={() => setRenaming(list.id)}>Переименовать</MenuItem> : null}
              {editable && folders.length > 0 && !(shared && isRoot(list)) ? (
                <MenuSub label="Переместить в папку">
                  {!shared ? (
                    <MenuItem disabled={!list.folderId} onSelect={() => void moveList(list.id, undefined)}>
                      Без папки
                    </MenuItem>
                  ) : null}
                  {[...folders].sort(byOrder).map((f) => (
                    <MenuItem key={f.id} disabled={list.folderId === f.id} onSelect={() => void moveList(list.id, f.id)}>
                      {folderPath(f)}
                    </MenuItem>
                  ))}
                </MenuSub>
              ) : null}
              {shareItem('list', list)}
              <MenuSeparator />
              {removeItems('list', list)}
            </MenuContent>
          </Menu>
        }
      />
    )

  const renderFolder = (folder: Folder, depth: Depth): ReactNode => {
    const open = !collapsed.includes(folder.id)
    const childDepth = (depth + 1) as Depth
    const subfolders = folders.filter((f) => f.parentId === folder.id).sort(byOrder)
    const childLists = lists.filter((l) => l.folderId === folder.id).sort(byOrder)

    return (
      <div key={folder.id}>
        {renaming === folder.id ? (
          renameRow(folder.name, depth, (name) => renameFolder(folder.id, name))
        ) : (
          <div className="group relative">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => void toggleCollapsed(folder.id)}
              className={`hover-tint grid h-[30px] w-full grid-cols-[12px_1fr] items-center rounded-sm pr-8 text-left text-ui text-ink-2 max-md:h-10 ${DEPTH_PADDING[depth]}`}
            >
              <span
                aria-hidden
                className={`mono text-mono-s leading-none transition-transform ${open ? 'rotate-90' : ''}`}
              >
                ›
              </span>
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{folder.name}</span>
                {isRoot(folder) ? badge : null}
              </span>
            </button>
            <div className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-state=open]]:opacity-100 touch-only:opacity-100">
              <Menu>
                <MenuTrigger asChild>
                  <RowActionsButton label={`Действия с папкой «${folder.name}»`} />
                </MenuTrigger>
                <MenuContent align="end">
                  {editable ? (
                    <MenuItem handoffFocus onSelect={() => startCreate({ kind: 'list', folderId: folder.id })}>Новый список в папке</MenuItem>
                  ) : null}
                  {editable && canHaveSubfolders(folder) ? (
                    <MenuItem handoffFocus onSelect={() => startCreate({ kind: 'folder', folderId: folder.id })}>Вложенная папка</MenuItem>
                  ) : null}
                  {editable ? <MenuItem handoffFocus onSelect={() => setRenaming(folder.id)}>Переименовать</MenuItem> : null}
                  {shareItem('folder', folder)}
                  <MenuSeparator />
                  {removeItems('folder', folder)}
                </MenuContent>
              </Menu>
            </div>
          </div>
        )}
        {open ? (
          <>
            {subfolders.map((f) => renderFolder(f, childDepth))}
            {childLists.map((l) => renderList(l, childDepth))}
            {createRow(folder.id, childDepth)}
          </>
        ) : null}
      </div>
    )
  }

  const rootFolders = folders.filter((f) => !f.parentId).sort(byOrder)
  const rootLists = lists.filter((l) => !l.folderId).sort(byOrder)
  const empty = !shared && rootFolders.length === 0 && rootLists.length === 0 && !creating

  /** Leaving or deleting the page that is open: go somewhere that still exists. */
  const leavePage = () => {
    if (pathname.startsWith('/list/')) void navigate('/smart/inbox')
  }

  const confirmText = (() => {
    if (!confirm) return null
    switch (confirm.kind) {
      case 'folder':
        return {
          title: `Удалить папку «${confirm.folder.name}»?`,
          description: 'Списки и папки из неё переместятся на уровень выше. Задачи не пострадают.',
          label: 'Удалить папку',
          run: () => deleteFolder(confirm.folder.id),
        }
      case 'list': {
        const n = tasks.filter((t) => t.listId === confirm.list.id).length
        return {
          title: `Удалить список «${confirm.list.name}»?`,
          description: n
            ? `Вместе со списком удалятся ${n} ${pluralRu(n, ['задача', 'задачи', 'задач'])}. Это нельзя отменить.`
            : 'В списке нет задач.',
          label: 'Удалить список',
          run: () => deleteList(confirm.list.id),
        }
      }
      case 'delete-shared':
        return {
          title: `Удалить «${confirm.name}» для всех?`,
          description: 'Задачи пропадут у вас и у всех, с кем вы поделились. Это нельзя отменить.',
          label: 'Удалить для всех',
          run: async () => {
            leavePage()
            await deleteSpace(confirm.spaceId)
          },
        }
      case 'leave':
        return {
          title: `Выйти из «${confirm.name}»?`,
          description: 'Задачи пропадут у вас, у остальных останутся. Вернуться можно по новому приглашению.',
          label: 'Выйти',
          run: async () => {
            if (!userId) return
            leavePage()
            await removeMember(confirm.spaceId, userId)
          },
        }
    }
  })()

  return (
    <>
      {empty ? (
        <button
          type="button"
          onClick={() => startCreate({ kind: 'list' })}
          className="hover-tint rounded-sm py-1 pr-2 pl-5 text-left text-ui text-ink-3"
        >
          Создать первый список
        </button>
      ) : null}
      {rootFolders.map((f) => renderFolder(f, 0))}
      {rootLists.map((l) => renderList(l, 0))}
      {createRow(undefined, 0)}

      <ConfirmDialog
        open={confirm !== null}
        title={confirmText?.title ?? ''}
        description={confirmText?.description}
        confirmLabel={confirmText?.label ?? ''}
        onConfirm={() => void confirmText?.run()}
        onOpenChange={(open) => !open && setConfirm(null)}
      />
      {sharing ? <ShareDialog target={sharing} onClose={() => setSharing(null)} /> : null}
    </>
  )
}
