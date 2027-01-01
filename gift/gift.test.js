import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CARDS, pick } from './js/deck.js'
import { OPEN_MS, anchors, body, card, lid, ui } from './js/timeline.js'

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) } }

describe('deck', () => {
  it('has the original PNG and a light version of every card', () => {
    for (const { id } of CARDS) for (const ext of ['png', 'webp']) expect(existsSync(new URL(`./cards/${id}.${ext}`, import.meta.url))).toBe(true)
  })
  it('shows the whole set before repeating, and never twice in a row', () => {
    const s = memory(), ids = Array.from({ length: 24 }, () => pick(s).id)
    for (let k = 0; k < 24; k += 8) expect(new Set(ids.slice(k, k + 8)).size).toBe(8)
    ids.forEach((id, k) => k && expect(id).not.toBe(ids[k - 1]))
  })
  it('survives blocked or broken storage', () => {
    const blocked = { getItem() { throw new Error() }, setItem() { throw new Error() } }
    expect(CARDS).toContain(pick(blocked))
    expect(CARDS).toContain(pick({ getItem: () => '{"x":1}', setItem() {} }))
  })
})

describe('timeline', () => {
  const a = { ...anchors(), leave: 2000, open: 5000 }, to = { pos: [0.1, 0.4, -7], size: 2 }
  it('moves without jumps', () => {
    for (const f of [lid, body]) for (let t = 2300; t < 6600; t += 4) {
      const p = f(t, a), q = f(t + 4, a)
      for (const k of [12, 13, 14]) expect(Math.abs(p[k] - q[k])).toBeLessThan(0.2)
    }
  })
  it('lands the card exactly on the HTML rectangle, facing the viewer', () => {
    const { m } = card(5000 + OPEN_MS, a, [0, 0, -12], to)
    const want = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0.1, 0.4, -7, 1]
    m.forEach((v, k) => expect(v).toBeCloseTo(want[k], 5))
  })
  it('shows one set of controls at a time', () => {
    for (let t = 0; t < 8000; t += 10) { const u = ui(t, a); expect([u.first, u.second, u.third].filter((v) => v > 0.5).length).toBeLessThan(2) }
  })
})
