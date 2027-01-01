export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ожидается объект')
  return value as Record<string, unknown>
}

export function textField(value: unknown, name: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Некорректное поле ${name}`)
  return value.trim()
}

export function createInput(value: unknown) {
  const v = object(value)
  const allowed = ['requestId', 'spaceId', 'listId', 'title', 'notes', 'dueDate', 'dueTime', 'priority']
  if (Object.keys(v).some((k) => !allowed.includes(k))) throw new Error('Неизвестное поле')
  const requestId = textField(v.requestId, 'requestId', 100)
  const spaceId = textField(v.spaceId, 'spaceId')
  const listId = textField(v.listId, 'listId')
  const title = textField(v.title, 'title', 1000)
  const notes = v.notes ?? ''
  if (typeof notes !== 'string' || notes.length > 10000) throw new Error('Некорректные заметки')
  const priority = v.priority ?? 0
  if (![0, 1, 2, 3].includes(priority as number)) throw new Error('Некорректный приоритет')
  if (v.dueDate !== undefined && (typeof v.dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.dueDate) || !Number.isFinite(Date.parse(v.dueDate)) || new Date(v.dueDate).toISOString().slice(0, 10) !== v.dueDate)) throw new Error('Дата должна быть YYYY-MM-DD')
  if (v.dueTime !== undefined && (!v.dueDate || typeof v.dueTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.dueTime))) throw new Error('Время должно быть HH:mm вместе с датой')
  return { requestId, spaceId, listId, title, notes, priority, dueDate: v.dueDate, dueTime: v.dueTime }
}
