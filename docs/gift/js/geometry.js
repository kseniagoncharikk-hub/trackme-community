// Layers cut from the approved frames (tools/layers.py), put back at the depth they were drawn at.
// Every vertex is un-projected along the camera ray through its own pixel: at rest the picture
// is the original art exactly, and once a layer turns, its faces part like a real box.
// Vertex: position 3, normal 3, texture 3 (u·w, v·w, w), extra 3.
import { clamp, mix, point } from './math.js?v=641e3093'
import { untie } from './timeline.js?v=641e3093'

export const STRIDE = 12, D = 11
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l] }

// Where each crop sits: [x, y in the frame, scale, x, y in the atlas, atlas size]
const AT = {
  tree: [80, 70, 0.8, 4, 4, 1024], treeShadow: [110, 1060, 0.8, 4, 864, 1024],
  body: [250, 505, 1, 4, 4, 2048], lid: [232, 396, 1, 4, 570, 2048], bow: [214, 184, 1, 4, 880, 2048],
  strip: [320, 560, 1, 760, 4, 2048], shadow: [150, 990, 0.8, 840, 600, 2048],
}
const uv = (c, x, y) => [(c[3] + (x - c[0]) * c[2]) / c[5], (c[4] + (y - c[1]) * c[2]) / c[5]]
const FRAME = { tree: [622, 610, 1 / 238], gift: [620, 650, 1 / 258] }
const lift = ([cx, cy, k], x, y, zpx) => { const z = zpx * k, f = (D - z) / D; return [(x - cx) * k * f, (cy - y) * k * f, z] }

class Mesh {
  v = []; i = []
  /** A vertex at frame pixel (x, y), zpx behind (-) or before (+) the front edge. */
  px(frame, crop, x, y, zpx, extra = [0, 0, 0]) {
    const p = lift(frame, x, y, zpx), [u, v] = uv(crop, x, y), w = D - p[2]
    this.v.push(...p, 0, 0, 1, u * w, v * w, w, ...extra)
    return this.v.length / STRIDE - 1
  }
  grid(frame, crop, xs, ys, z, extra = () => [0, 0, 0]) {
    const base = this.v.length / STRIDE, n = xs.length
    for (const y of ys) for (const x of xs) this.px(frame, crop, x, y, z(x, y), extra(x, y))
    for (let r = 0; r < ys.length - 1; r++) for (let c = 0; c < n - 1; c++) { const p = base + r * n + c; this.i.push(p, p + 1, p + n, p + 1, p + n + 1, p + n) }
  }
  data() { return { v: new Float32Array(this.v), i: new Uint16Array(this.i) } }
}
const span = (a, b, n) => Array.from({ length: n + 1 }, (_, k) => mix(a, b, k / n))

// The box seen from its front edge at x = 540: both sides run away from it.
// Depth is solved on the real plane of each side, so everything laid on it stays on it.
const side = (x) => {
  const [cx, , k] = FRAME.gift, X0 = (540 - cx) * k, [xe, ze] = x < 540 ? [252, -443.5 * k] : [990, -292.5 * k]
  const slope = ((xe - cx) * k * (D - ze) / D - X0) / ze, X = (x - cx) * k
  return x === 540 ? 0 : (X - X0) / (slope + X / D) / k
}

export function treeMesh() {
  const m = new Mesh()
  const half = (y) => (y < 260 ? 90 : Math.min(400, 90 + (y - 260) * 0.44))
  m.grid(FRAME.tree, AT.tree, span(82, 1168, 20), span(72, 1138, 20),
    (x, y) => -140 + half(y) * 0.75 * (1 - clamp(Math.abs(x - 628) / half(y)) ** 1.5),
    (x, y) => [0, 0, clamp((y - 90) / 1040) * 0.9]) // the crown leads, the skirt follows
  return m.data()
}
export function treeShadowMesh() { const m = new Mesh(); m.grid(FRAME.tree, AT.treeShadow, [112, 1148], [1062, 1252], () => -140); return m.data() }
export function shadowMesh() { const m = new Mesh(); m.grid([690, 1115, 1 / 258], AT.shadow, [152, 1188], [992, 1248], () => 0); return m.data() }

export function bodyMesh() {
  const m = new Mesh(), F = FRAME.gift, c = AT.body
  m.grid(F, c, [252, 540, 990], [507, 1058], (x) => side(x))
  // Inner back walls. Their plastic is borrowed from the opposite front face.
  const L = [268, 519, -426], B = [701, 443, -700], R = [972, 529, -280]
  for (const [p, q, x0, x1] of [[L, B, 590, 960], [B, R, 280, 520]]) {
    const base = m.v.length / STRIDE
    for (const [k, [x, y, z]] of [p, q].entries()) for (const d of [0, 1]) {
      const pos = lift(F, x, y, z), [u, v] = uv(c, k ? x1 : x0, d ? 930 : 640)
      pos[1] -= d * 1.66
      m.v.push(...pos, 0, 0, 1, u, v, 1, 2, d, 0)
    }
    m.i.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
  }
  return m.data()
}
export function lidMesh() {
  const m = new Mesh(), F = FRAME.gift, c = AT.lid, O = 10
  const top = (x, y) => 0.134 * (x - 540) + 4.19 * (y - 582) + O
  const edge = (x) => (x < 540 ? 582 - (540 - x) * 0.336 : 582 - (x - 540) * 0.187)
  const a = [[234, 398], [234, edge(234)], [540, 582], [1012, edge(1012)], [1012, 398]].map(([x, y]) => m.px(F, c, x, y, top(x, y)))
  for (let k = 1; k < 4; k++) m.i.push(a[0], a[k], a[k + 1])
  const s = [234, 540, 1012].map((x) => [m.px(F, c, x, edge(x), side(x) + O), m.px(F, c, x, 692, side(x) + O)])
  for (let k = 0; k < 2; k++) m.i.push(s[k][0], s[k][1], s[k + 1][0], s[k][1], s[k + 1][1], s[k + 1][0])
  return m.data()
}
export function bowMesh() {
  const m = new Mesh()
  const far = (x, y) => clamp((Math.hypot(x - 645, (y - 440) * 0.8) - 50) / 330) ** 1.3
  m.grid(FRAME.gift, AT.bow, span(216, 1008, 28), span(186, 488, 12), (x, y) => -350 + 70 * far(x, y), (x, y) => [Math.sign(x - 645), 0, far(x, y)])
  return m.data()
}
export function cardMesh() {
  const m = new Mesh(), n = 14
  for (let j = 0; j <= n; j++) for (let k = 0; k <= 1; k++) m.v.push(k - 0.5, (j / n - 0.5) * 1402 / 1122, 0, 0, 0, 1, k, 1 - j / n, 1, 0, 0, 0)
  for (let j = 0; j < n; j++) m.i.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2)
  return m.data()
}

// --- The two ribbon ends that come undone ------------------------------------------------------
const SEG = 40
const STRIPS = [
  { x0: 327, x1: 404, z: 1.54, out: norm([-1.54, 0, 1]), along: norm([1, 0, 1.54]), end: 1004, curl: 1, long: 2.1, seed: 0 },
  { x0: 756, x1: 862, z: -0.65, out: norm([0.65, 0, 1]), along: norm([1, 0, -0.65]), end: 1007, curl: -1, long: 1.9, seed: 1.7 },
]
export const ribbonArray = () => new Float32Array(STRIPS.length * (SEG + 1) * 2 * STRIDE)
export function ribbonIndex() {
  const i = []
  for (let s = 0; s < STRIPS.length; s++) for (let k = 0; k < SEG; k++) { const p = (s * (SEG + 1) + k) * 2; i.push(p, p + 1, p + 2, p + 1, p + 3, p + 2) }
  return new Uint16Array(i)
}
/**
 * Writes the ribbon in world space. `frames` are lid matrices at growing lag: the far end of
 * a strip is where the lid was a moment ago. That is the whole of the inertia.
 */
export function ribbon(out, t, a, frames, step) {
  const o = t - a.open, Y0 = 604
  STRIPS.forEach((r, n) => {
    const A = lift(FRAME.gift, r.x0, Y0, side(r.x0) + 7), B = lift(FRAME.gift, r.x1, Y0, side(r.x1) + 7)
    const half = Math.hypot(B[0] - A[0], B[2] - A[2]) / 2
    const c = [(A[0] + B[0]) / 2, A[1], (A[2] + B[2]) / 2], total = (r.end - Y0) * FRAME.gift[2] * (D - c[2]) / D
    const w0 = D - A[2], w1 = D - B[2]
    for (let k = 0; k <= SEG; k++) {
      const s = k / SEG, free = untie(t, a, s)
      if (k) {
        const phi = -Math.PI / 2 + free * (1.5 * s ** 0.8 + 0.55 * Math.sin(s * 5.2 - o / 170 + r.seed) * s), psi = r.curl * free * 3.1 * s ** 1.25
        const len = total / SEG * mix(1, r.long, free), h = Math.cos(phi)
        const d = [0, 1, 2].map((e) => h * (Math.cos(psi) * r.out[e] - Math.sin(psi) * r.along[e]))
        c[0] += d[0] * len; c[1] += (d[1] + Math.sin(phi)) * len; c[2] += d[2] * len
      }
      const psi = r.curl * free * 3.1 * s ** 1.25, W = norm([
        Math.cos(psi) * r.along[0] + Math.sin(psi) * r.out[0], 0.34 * free * s, Math.cos(psi) * r.along[2] + Math.sin(psi) * r.out[2]])
      const lag = clamp(95 * free * s / step, 0, frames.length - 1.001), f = Math.floor(lag), q = lag - f
      for (let e = 0; e < 2; e++) {
        const g = (e * 2 - 1) * half, p = [c[0] + W[0] * g, c[1] + W[1] * g, c[2] + W[2] * g]
        const P = point(frames[f], ...p), Q = point(frames[f + 1], ...p), j = ((n * (SEG + 1) + k) * 2 + e) * STRIDE
        const [u, v] = uv(AT.strip, e ? r.x1 : r.x0, mix(Y0, r.end, s)), w = mix(e ? w1 : w0, 1, free)
        for (let m = 0; m < 3; m++) out[j + m] = mix(P[m], Q[m], q)
        out[j + 6] = u * w; out[j + 7] = v * w; out[j + 8] = w
        out[j + 9] = e * 2 - 1; out[j + 10] = smoothFree(free); out[j + 11] = s
      }
    }
    for (let k = 0; k <= SEG; k++) {
      const at = (q) => (n * (SEG + 1) + q) * 2 * STRIDE, p = at(Math.max(0, k - 1)), q = at(Math.min(SEG, k + 1)), m = at(k)
      const N = norm(cross([0, 1, 2].map((e) => out[q + e] - out[p + e]), [0, 1, 2].map((e) => out[m + STRIDE + e] - out[m + e])))
      for (const e of [m, m + STRIDE]) { out[e + 3] = N[0]; out[e + 4] = N[1]; out[e + 5] = N[2] }
    }
  })
}
const smoothFree = (f) => clamp(f * 3)
