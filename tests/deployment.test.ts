import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('no other site can put the app in a frame, the OAuth consent page included', () => {
  const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as {
    headers: { source: string; headers: { key: string; value: string }[] }[]
  }
  const everywhere = Object.fromEntries((config.headers.find((h) => h.source === '/(.*)')?.headers ?? []).map((h) => [h.key, h.value]))
  expect(everywhere['Content-Security-Policy']).toContain("frame-ancestors 'none'")
  expect(everywhere).toMatchObject({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' })
})
