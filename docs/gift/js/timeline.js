// The whole film as pure functions of time. Nothing here keeps state, so echoes and
// motion blur are simply the same scene asked about a slightly earlier moment.
import { about, bump, clamp, inCubic, inOut, mix, mul, outCubic, outQuint, ramp, settle, smooth, trs } from './math.js?v=641e3093'

const NEVER = 1e9
export const OPEN_MS = 1800
export const ENTER_MS = 850
export const anchors = () => ({ start: 0, leave: NEVER, open: NEVER })

// The layers are cut from a fixed three-quarter view, so turns stay within about 20 degrees:
// enough for real parallax between faces, never enough to show a side the art does not have.
const CORE = [0, -0.25, -1.4], LID = [0, 0.3, -1.4]

export function tree(t, a, ptr = 0) {
  const i = ramp(0, 1500, t - a.start), l = t - a.leave, s = t / 1000
  const go = inCubic(ramp(70, 720, l)), dip = bump(0, 110, 300, l)
  const y = 0.05 * Math.sin(s * 1.05) - 0.1 * (1 - outQuint(i)) - 0.12 * dip + 6.6 * go
  return {
    show: l < 720, y,
    alpha: smooth(0, 0.45, i) * (1 - smooth(430, 700, l)),
    blur: 0.05 * (1 - outCubic(i)) + 0.05 * smooth(200, 700, l),
    m: about([0, 0, -0.6], [0.1 * go, y, -7 * go],
      [0.025 * Math.sin(s * 0.7) - 0.2 * go, 0.07 * Math.sin(s * 0.5) + 0.17 * ptr + 0.35 * go, 0.01 * Math.sin(s * 0.8) - 0.06 * go],
      [1, 1 - 0.045 * dip + 0.1 * go, 1]),
  }
}

/** The gift as one rigid thing; lid and body take it from here after they part. */
function gift(t, a, ptr) {
  const e = ramp(260, 260 + 1050, t - a.leave), o = t - a.open, s = t / 1000
  const calm = 1 - 0.85 * smooth(0, 160, o), k = settle(e, 1.5, 3.4)
  const wind = bump(0, 110, 260, o), hit = settle(ramp(110, 620, o), 1.35, 2.6)
  const squash = bump(0, 90, 200, o), stretch = bump(130, 230, 420, o)
  return about(CORE,
    [
      0.03 * Math.sin(s * 0.8) * calm - 0.2 * wind + 0.2 * hit,
      -6.2 * (1 - k) + 0.085 * Math.sin(s * 1.25) * calm - 0.2 * wind + 0.36 * hit,
      -1.2 * (1 - k),
    ],
    [
      0.03 * Math.sin(s * 0.9) * calm + 0.25 * (1 - k) - 0.05 * hit,
      0.09 * Math.sin(s * 0.62) * calm + 0.16 * ptr * calm - 0.42 * (1 - k) - 0.24 * wind + 0.15 * hit,
      0.032 * Math.sin(s * 0.95) * calm - 0.13 * ptr * calm - 0.4 * (1 - k) - 0.2 * wind + 0.21 * hit,
    ],
    [1 + 0.075 * squash - 0.05 * stretch, 1 - 0.15 * squash + 0.1 * stretch, 1],
  )
}

export function lid(t, a, ptr = 0) {
  const o = t - a.open, g = gift(t, a, ptr)
  if (o < 370) return g
  const u = (o - 370) / 1000, k = outCubic(clamp(u)), out = Math.max(0, u - 0.34)
  // Leaves along the diagonal, up, right and towards the lens; then passes out of frame.
  return mul(trs([0.5 * k + 2.4 * out, 1.9 * k + 3.8 * out, 0.4 * k + 3.2 * out], [0, 0, 0]),
    mul(g, about(LID, [0, 0, 0], [0.1 * k, 0.1 * k, -0.3 * k - 0.5 * out])))
}

export function body(t, a, ptr = 0) {
  const o = t - a.open, g = gift(t, a, ptr)
  if (o < 370) return g
  const k = settle(ramp(370, 980, o), 1.3, 2.6), f = inCubic(ramp(880, 1620, o))
  return mul(trs([-0.3 * k - 0.5 * f, -0.66 * k - 5.5 * f, -1.5 * f], [0, 0, 0]), mul(g, about(CORE, [0, 0, 0], [0.14 * k + 0.2 * f, -0.1 * k, -0.24 * k - 0.35 * f])))
}

export const giftLook = (t, a) => {
  const o = t - a.open
  return {
    show: t - a.leave > 240 && o < 1640,
    bodyAlpha: 1 - smooth(1300, 1620, o), bodyBlur: 0.045 * smooth(950, 1550, o),
    lidAlpha: 1 - smooth(1150, 1450, o), lidBlur: 0.06 * smooth(750, 1350, o),
    glint: o < 0 ? -9 : mix(-2.6, 3.6, ramp(330, 980, o)),
    glow: bump(430, 780, 1250, o),
  }
}

/** 0 tied, 1 free. The free end (sigma = 1) lets go first. */
export const untie = (t, a, sigma) => inOut(ramp(0, 430, t - a.open - 290 - (1 - sigma) * 130))

/**
 * The card in view space: from inside the box to the exact rectangle the HTML card occupies.
 * `box` is the cavity centre in view space, `to` is {pos, size}.
 */
export function card(t, a, box, to) {
  const o = t - a.open
  const p = settle(ramp(800, 1620, o), 1.28, 2.7), r = outCubic(ramp(740, 1560, o)), lift = bump(700, 980, 1420, o)
  const rest = settle(ramp(900, 1800, o), 2.1, 3.1)
  const z = mix(box[2], to.pos[2], p)
  const s = mix(1.12, to.size, p) * (1 + 0.02 * (1 - rest) * smooth(900, 1000, o))
  return {
    show: o > 640 && o < OPEN_MS + 1,
    m: trs(
      [mix(box[0], to.pos[0], p) + 0.1 * lift, mix(box[1], to.pos[1], p) + 0.75 * lift, z],
      [0.62 * (1 - r), -3.9 * (1 - r), -0.36 * (1 - rest)],
      [s, s, s],
    ),
    bend: -0.5 * bump(820, 1060, 1560, o),
  }
}

/** How strongly the optical echo shows. Quiet at rest, loud in the hit. */
export const echo = (t, a) => {
  const o = t - a.open, l = t - a.leave
  return clamp(0.5 * bump(0, 260, 760, l) + bump(40, 260, 1000, o) + 0.5 * bump(300, 620, 1300, l))
}
export const shadow = (t, a) => {
  const o = t - a.open, l = t - a.leave
  return {
    tree: smooth(200, 1300, t - a.start) * (1 - smooth(40, 380, l)),
    gift: smooth(420, 1150, l) * (1 - smooth(820, 1420, o)),
  }
}

/** Interface opacity lives on the same clock as the picture. */
export const ui = (t, a) => {
  const l = t - a.leave, o = t - a.open
  return {
    first: smooth(150, 900, t - a.start) * (1 - smooth(0, 220, l)),
    second: smooth(560, 1000, l) * (1 - smooth(0, 180, o)),
    head: 1 - smooth(700, 1100, o),
    third: smooth(1460, 1860, o),
    cardShadow: smooth(1180, 1800, o),
  }
}
