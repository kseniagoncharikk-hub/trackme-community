import { useState, type ReactNode } from 'react'
import { differenceInCalendarDays } from 'date-fns'
import { addDaysToKey, fromDateKey, isTimeOfDay, todayKey } from '@/domain/date'
import { dueDatePatch, waitingDays } from '@/domain/tasks'
import type { Priority, Task } from '@/domain/types'
import { ColumnField } from '@/features/board/ColumnField'
import { CommentsSection } from '@/features/comments/CommentsSection'
import { FocusControls } from '@/features/focus/FocusField'
import { useTimeSpent } from '@/features/focus/useTimeSpent'
import { formatDateFull, formatDueDate } from '@/lib/formatDate'
import { useListsStore } from '@/stores/listsStore'
import { useSessionStore } from '@/stores/sessionStore'
import { canEditSpace, isSharedSpace, peopleOf, userById, usePeople } from '@/stores/sharingStore'
import { useTagsStore } from '@/stores/tagsStore'
import { useTasksStore } from '@/stores/tasksStore'
import { Avatar } from '@/ui/Avatar'
import { Calendar } from '@/ui/Calendar'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/ui/Menu'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/ui/Popover'
import { Checkbox } from './Checkbox'
import { TagPicker } from './TagPicker'
import { useCompleteTask } from './useCompleteTask'

const PRIORITIES: readonly { value: Priority; label: string }[] = [
  { value: 0, label: 'нет' },
  { value: 1, label: 'низкий' },
  { value: 2, label: 'средний' },
  { value: 3, label: 'высокий' },
]

interface TaskPanelProps {
  taskId: string
  onSelect: (id: string) => void
  onClose: () => void
}

export function TaskPanel({ taskId, onSelect, onClose }: TaskPanelProps) {
  const task = useTasksStore((s) => s.tasks.find((t) => t.id === taskId))
  if (!task) return null
  // Keyed so local field drafts reset when another task opens.
  return <TaskPanelBody key={task.id} task={task} onSelect={onSelect} onClose={onClose} />
}

function TaskPanelBody({ task, onSelect, onClose }: { task: Task } & Omit<TaskPanelProps, 'taskId'>) {
  const { updateTask, moveTask, toggleWaiting, deleteTask, createTask } = useTasksStore.getState()
  const allTasks = useTasksStore((s) => s.tasks)
  const lists = useListsStore((s) => s.lists)
  const tags = useTagsStore((s) => s.tags)
  const sharing = usePeople()
  const { checked, toggle } = useCompleteTask(task)
  const editable = canEditSpace(task.spaceId)
  const shared = isSharedSpace(sharing, task.spaceId)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [dateOpen, setDateOpen] = useState(false)
  const [startOpen, setStartOpen] = useState(false)
  const spent = useTimeSpent(task)

  const today = todayKey()
  const parent = task.parentId ? allTasks.find((t) => t.id === task.parentId) : undefined
  const subtasks = allTasks.filter((t) => t.parentId === task.id).sort((a, b) => a.order - b.order)
  const list = lists.find((l) => l.id === task.listId)
  const sortedLists = lists
    .filter((l) => canEditSpace(l.spaceId))
    .sort((a, b) => Number(!!b.isInbox) - Number(!!a.isInbox) || a.order - b.order)

  const setDate = (dueDate: string | undefined) => void updateTask(task.id, dueDatePatch(task, dueDate))
  const range = task.startDate && task.dueDate ? { from: task.startDate, to: task.dueDate } : undefined

  return (
    <aside
      aria-label="Задача"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) onClose()
      }}
      className="fixed inset-0 z-40 flex w-full flex-col overflow-y-auto bg-paper px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-[calc(32px+env(safe-area-inset-bottom))] md:static md:z-auto md:w-[380px] md:shrink-0 md:border-l md:border-rule md:px-6 md:pt-6 md:pb-8"
    >
      <div className="flex items-center justify-between">
        {parent ? (
          <button type="button" onClick={() => onSelect(parent.id)} className="hover-tint truncate rounded-sm text-ui text-ink-2">
            ‹ {parent.title}
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          aria-label="Закрыть"
          onClick={onClose}
          className="hover-tint mono grid size-11 place-items-center rounded-sm text-mono text-ink-2 md:size-7"
        >
          ×
        </button>
      </div>

      <div className="mt-4 flex items-start gap-3">
        <span className="mt-[7px] pl-[7px]">
          <Checkbox
            checked={checked}
            waiting={task.status === 'waiting'}
            label={task.status === 'done' ? 'Вернуть в работу' : 'Выполнить'}
            disabled={!editable}
            onToggle={toggle}
          />
        </span>
        <TitleField task={task} disabled={!editable} onSave={(title) => void updateTask(task.id, { title })} />
      </div>
      {!editable ? <p className="mt-2 text-ui text-ink-2">Только просмотр: менять задачи в этом списке нельзя.</p> : null}

      {/* A disabled fieldset turns every control inside read-only at once. */}
      <fieldset disabled={!editable} className="contents">
      <dl className="mt-6 border-t border-rule">
        <Field label="Список">
          {parent ? (
            <span className="text-ink-3">{list?.name} — как у задачи</span>
          ) : (
            <Menu>
              <MenuTrigger className="hover-tint -mx-1 truncate rounded-sm px-1 text-left">{list?.name}</MenuTrigger>
              <MenuContent>
                {sortedLists.map((l) => (
                  <MenuItem
                    key={l.id}
                    disabled={l.id === task.listId}
                    onSelect={() => void moveTask(task.id, l.id).then((id) => id !== task.id && onSelect(id))}
                  >
                    {l.name}
                  </MenuItem>
                ))}
              </MenuContent>
            </Menu>
          )}
        </Field>

        {shared ? (
          <Field label="Исполнитель">
            <AssigneeField task={task} />
          </Field>
        ) : null}

        {list && !task.parentId ? <ColumnField task={task} list={list} /> : null}

        {task.status !== 'done' ? (
          <Field label="Статус">
            <div className="flex items-center gap-3">
              <div role="radiogroup" aria-label="Статус" className="flex shrink-0 gap-1">
                {(['active', 'waiting'] as const).map((status) => {
                  const on = task.status === status
                  return (
                    <button
                      key={status}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => !on && void toggleWaiting(task.id)}
                      className={`h-6 rounded-sm px-1.5 text-ui whitespace-nowrap ${on ? 'bg-ink text-paper' : 'hover-tint text-ink-2'}`}
                    >
                      {status === 'active' ? 'в работе' : 'жду ответа'}
                    </button>
                  )
                })}
              </div>
              {task.status === 'waiting' && waitingDays(task, today) > 0 ? (
                <span className="mono text-mono whitespace-nowrap text-ink-2">{waitingDays(task, today)} дн.</span>
              ) : null}
            </div>
          </Field>
        ) : null}

        {task.status === 'waiting' ? (
          <Field label="Жду от">
            <PlainInput
              key={`for-${task.waitingFor ?? ''}`}
              initial={task.waitingFor ?? ''}
              placeholder="имя или компания"
              parse={(text) => (text === '' ? null : text)}
              onSave={(value) => void updateTask(task.id, { waitingFor: value ?? undefined })}
            />
          </Field>
        ) : null}

        <Field label="Дата">
          <Popover open={dateOpen} onOpenChange={setDateOpen}>
            <PopoverTrigger
              aria-label={task.dueDate ? `Дата: ${formatDateFull(task.dueDate)}. Изменить` : 'Дата не задана. Выбрать'}
              className="hover-tint mono -mx-1 rounded-sm px-1 text-left text-mono"
            >
              {task.dueDate ? (
                <span className={task.dueDate === today ? 'text-accent-ink' : task.dueDate < today ? 'font-medium' : ''}>
                  {formatDateFull(task.dueDate)}
                  <span className="ml-3 text-ink-2">{formatDueDate(task.dueDate)}</span>
                </span>
              ) : (
                <span className="text-ink-3">без даты</span>
              )}
            </PopoverTrigger>
            <PopoverContent>
              <div className="mb-3 flex gap-1">
                {[
                  { label: 'Сегодня', key: today },
                  { label: 'Завтра', key: addDaysToKey(today, 1) },
                ].map((q) => (
                  <PopoverClose key={q.label} onClick={() => setDate(q.key)} className="hover-tint h-7 rounded-sm border border-rule px-2">
                    {q.label}
                  </PopoverClose>
                ))}
                <PopoverClose onClick={() => setDate(undefined)} className="hover-tint ml-auto h-7 rounded-sm px-2 text-ink-2">
                  Без даты
                </PopoverClose>
              </div>
              <Calendar
                value={task.dueDate}
                today={today}
                range={range}
                onChange={(key) => {
                  setDate(key)
                  setDateOpen(false)
                }}
              />
            </PopoverContent>
          </Popover>
        </Field>

        {task.dueDate ? (
          <Field label="Начало">
            <Popover open={startOpen} onOpenChange={setStartOpen}>
              <PopoverTrigger
                aria-label={task.startDate ? `Начало периода: ${formatDateFull(task.startDate)}. Изменить` : 'Без периода. Выбрать начало'}
                className="hover-tint mono -mx-1 rounded-sm px-1 text-left text-mono"
              >
                {task.startDate ? (
                  <span>
                    {formatDateFull(task.startDate)}
                    <span className="ml-3 text-ink-2">{periodDays(task.startDate, task.dueDate)}</span>
                  </span>
                ) : (
                  <span className="text-ink-3">без периода</span>
                )}
              </PopoverTrigger>
              <PopoverContent>
                <p className="mb-3 text-ui text-ink-2">Период закончится датой задачи</p>
                <Calendar
                  value={task.startDate}
                  today={today}
                  range={range}
                  max={addDaysToKey(task.dueDate, -1)}
                  onChange={(key) => {
                    void updateTask(task.id, { startDate: key })
                    setStartOpen(false)
                  }}
                />
                {task.startDate ? (
                  <PopoverClose
                    onClick={() => void updateTask(task.id, { startDate: undefined })}
                    className="hover-tint mt-3 h-7 rounded-sm px-2 text-ink-2"
                  >
                    Без периода
                  </PopoverClose>
                ) : null}
              </PopoverContent>
            </Popover>
          </Field>
        ) : null}

        <Field label="Время">
          <MonoInput
            key={`time-${task.dueTime ?? ''}`}
            initial={task.dueTime ?? ''}
            placeholder={task.dueDate ? 'чч:мм' : 'сначала дата'}
            disabled={!task.dueDate}
            parse={(text) => (text === '' ? null : isTimeOfDay(normalizeTime(text)) ? normalizeTime(text) : undefined)}
            onSave={(value) => void updateTask(task.id, { dueTime: value ?? undefined })}
          />
        </Field>

        {task.status !== 'done' && editable ? (
          <Field label="Фокус">
            <FocusControls task={task} />
          </Field>
        ) : null}

        {spent ? (
          <Field label="Затрачено">
            <span className="mono text-mono">
              {spent.total}
              {spent.today ? <span className="ml-3 text-ink-2">сегодня {spent.today}</span> : null}
            </span>
          </Field>
        ) : null}

        <Field label="Приоритет">
          <div role="radiogroup" aria-label="Приоритет" className="flex gap-1">
            {PRIORITIES.map((p) => {
              const on = task.priority === p.value
              return (
                <button
                  key={p.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => void updateTask(task.id, { priority: p.value })}
                  className={`h-6 rounded-sm px-1.5 text-ui ${on ? 'bg-ink text-paper' : 'hover-tint text-ink-2'}`}
                >
                  {p.label}
                </button>
              )
            })}
          </div>
        </Field>

        <Field label="Теги">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2">
            {task.tags.map((id) => {
              const name = tags.find((t) => t.id === id)?.name
              if (!name) return null
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={`Убрать тег ${name}`}
                  onClick={() => void updateTask(task.id, { tags: task.tags.filter((t) => t !== id) })}
                  className="hover-tint mono rounded-sm px-1 text-mono text-ink-2"
                >
                  #{name} <span className="text-ink-3">×</span>
                </button>
              )
            })}
            <TagPicker selected={task.tags} onChange={(ids) => void updateTask(task.id, { tags: ids })} />
          </div>
        </Field>
      </dl>
      </fieldset>

      <NotesField task={task} disabled={!editable} onSave={(notes) => void updateTask(task.id, { notes })} />

      {!parent ? (
        <section className="mt-8">
          <h3 className="mb-1 flex items-baseline justify-between text-ui font-semibold">
            Подзадачи
            {subtasks.length ? (
              <span className="mono text-mono font-normal text-ink-2">
                {subtasks.filter((s) => s.status === 'done').length}/{subtasks.length}
              </span>
            ) : null}
          </h3>
          <ul className="border-t border-rule">
            {subtasks.map((s) => (
              <SubtaskItem
                key={s.id}
                task={s}
                editable={editable}
                assignee={shared ? userById(sharing, s.assignedTo) : undefined}
                onOpen={() => onSelect(s.id)}
              />
            ))}
          </ul>
          {editable ? <AddSubtask onAdd={(title) => void createTask({ title, listId: task.listId, parentId: task.id })} /> : null}
        </section>
      ) : null}

      {shared ? <CommentsSection task={task} /> : null}

      <div className="mt-auto flex items-center justify-between pt-8">
        <span className="mono text-mono text-ink-3">
          создана {formatDateFull(todayKey(task.createdAt))}
          {shared ? ` · ${userById(sharing, task.createdBy)?.name ?? ''}` : ''}
        </span>
        {editable ? (
          <button type="button" onClick={() => setConfirmDelete(true)} className="hover-tint rounded-sm px-1 text-ui text-ink-2 underline decoration-1 underline-offset-2">
            Удалить задачу
          </button>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={`Удалить задачу «${task.title}»?`}
        description={subtasks.length ? 'Подзадачи удалятся вместе с ней.' : undefined}
        confirmLabel="Удалить задачу"
        onOpenChange={setConfirmDelete}
        onConfirm={() => {
          onClose()
          void deleteTask(task.id)
        }}
      />
    </aside>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-[38px] grid-cols-[104px_minmax(0,1fr)] items-center border-b border-rule">
      <dt className="text-ui text-ink-2">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  )
}

function TitleField({ task, disabled, onSave }: { task: Task; disabled: boolean; onSave: (title: string) => void }) {
  const [value, setValue] = useState(task.title)
  const save = () => {
    const title = value.trim()
    if (title && title !== task.title) onSave(title)
    else setValue(task.title)
  }
  return (
    <textarea
      value={value}
      rows={1}
      readOnly={disabled}
      aria-label="Название"
      onChange={(e) => setValue(e.target.value.replace(/\n/g, ' '))}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      className={`field-sizing-content w-full resize-none bg-transparent text-title font-semibold outline-none focus-visible:outline-none ${
        task.status === 'done' ? 'text-ink-3' : ''
      }`}
    />
  )
}

function NotesField({ task, disabled, onSave }: { task: Task; disabled: boolean; onSave: (notes: string) => void }) {
  const [value, setValue] = useState(task.notes)
  if (disabled && !task.notes) return null
  return (
    <textarea
      value={value}
      readOnly={disabled}
      aria-label="Заметки"
      placeholder="Заметки"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value !== task.notes && onSave(value)}
      className="field-sizing-content mt-6 min-h-[96px] w-full resize-none bg-transparent leading-6 outline-none placeholder:text-ink-3 focus-visible:outline-none"
    />
  )
}

/**
 * Text field that saves on blur or Enter. `parse` returns the value, null for
 * "clear", or undefined for invalid input, which reverts the field.
 */
function MonoInput<T>(props: SavingInputProps<T>) {
  return <SavingInput {...props} className="mono text-mono" />
}

function PlainInput<T>(props: SavingInputProps<T>) {
  return <SavingInput {...props} className="text-ui" />
}

interface SavingInputProps<T> {
  initial: string
  placeholder: string
  disabled?: boolean
  parse: (text: string) => T | null | undefined
  onSave: (value: T | null) => void
}

function SavingInput<T>({ initial, placeholder, disabled, parse, onSave, className }: SavingInputProps<T> & { className: string }) {
  const [value, setValue] = useState(initial)
  const commit = () => {
    const text = value.trim()
    if (text === initial) return
    const parsed = parse(text)
    if (parsed === undefined) setValue(initial)
    else onSave(parsed)
  }
  return (
    <input
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      className={`${className} -mx-1 w-full rounded-sm bg-transparent px-1 outline-none placeholder:text-ink-3 focus-visible:bg-select focus-visible:outline-none disabled:cursor-not-allowed`}
    />
  )
}

/** Length of a period, both ends included: `5 дн.` */
function periodDays(start: string, due: string): string {
  return `${differenceInCalendarDays(fromDateKey(due), fromDateKey(start)) + 1} дн.`
}

/** `930` → `09:30`, `9:30` → `09:30`; anything else is returned as typed. */
function normalizeTime(text: string): string {
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(text.trim())
  return m ? `${m[1]?.padStart(2, '0')}:${m[2]}` : text
}

function SubtaskItem({
  task,
  editable,
  assignee,
  onOpen,
}: {
  task: Task
  editable: boolean
  assignee: { id: string; name: string; avatar?: string } | undefined
  onOpen: () => void
}) {
  const { checked, completing, toggle } = useCompleteTask(task)
  const me = useSessionStore((s) => s.currentUserId)
  const done = task.status === 'done'
  return (
    <li className="hover-tint grid h-[38px] grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-rule pl-[7px]">
      <Checkbox
        checked={checked}
        disabled={!editable}
        label={done ? `Вернуть в работу: ${task.title}` : `Выполнить: ${task.title}`}
        onToggle={toggle}
      />
      <button
        type="button"
        onClick={onOpen}
        className={`truncate text-left transition-opacity duration-150 ${completing ? 'opacity-50' : ''} ${
          done ? 'text-ink-3 line-through decoration-1' : ''
        }`}
      >
        {task.title}
      </button>
      {assignee ? <Avatar user={assignee} size={16} mine={assignee.id === me} className="mr-1" /> : <span />}
    </li>
  )
}

/** Who does the task: anyone in the shared list, or nobody. */
function AssigneeField({ task }: { task: Task }) {
  const sharing = usePeople()
  const updateTask = useTasksStore((s) => s.updateTask)
  const people = peopleOf(sharing, task.spaceId).sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  const current = userById(sharing, task.assignedTo)
  const me = useSessionStore((s) => s.currentUserId)
  return (
    <Menu>
      <MenuTrigger className="hover-tint -mx-1 flex max-w-full items-center gap-2 rounded-sm px-1 text-left">
        {current ? (
          <>
            <Avatar user={current} size={20} mine={current.id === me} />
            <span className="truncate">{current.name}</span>
          </>
        ) : (
          <span className="text-ink-3">никто</span>
        )}
      </MenuTrigger>
      <MenuContent>
        <MenuItem disabled={!task.assignedTo} onSelect={() => void updateTask(task.id, { assignedTo: undefined })}>
          Никто
        </MenuItem>
        {people.map((u) => (
          <MenuItem key={u.id} disabled={u.id === task.assignedTo} onSelect={() => void updateTask(task.id, { assignedTo: u.id })}>
            <span className="flex items-center gap-2">
              <Avatar user={u} size={20} />
              {u.name}
            </span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  )
}

function AddSubtask({ onAdd }: { onAdd: (title: string) => void }) {
  const [value, setValue] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const title = value.trim()
        if (!title) return
        setValue('')
        onAdd(title)
      }}
      className="grid h-[38px] grid-cols-[14px_minmax(0,1fr)] items-center gap-x-3 border-b border-rule pl-[7px] has-[input:focus-visible]:bg-select"
    >
      <span aria-hidden className="relative size-3.5">
        <span className="absolute top-px left-1.5 h-3 w-px bg-ink-3" />
        <span className="absolute top-1.5 left-px h-px w-3 bg-ink-3" />
      </span>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Добавить шаг"
        aria-label="Новая подзадача"
        className="min-w-0 bg-transparent outline-none placeholder:text-ink-3 focus-visible:outline-none"
      />
    </form>
  )
}
