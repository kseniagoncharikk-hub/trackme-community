// Films the prototype frame by frame, so the result does not depend on the speed of this machine.
// node record.mjs <url> <out folder> <part/parts> [slow]   then: ffmpeg -framerate 60 -i %05d.jpg …
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
const { chromium } = createRequire(process.env.NODE_PATH ? `${process.env.NODE_PATH}/x` : import.meta.url)('playwright')
const [url, out, part = '1/1', slow] = process.argv.slice(2), [n, of] = part.split('/').map(Number)
const LEAVE = 2600, OPEN = 4900, FPS = 60
const times = []
if (slow) for (let k = 0; k < 7.4 * FPS; k++) times.push(OPEN - 50 + k * 1000 / FPS / 3.6)
else for (let k = 0; k < 8.6 * FPS; k++) times.push(k * 1000 / FPS)
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
await page.addInitScript(() => { Math.random = () => 0.3 })
await page.goto(`${url}#capture`); await page.waitForFunction(() => window.film)
await page.evaluate(() => film.ready()); mkdirSync(out, { recursive: true })
let left = false, opened = false
const size = Math.ceil(times.length / of)
for (let k = size * (n - 1); k < Math.min(times.length, size * n); k++) {
  const t = times[k]
  if (t >= LEAVE && !left) { left = true; await page.evaluate((t) => { film.to(t); film.peek() }, LEAVE) }
  if (t >= OPEN && !opened) {
    opened = true
    await page.evaluate((t) => film.to(t - 1), OPEN); await page.waitForFunction(() => film.state === 'gift')
    await page.evaluate(async (t) => { film.to(t); await film.open() }, OPEN)
  }
  await page.evaluate((t) => film.to(t), t)
  await page.screenshot({ path: `${out}/${String(k).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 95 })
}
await browser.close()
