// Small math kit. Matrices are column-major, as WebGL wants them.
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const mix = (a, b, k) => a + (b - a) * k
export const ramp = (a, b, t) => clamp((t - a) / (b - a))
export const smooth = (a, b, t) => { const u = ramp(a, b, t); return u * u * (3 - 2 * u) }
export const outCubic = (u) => 1 - (1 - u) ** 3
export const outQuint = (u) => 1 - (1 - u) ** 5
export const inCubic = (u) => u ** 3
export const inOut = (u) => (u < 0.5 ? 8 * u ** 4 : 1 - (-2 * u + 2) ** 4 / 2)
/** One pulse that starts and ends at zero, peaking at `p`. */
export const bump = (a, p, b, t) => smooth(a, p, t) * (1 - smooth(p, b, t))
/** Reaches 1 with a single overshoot and a dying settle. Ends exactly at 1: no endless spring. */
export const settle = (u, turns = 1.5, damp = 3.2) => (u <= 0 ? 0 : u >= 1 ? 1 : 1 - (1 - u) ** damp * Math.cos(turns * Math.PI * u))

export function trs([x, y, z], [rx, ry, rz], [sx, sy, sz] = [1, 1, 1]) {
  const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz)
  // Rz * Rx * Ry: yaw belongs to the object, roll to the picture plane.
  return [
    (e * c - f * b * d) * sx, (f * c + e * b * d) * sx, -a * d * sx, 0,
    -f * a * sy, e * a * sy, b * sy, 0,
    (e * d + f * b * c) * sz, (f * d - e * b * c) * sz, a * c * sz, 0,
    x, y, z, 1,
  ]
}
export function mul(a, b) {
  const o = new Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return o
}
export const point = (m, x, y, z) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
]
/** Rotation about a pivot given in the parent's space. */
export const about = (p, pos, rot, scale) => mul(trs([p[0] + pos[0], p[1] + pos[1], p[2] + pos[2]], rot, scale), trs([-p[0], -p[1], -p[2]], [0, 0, 0]))
