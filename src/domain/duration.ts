const MAX_MINUTES = 24 * 60

/**
 * Accepts `30`, `30м`, `30 мин`, `1ч`, `1ч30`, `1ч 30м`, `1:30`.
 * Returns minutes, or undefined when the text isn't a duration.
 */
export function parseDuration(text: string): number | undefined {
  const s = text.trim().toLowerCase().replace(/\s+/g, '')
  let minutes: number | undefined

  const hm = /^(\d+)ч(?:(\d+)(?:м|мин)?)?$/.exec(s)
  const m = /^(\d+)(?:м|мин)?$/.exec(s)
  const clock = /^(\d+):([0-5]\d)$/.exec(s)

  if (hm) minutes = Number(hm[1]) * 60 + Number(hm[2] ?? 0)
  else if (m) minutes = Number(m[1])
  else if (clock) minutes = Number(clock[1]) * 60 + Number(clock[2])

  if (minutes === undefined || minutes <= 0 || minutes > MAX_MINUTES) return undefined
  return minutes
}

/** `30м`, `1ч`, `1ч30` */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}м`
  if (m === 0) return `${h}ч`
  return `${h}ч${String(m).padStart(2, '0')}`
}

/** Timer face: `4:07`, `24:13`, `1:02:03`. Seconds are rounded up, so a countdown never shows `0:00` early. */
export function formatTimer(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** Tracked time in whole minutes: `0м`, `45м`, `2ч15`. */
export function formatSpent(ms: number): string {
  return formatDuration(Math.floor(ms / 60_000))
}
