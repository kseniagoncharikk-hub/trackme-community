import { clamp, smooth } from './math.js?v=641e3093'
import { ENTER_MS, OPEN_MS, anchors, ui } from './timeline.js?v=641e3093'
import { Renderer } from './renderer.js?v=641e3093'
import { pick } from './deck.js?v=641e3093'
import * as share from './share.js?v=641e3093'
import * as tg from './telegram.js?v=641e3093'
import { shaker } from './shake.js?v=641e3093'

const $ = (id) => document.getElementById(id)
const root = document.documentElement, stage = $('stage'), canvas = $('scene')
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const image = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => (i.decode?.() ?? Promise.resolve()).then(() => ok(i), () => ok(i)); i.onerror = no; i.src = src })

// tree → gift → opening → card. Every transition checks the state it leaves, so nothing starts twice.
let state = 'loading', a = anchors(), now = 0, last = 0, raf = 0, gl = null, card = null, keyboard = false
let ready = null, queued = false
const ptr = [0, 0]
let aim = 0
const CALM = { leave: 500, open: 1500 }

function setState(next) {
  state = next; root.dataset.state = next
  for (const [id, on] of [['first', next === 'tree'], ['second', next === 'gift'], ['third', next === 'card']]) $(id).inert = !on
  const focus = { gift: 'open', card: 'pass', tree: 'peek' }[next]
  if (keyboard && focus) $(focus).focus({ preventScroll: true })
}

// --- Clock ----------------------------------------------------------------------------------
function paint() {
  const reduced = calm.matches
  let t = now, film = a, veil = 1, ok = ui(now, a)
  if (reduced) {
    // Same story as quiet dissolves between held frames: no flight, no shake, no flare.
    const l = now - a.leave, o = now - a.open, dip = (x, m) => 1 - smooth(0, m * 0.45, x) * (1 - smooth(m * 0.55, m, x))
    const far = { start: -1e5, leave: 1e9, open: 1e9 }
    film = l > CALM.leave / 2 ? { ...far, leave: -1e5 } : far
    t = 0
    if (o > 250) { film = { ...film, open: -700 } }
    veil = Math.min(dip(l, CALM.leave), dip(o, 500)) * (1 - smooth(1000, 1450, o))
    if (now - a.start < 600 && l < 0) veil = smooth(0, 600, now - a.start)
    ok = {
      first: smooth(0, 500, now - a.start) * (1 - smooth(0, 200, l)), second: smooth(250, 500, l) * (1 - smooth(0, 200, o)),
      head: 1 - smooth(900, 1100, o), third: smooth(1150, 1500, o), cardShadow: smooth(1150, 1500, o),
    }
  }
  canvas.style.opacity = veil
  const show = (id, v) => { const s = $(id).style; s.opacity = v; s.visibility = v > 0.001 ? 'visible' : 'hidden' }
  show('first', ok.first); show('second', ok.second); show('third', ok.third); show('head', ok.head)
  $('first').style.setProperty('--in', 1 - ok.first); $('second').style.setProperty('--in', 1 - ok.second); $('third').style.setProperty('--in', 1 - ok.third)
  const end = reduced ? CALM.open : OPEN_MS, landed = now - a.open >= end
  $('card').style.opacity = reduced || !gl ? ok.cardShadow : landed ? 1 : 0
  $('cardShadow').style.opacity = ok.cardShadow
  if (gl && !(landed && reduced)) gl.render(t, film, reduced ? [0, 0] : ptr)
  if (landed && state === 'opening') { setState('card'); tg.tap('soft'); announce(card.text) }
  return state === 'card' && landed
}
function frame(time) {
  raf = 0
  const dt = clamp(time - last, 0, 100); last = time
  now += dt
  ptr[0] += (aim - ptr[0]) * (1 - Math.exp(-dt / 170)); ptr[1] += (ptr[0] - ptr[1]) * (1 - Math.exp(-dt / 120))
  if (gl) measure(dt)
  if (!paint()) play()
}
const play = () => { if (!raf && !capture) raf = requestAnimationFrame(frame) }
const wake = () => { if (!raf) last = performance.now(); play() }

// Slow device: fewer shutter samples and a smaller canvas; the lid, the ribbon and the card stay.
let slow = 0, seen = 0
function measure(dt) {
  if (++seen < 12) return
  slow = slow * 0.9 + (dt > 26 ? dt : 0) * 0.1
  if (slow > 20 && gl.tier > 0) { gl.tier--; slow = 0; seen = 0; layout() }
}

// --- Story ----------------------------------------------------------------------------------
async function prepare() {
  card = pick(safeStorage())
  const mine = card, el = $('card')
  el.alt = card.text
  ready = image(`cards/${card.id}.webp`).then((img) => {
    if (mine !== card) return
    el.src = img.src; gl?.setCard(img)
  })
  await ready.catch(() => { el.src = `cards/${card.id}.png` })
}
function peek() {
  if (state !== 'tree') return
  setState('leaving'); a.leave = now; listen(); wake()
  const wait = () => { if (now - a.leave < (calm.matches ? CALM.leave : ENTER_MS)) return requestAnimationFrame(wait); if (state === 'leaving') { setState('gift'); if (queued) open() } }
  later(wait)
}
async function open() {
  if (state === 'leaving') { queued = true; return }
  if (state !== 'gift') return
  queued = false; setState('waiting')
  if (!card) prepare()
  await Promise.race([Promise.allSettled([ready, second]), new Promise((r) => setTimeout(r, 4000))])
  setState('opening'); a.open = now; if (!tg.tap('heavy')) navigator.vibrate?.(12); tg.stopMotion(); aim = 0; wake()
  share.png(card).catch(() => {})
}
function again() {
  if (state !== 'card') return
  $('sheet').close?.()
  a = { start: -1e5, leave: now - 60, open: 1e9 }
  prepare(); setState('leaving'); listen(); wake()
  const wait = () => { if (now - a.leave < (calm.matches ? CALM.leave : ENTER_MS)) return requestAnimationFrame(wait); if (state === 'leaving') { setState('gift'); if (queued) open() } }
  later(wait)
}
const later = (f) => requestAnimationFrame(f)
const announce = (text) => { $('live').textContent = text }
const safeStorage = () => { try { return localStorage } catch { return { getItem: () => null, setItem() {} } } }

// --- Shake ----------------------------------------------------------------------------------
let listening = false, sensed = false
const shaken = shaker()
const onMotion = (e) => feel(e.accelerationIncludingGravity)
function feel(g) {
  if (!g || g.x == null) return
  sensed = true
  if (state !== 'gift' && state !== 'leaving') return
  const { sway, hit, done } = shaken(g, performance.now())
  aim = clamp(aim * 0.8 + sway * 0.03, -1, 1)
  if (state !== 'gift') return
  if (hit) tg.tap('light')
  if (done) open()
}
const asks = () => typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function'
function listen(granted) {
  // Called from the first tap. iOS needs its own question, and that waits for «Потряси подарок».
  if (!tg.motion(feel, () => listen2(granted))) return listen2(granted)
  setTimeout(() => { if (!sensed) listen2(granted) }, 800) // Telegram stayed silent: use the browser's sensor
}
function listen2(granted) {
  if (listening || typeof DeviceMotionEvent === 'undefined' || (asks() && !granted)) return
  listening = true; addEventListener('devicemotion', onMotion)
}
let asking = false
async function shake() {
  if (state !== 'gift' || asking) return
  if (sensed || !asks() || listening) return open()
  asking = true
  const answer = await DeviceMotionEvent.requestPermission().catch(() => 'denied')
  asking = false
  if (answer === 'granted') { listen2(true); announce('Теперь потряси телефон') } else open()
}

// --- Passing on -----------------------------------------------------------------------------
const note = (text) => { $('note').textContent = text }
let busy = false
async function onSave() {
  if (busy) return
  busy = true; note('')
  try {
    const r = await share.save(card)
    if (r === 'manual') { $('hold').src = `cards/${card.id}.png`; $('hold').alt = card.text; $('holder').showModal() }
  } catch { note('Не получилось скачать. Попробуй ещё раз') } finally { busy = false }
}
async function onPass() {
  $('tg').href = share.telegramUrl(); $('url').value = share.shareUrl(); note('')
  $('sheet').showModal()
  const can = await share.options(card)
  $('viaLink').hidden = !can.link; $('viaCard').hidden = !can.card
}
const failed = () => { $('sheetNote').textContent = 'Не получилось. Скопируй ссылку' }

// --- Wiring ---------------------------------------------------------------------------------
tg.start()
const capture = location.hash === '#capture'
function layout() {
  const w = stage.clientWidth, h = stage.clientHeight
  gl?.resize(w, h, devicePixelRatio || 1)
  gl?.setTarget($('card').getBoundingClientRect())
  if (!raf && state !== 'loading') paint()
}
addEventListener('keydown', () => { keyboard = true }, true)
addEventListener('pointerdown', () => { keyboard = false }, true)
addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) aim = e.clientX / innerWidth * 2 - 1 }, { passive: true })
addEventListener('pageshow', (e) => { if (e.persisted) wake() })
new ResizeObserver(layout).observe(stage)
calm.addEventListener?.('change', () => wake())
stage.addEventListener('click', (e) => { if (e.target.closest('button,a,dialog')) return; if (state === 'tree') peek(); else if (state === 'gift' || state === 'leaving') open() })
$('peek').onclick = peek; $('open').onclick = open; $('shake').onclick = shake; $('again').onclick = again
$('save').onclick = onSave; $('pass').onclick = onPass
$('tg').onclick = (e) => { if (tg.openLink(share.telegramUrl())) e.preventDefault() }
$('viaLink').onclick = () => share.shareLink().catch(failed)
$('viaCard').onclick = () => share.shareCard(card).catch(failed)
$('copy').onclick = async () => { $('sheetNote').textContent = (await share.copy($('url'))) ? 'Ссылка скопирована' : 'Выдели ссылку и скопируй' }
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close() })
$('sheet').addEventListener('close', () => { $('sheetNote').textContent = '' })
canvas.addEventListener('webglcontextlost', (e) => e.preventDefault())
canvas.addEventListener('webglcontextrestored', async () => {
  gl.build(); gl.cardTex = gl.giftTex = null; gl.setTree(await first); gl.setGift(await second)
  if (card) gl.setCard(await image(`cards/${card.id}.webp`))
  layout(); wake()
})

const first = image('art/tree.webp')
let second = null
try { gl = new Renderer(canvas) } catch { root.dataset.flat = '' }
if (gl) await first.then((m) => gl.setTree(m), () => { gl = null; root.dataset.flat = '' })
a.start = now; setState('tree'); layout(); wake()
const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 300))
second = image('art/gift.webp'); second.then((m) => gl?.setGift(m)).catch(() => {})
idle(() => { if (!card) prepare() })

// Frame-by-frame control for recording the motion test (gift/tools/record.mjs).
if (capture) window.film = { to(ms) { now = ms; paint() }, peek, open, get state() { return state }, get now() { return now }, get a() { return a }, tier(n) { gl.tier = n; layout() }, ready: () => Promise.all([ready ?? prepare(), second]) }
