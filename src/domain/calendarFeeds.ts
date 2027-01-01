/**
 * Calendar feeds the app may subscribe to. The proxy fetches only these hosts,
 * so it can't be used to reach anything else; the app checks the same rule
 * to tell the user right away.
 */
export const ALLOWED_HOSTS = [/^calendar\.google\.com$/, /^([a-z0-9-]+\.)*icloud\.com$/, /^outlook\.(live|office365|office)\.com$/]

export const MAX_FEED_BYTES = 5 * 1024 * 1024

/** The feed URL to fetch, or null when it isn't a calendar link from an allowed service. */
export function normalizeFeedUrl(text: string): string | null {
  const trimmed = text.trim().replace(/^webcals?:\/\//i, 'https://')
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  return ALLOWED_HOSTS.some((re) => re.test(host)) ? url.toString() : null
}

/** Apple's app-specific passwords are 16 letters, usually shown in four groups; api/calendar.ts checks the same. */
export function isAppPassword(text: string): boolean {
  return /^[a-z]{4}-?[a-z]{4}-?[a-z]{4}-?[a-z]{4}$/i.test(text.trim())
}

/** The calendar's own name from the file (`X-WR-CALNAME`), so it reads the same as in Google or Outlook. */
export function feedName(ics: string): string | undefined {
  // Long lines are folded: a continuation starts with a space or a tab.
  const unfolded = ics.replace(/\r?\n[ \t]/g, '')
  const name = /^X-WR-CALNAME(?:;[^:\r\n]*)?:(.*)$/m.exec(unfolded)?.[1]?.trim()
  return name ? name.replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ').slice(0, 100) : undefined
}

/** Host for showing which service a subscription comes from, without the secret part of the link. */
export function feedHost(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}
