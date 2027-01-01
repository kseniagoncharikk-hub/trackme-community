/**
 * Tells a shake from a hand that only holds the phone. Feed it acceleration with gravity (m/s²) and the time (ms).
 * Gravity is the slow average; a hit is a swing away from it, and three swings within a second are a shake.
 */
export function shaker({ swing = 6, count = 3, within = 1000, gap = 90 } = {}) {
  let rest = null, at = 0, hits = [], way = null
  return (g, t) => {
    const v = [g.x, g.y, g.z]
    if (!rest || t - at > 500) { rest = v; hits = []; way = null }
    const k = 1 - Math.exp(-(t - at) / 400); at = t
    const d = v.map((x, i) => x - rest[i])
    rest = rest.map((x, i) => x + d[i] * k)
    const size = Math.hypot(...d), last = hits.at(-1) ?? -1e9
    // The next hit has to come from the other side, so that one long push or a turn of the phone counts once.
    const turned = !way || d[0] * way[0] + d[1] * way[1] + d[2] * way[2] < 0
    const hit = size > swing && turned && t - last > gap
    if (hit) { hits = [...hits.filter((h) => t - h < within), t]; way = d } else if (t - last > within) way = null
    const done = hits.length >= count
    if (done) { hits = []; way = null }
    return { sway: d[0], hit, done }
  }
}
