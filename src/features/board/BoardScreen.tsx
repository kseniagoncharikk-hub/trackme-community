import { Fragment, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { addColumn, boardCards, columnOf, columnsOf, DONE_COLUMN, isCleared, moveColumn } from '@/domain/board'
import { todayKey } from '@/domain/date'
import { subtaskProgress } from '@/domain/tasks'
import type { List, Task } from '@/domain/types'
import { isTaskDrag, readTaskDrag } from '@/features/calendar/drag'
import { useAddTask } from '@/features/tasks/useAddTask'
import { useShareFields } from '@/features/tasks/useShareFields'
import { pluralRu } from '@/lib/plural'
import { useListsStore } from '@/stores/listsStore'
import { canEditSpace, usePeople } from '@/stores/sharingStore'
import { useTagsStore } from '@/stores/tagsStore'
import { useTasksStore } from '@/stores/tasksStore'
import { PageHeader } from '@/ui/PageHeader'
import { BoardCard, type CardContext } from './BoardCard'
import { BoardColumnView } from './BoardColumnView'
import { DoneToolbar } from './DoneToolbar'
import { MoveSheet } from './MoveSheet'
import { useColumnDrag } from './useColumnDrag'
import { useMoveCard } from './useMoveCard'

/** How many done cards show at first: that column only grows. */
const DONE_SHOWN = 20

const NEW_COLUMN = 'Новая колонка'

interface BoardScreenProps {
  list: List
  extraMeta?: ReactNode
  actions?: ReactNode
}

/** A list as a board: the same tasks, in columns. */
export function BoardScreen({ list, extraMeta, actions }: BoardScreenProps) {
  const tasks = useTasksStore((s) => s.tasks)
  const toggleDone = useTasksStore((s) => s.toggleDone)
  const clearDone = useTasksStore((s) => s.clearDone)
  const restoreCleared = useTasksStore((s) => s.restoreCleared)
  const tags = useTagsStore((s) => s.tags)
  const updateColumns = useListsStore((s) => s.updateColumns)
  const [params, setParams] = useSearchParams()
  const shareFields = useShareFields()
  const addTask = useAddTask()
  const move = useMoveCard()
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<{ column: string; before: string | null } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  const [doneShown, setDoneShown] = useState(DONE_SHOWN)
  const [showCleared, setShowCleared] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const [touch] = useState(() => window.matchMedia('(hover: none)').matches)

  // Roles arrive after the lists do: reading them here redraws the board then.
  usePeople()
  const editable = canEditSpace(list.spaceId)
  const columns = useMemo(() => columnsOf(list), [list])
  const cards = useMemo(() => boardCards(tasks, list.id, columns), [tasks, list.id, columns])
  const done = cards.get(DONE_COLUMN) ?? []
  const cleared = done.filter(isCleared)
  // Once the last one is back there is nothing to look at.
  const viewCleared = showCleared && cleared.length > 0
  const columnDrag = useColumnDrag(
    scroller,
    columns.map((c) => c.id),
    (id, to) => updateColumns(list.id, (c) => moveColumn(c, id, to)),
  )
  // Subtasks count as they do in the list, so switching the view doesn't change the number.
  const open = tasks.filter((t) => t.listId === list.id && t.status !== 'done').length
  const selectedId = params.get('task')
  const movingTask = moving ? tasks.find((t) => t.id === moving) : undefined

  const ctx: CardContext = {
    today: todayKey(),
    tagName: (id) => tags.find((t) => t.id === id)?.name,
    progress: (id) => subtaskProgress(tasks, id),
    ...shareFields,
  }

  const select = (id: string) =>
    setParams((p) => {
      p.set('task', id)
      return p
    })

  const add = async (columnId: string, text: string) => {
    if (columnId !== DONE_COLUMN) {
      await addTask(text, { listId: list.id, columnId })
      return
    }
    setShowCleared(false)
    const task = await addTask(text, { listId: list.id })
    if (task) await toggleDone(task.id)
  }

  const endDrag = () => {
    setDragId(null)
    setOver(null)
  }

  const dragOver = (e: DragEvent, column: string, before: string | null) => {
    if (!editable || !isTaskDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
    // Done cards are sorted by time, so there is no place to point at.
    const place = column === DONE_COLUMN ? null : before
    if (over?.column !== column || over.before !== place) setOver({ column, before: place })
  }

  const drop = (e: DragEvent, column: string) => {
    if (!editable || !isTaskDrag(e)) return
    e.preventDefault()
    const task = tasks.find((t) => t.id === readTaskDrag(e)?.id)
    if (column === DONE_COLUMN && task?.status !== 'done') setShowCleared(false)
    if (task && task.listId === list.id) move(task, column, over?.column === column ? over.before : null)
    endDrag()
  }

  /** Above the middle of a card is before it, below is before the next one. */
  const overCard = (e: DragEvent<HTMLElement>, column: string, shown: readonly Task[], i: number) => {
    const box = e.currentTarget.getBoundingClientRect()
    const before = e.clientY < box.top + box.height / 2 ? shown[i] : shown[i + 1]
    dragOver(e, column, before?.id ?? null)
  }

  const addNewColumn = () => {
    const id = crypto.randomUUID()
    void updateColumns(list.id, (c) => addColumn(c, { id, name: NEW_COLUMN }))
    setRenaming(id)
  }

  return (
    // As tall as the page between its paddings: columns scroll inside, the board scrolls sideways.
    <div className="-mb-6 flex h-[calc(100dvh-93px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-[420px] flex-col md:h-[calc(100dvh-88px)]">
      <PageHeader
        title={list.name}
        meta={[`${open} ${pluralRu(open, ['задача', 'задачи', 'задач'])}`, ...(extraMeta ? [extraMeta] : [])]}
        aside={actions}
      />

      <div
        ref={scroller}
        className={`-mx-4 flex min-h-0 flex-1 items-start gap-3 overflow-x-auto px-4 pt-5 pb-3 [scrollbar-width:thin] max-md:scroll-pl-4 max-md:gap-2.5 md:mx-0 md:px-0 ${
          columnDrag.draggingId ? 'cursor-grabbing' : 'max-md:snap-x max-md:snap-mandatory'
        }`}
      >
        {columns.map((column, index) => {
          const isDone = column.id === DONE_COLUMN
          const all = !isDone ? (cards.get(column.id) ?? []) : viewCleared ? cleared : done.filter((t) => !isCleared(t))
          const shown = isDone ? all.slice(0, doneShown) : all
          const target = over?.column === column.id
          return (
            <BoardColumnView
              key={column.id}
              list={list}
              columns={columns}
              column={column}
              count={all.length}
              editable={editable}
              target={target}
              renaming={renaming === column.id}
              onRenaming={(on) => setRenaming(on ? column.id : null)}
              onDragOver={(e) => dragOver(e, column.id, null)}
              onDrop={(e) => drop(e, column.id)}
              onAdd={(text) => void add(column.id, text)}
              dragging={columnDrag.draggingId === column.id}
              style={columnDrag.styleOf(index)}
              onHeaderPress={(e) => columnDrag.start(e, column.id)}
              toolbar={
                isDone ? (
                  <DoneToolbar
                    done={done.length - cleared.length}
                    cleared={cleared.length}
                    viewing={viewCleared}
                    editable={editable}
                    onView={(on) => {
                      setShowCleared(on)
                      setDoneShown(DONE_SHOWN)
                    }}
                    onClear={() => void clearDone(list.id)}
                    onRestoreAll={() => void restoreCleared(cleared.map((t) => t.id)).then(() => setShowCleared(false))}
                  />
                ) : undefined
              }
            >
              {shown.map((task, i) => (
                <Fragment key={task.id}>
                  {target && over.before === task.id ? <DropMark /> : null}
                  <div className="pb-1.5" onDragOver={(e) => overCard(e, column.id, shown, i)}>
                    <BoardCard
                      task={task}
                      ctx={ctx}
                      selected={task.id === selectedId}
                      dragging={task.id === dragId}
                      draggable={!touch}
                      onSelect={() => select(task.id)}
                      onDragStart={() => setDragId(task.id)}
                      onDragEnd={endDrag}
                      onMove={() => setMoving(task.id)}
                      onRestore={isDone && viewCleared ? () => void restoreCleared([task.id]) : undefined}
                    />
                  </div>
                </Fragment>
              ))}
              {target && over.before === null && column.id !== DONE_COLUMN ? <DropMark /> : null}
              {all.length > shown.length ? (
                <button
                  type="button"
                  onClick={() => setDoneShown((n) => n + DONE_SHOWN)}
                  className="hover-tint mb-1 h-8 w-full rounded-sm px-2 text-left text-ui text-ink-2"
                >
                  Показать ещё {Math.min(DONE_SHOWN, all.length - shown.length)}
                </button>
              ) : null}
            </BoardColumnView>
          )
        })}
        {editable ? (
          <button
            type="button"
            aria-label="Добавить колонку"
            title="Добавить колонку"
            onClick={addNewColumn}
            className="hover-tint grid size-11 shrink-0 place-items-center rounded-md border border-dashed border-ink-3 text-[18px] text-ink-2"
          >
            +
          </button>
        ) : null}
      </div>

      {movingTask ? (
        <MoveSheet
          task={movingTask}
          columns={columns}
          current={columnOf(movingTask, columns)}
          onMove={(columnId) => move(movingTask, columnId)}
          onClose={() => setMoving(null)}
        />
      ) : null}
    </div>
  )
}

function DropMark() {
  return <div aria-hidden className="mb-1.5 h-0.5 bg-ink" />
}
