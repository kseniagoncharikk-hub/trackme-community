import { describe, expect, it } from 'vitest'
import { feedHost, normalizeFeedUrl } from './calendarFeeds'

describe('normalizeFeedUrl', () => {
  it('takes Google, iCloud and Outlook links, webcal as https', () => {
    expect(normalizeFeedUrl(' https://calendar.google.com/calendar/ical/x%40gmail.com/private-abc/basic.ics ')).toBe(
      'https://calendar.google.com/calendar/ical/x%40gmail.com/private-abc/basic.ics',
    )
    expect(normalizeFeedUrl('webcal://p52-caldav.icloud.com/published/2/abc')).toBe('https://p52-caldav.icloud.com/published/2/abc')
    expect(normalizeFeedUrl('https://outlook.office365.com/owa/calendar/a/b/calendar.ics')).not.toBeNull()
  })

  it('refuses other hosts, look-alikes, plain http and odd ports', () => {
    for (const url of [
      'https://example.com/cal.ics',
      'https://calendar.google.com.evil.com/x',
      'https://evilicloud.com/x',
      'http://calendar.google.com/x',
      'https://calendar.google.com:8443/x',
      'https://user:pw@calendar.google.com/x',
      'file:///etc/passwd',
      'not a link',
    ]) {
      expect(normalizeFeedUrl(url), url).toBeNull()
    }
  })

  it('feedHost shows only the host', () => {
    expect(feedHost('https://calendar.google.com/calendar/ical/secret/basic.ics')).toBe('calendar.google.com')
  })
})
