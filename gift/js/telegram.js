// Telegram Mini App bridge: the few documented events the gift needs, without Telegram's SDK.
// https://core.telegram.org/api/web-events
// Telegram also hands over the visitor's profile in the address. It is never read, kept or sent.
const launch = new URLSearchParams(location.hash.slice(1))
const version = parseFloat(launch.get('tgWebAppVersion') ?? '0')
const proxy = () => window.TelegramWebviewProxy
export const mini = version > 0 && Boolean(proxy() || window.external?.notify || window.parent !== window)

const waiting = new Map()
function receive(type, data) { waiting.get(type)?.(typeof data === 'string' ? JSON.parse(data || '{}') : data ?? {}) }
function post(type, data = {}) {
  if (!mini) return
  try {
    if (proxy()) proxy().postEvent(type, JSON.stringify(data))
    else if (window.parent !== window) window.parent.postMessage(JSON.stringify({ eventType: type, eventData: data }), 'https://web.telegram.org')
    else window.external.notify(JSON.stringify({ eventType: type, eventData: data }))
  } catch { /* an old client: the page works as an ordinary one */ }
}

export function start() {
  if (!mini) return
  // Clients answer under different names: Android calls Telegram.WebView, the iPhone app calls TelegramGameProxy.
  window.Telegram = { ...window.Telegram, WebView: { ...window.Telegram?.WebView, receiveEvent: receive } }
  window.TelegramGameProxy = { ...window.TelegramGameProxy, receiveEvent: receive }
  window.TelegramGameProxy_receiveEvent = receive
  addEventListener('message', (e) => {
    if (e.source !== window.parent || e.origin !== 'https://web.telegram.org') return
    try { const m = JSON.parse(e.data); receive(m.eventType, m.eventData) } catch { /* not ours */ }
  })
  post('web_app_ready'); post('web_app_expand')
  if (version >= 6.1) { post('web_app_set_header_color', { color: '#fbf3ef' }); post('web_app_set_background_color', { color: '#fbf3ef' }) }
  if (version >= 7.7) post('web_app_setup_swipe_behavior', { allow_vertical_swipe: false }) // a shake must not close the app
}
/** Telegram's own sensor: no permission question, on iPhone too. */
export function motion(onSample, onFail) {
  if (!mini || version < 8) return false
  waiting.set('accelerometer_changed', onSample); waiting.set('accelerometer_failed', onFail)
  post('web_app_start_accelerometer', { refresh_rate: 40 })
  return true
}
export const stopMotion = () => { if (mini && version >= 8) post('web_app_stop_accelerometer') }
export const tap = (style) => { if (mini && version >= 6.1) post('web_app_trigger_haptic_feedback', { type: 'impact', impact_style: style }); return mini }
export function download(url, name) {
  if (!mini || version < 8) return null
  return new Promise((done) => {
    waiting.set('file_download_requested', (e) => done(e.status === 'cancelled' ? 'cancelled' : 'done'))
    post('web_app_request_file_download', { url, file_name: name })
  })
}
/** Opens a t.me address inside Telegram. */
export function openLink(url) {
  if (!mini || version < 6.1) return false
  const u = new URL(url); post('web_app_open_tg_link', { path_full: u.pathname + u.search }); return true
}
