// Approved postcards. `text` is what screen readers get; the PNG is what people save.
export const CARDS = [
  { id: '01-final', text: 'В 2027-м финал будет реально финалом.' },
  { id: '02-plan', text: 'В 2027-м всё будет по плану. Ну, хотя бы примерно.' },
  { id: '03-feedback', text: 'В 2027-м правки будут в одном сообщении.' },
  { id: '04-small-project', text: 'Тот самый маленький проект окажется маленьким.' },
  { id: '05-task', text: 'Ты закроешь ту задачу. Да, ту самую.' },
  { id: '06-weekends', text: 'В 2027-м выходные будут выходными.' },
  { id: '07-like', text: '«Лайк, берём!» — и больше ничего.' },
  { id: '08-life', text: 'В 2027-м будет больше жизни, чем дедлайнов.' },
]
const KEY = 'gift-2027-seen'

/** Random without repeats until the whole set has been seen. Remembered only in this browser. */
export function pick(storage, random = Math.random) {
  let seen = []
  try { seen = JSON.parse(storage.getItem(KEY)) ?? [] } catch { /* private mode: every draw is fresh */ }
  if (!Array.isArray(seen)) seen = []
  let left = CARDS.filter((c) => !seen.includes(c.id))
  if (!left.length) { const last = seen.at(-1); seen = []; left = CARDS.filter((c) => c.id !== last) }
  const card = left[Math.floor(random() * left.length)]
  try { storage.setItem(KEY, JSON.stringify([...seen, card.id])) } catch { /* same */ }
  return card
}
