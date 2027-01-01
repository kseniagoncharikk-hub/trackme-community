// Saving and passing on. Every path has a fallback that needs no permission and no account.
import * as tg from './telegram.js?v=641e3093'

const host = () => window.giftHost ?? {}
const app = document.querySelector('meta[name="gift:telegram-app"]')?.content // https://t.me/<bot>/<app>
export const shareUrl = () => host().shareUrl ?? ((tg.mini && app) || `${location.origin}${location.pathname}`)
const TITLE = 'Загляни под ёлку'
const inTelegram = () => 'TelegramWebviewProxy' in window || 'TelegramWebview' in window || /Telegram/i.test(navigator.userAgent)
const touch = () => matchMedia('(pointer: coarse)').matches
const canShare = (data) => { try { return Boolean(navigator.share && (!data.files || navigator.canShare?.(data))) } catch { return false } }

const files = new Map()
/** The original PNG, fetched ahead so that the tap itself can hand it to the system sheet. */
export function png(card) {
  if (!files.has(card.id)) {
    const job = fetch(`cards/${card.id}.png`)
      .then((r) => { if (!r.ok) throw new Error(`card ${r.status}`); return r.blob() })
      .then((b) => new File([b], `producer-doesnt-cry-2027-${card.id}.png`, { type: 'image/png' }))
    job.catch(() => files.delete(card.id))
    files.set(card.id, job)
  }
  return files.get(card.id)
}

const aborted = (e) => e?.name === 'AbortError'

/** → 'done' | 'cancelled' | 'manual' (show the picture for a long press) */
export async function save(card) {
  const file = await png(card)
  const asked = tg.download(new URL(`cards/${card.id}.png`, location.href.split('#')[0]).href, file.name)
  if (asked) return asked
  if (host().save) return (await host().save(file)) ? 'done' : 'manual'
  if (touch() && canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'done' } catch (e) { if (aborted(e)) return 'cancelled' }
  }
  if (inTelegram()) return 'manual' // its WebView ignores downloads
  const url = URL.createObjectURL(file), a = Object.assign(document.createElement('a'), { href: url, download: file.name })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  return 'done'
}

export const options = async (card) => {
  const file = await Promise.race([png(card).catch(() => null), new Promise((r) => setTimeout(r, 1500, null))])
  return { link: canShare({ url: shareUrl() }), card: Boolean(file && canShare({ files: [file] })) }
}
export async function shareLink() { try { await navigator.share({ title: TITLE, url: shareUrl() }) } catch (e) { if (!aborted(e)) throw e } }
export async function shareCard(card) { try { await navigator.share({ files: [await png(card)] }) } catch (e) { if (!aborted(e)) throw e } }
export const telegramUrl = () => `https://t.me/share/url?url=${encodeURIComponent(shareUrl())}&text=${encodeURIComponent(TITLE)}`
export async function copy(field) {
  try { await navigator.clipboard.writeText(shareUrl()); return true } catch { /* older WebViews */ }
  field.focus(); field.select()
  try { return document.execCommand('copy') } catch { return false }
}
