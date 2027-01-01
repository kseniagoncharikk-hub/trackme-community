import { describe, expect, it } from 'vitest'
import { eventsBetween, parseFeed } from './ics'

const feed = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//test//EN',
    'BEGIN:VTIMEZONE',
    'TZID:Europe/Moscow',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0300',
    'TZOFFSETTO:+0300',
    'TZNAME:MSK',
    'DTSTART:19700101T000000',
    'END:STANDARD',
    'END:VTIMEZONE',
    ...events,
    'END:VCALENDAR',
  ].join('\r\n')

const vevent = (...lines: string[]) => ['BEGIN:VEVENT', 'DTSTAMP:20261001T000000Z', ...lines, 'END:VEVENT'].join('\r\n')

const between = (text: string, from: string, to: string) => {
  const parsed = parseFeed(text)
  if (!parsed) throw new Error('not parsed')
  return eventsBetween(parsed, 'cal', from, to)
}

describe('parseFeed', () => {
  it('rejects what is not a calendar', () => {
    expect(parseFeed('<html>login</html>')).toBeNull()
    expect(parseFeed('BEGIN:VCARD\r\nVERSION:4.0\r\nEND:VCARD')).toBeNull()
  })
})

describe('eventsBetween', () => {
  it('converts a time in its zone to an exact moment', () => {
    const [event] = between(feed(vevent('UID:a', 'SUMMARY:Созвон', 'DTSTART;TZID=Europe/Moscow:20261007T100000', 'DTEND;TZID=Europe/Moscow:20261007T113000', 'LOCATION:Zoom')), '2026-10-01', '2026-10-31')
    expect(event).toMatchObject({ title: 'Созвон', location: 'Zoom', allDay: false })
    expect(event?.start.toISOString()).toBe('2026-10-07T07:00:00.000Z')
    expect(event?.end.toISOString()).toBe('2026-10-07T08:30:00.000Z')
  })

  it('an all-day meeting ends on its last day, not the day after', () => {
    const [event] = between(feed(vevent('UID:b', 'SUMMARY:Отпуск', 'DTSTART;VALUE=DATE:20261012', 'DTEND;VALUE=DATE:20261015')), '2026-10-01', '2026-10-31')
    expect(event).toMatchObject({ allDay: true, firstDay: '2026-10-12', lastDay: '2026-10-14' })
  })

  it('expands a weekly series in the range, skipping excluded and cancelled dates, with a moved one', () => {
    const text = feed(
      vevent(
        'UID:w',
        'SUMMARY:Планёрка',
        'DTSTART;TZID=Europe/Moscow:20260901T100000',
        'DTEND;TZID=Europe/Moscow:20260901T103000',
        'RRULE:FREQ=WEEKLY;BYDAY=TU',
        'EXDATE;TZID=Europe/Moscow:20261006T100000',
      ),
      vevent('UID:w', 'SUMMARY:Планёрка', 'RECURRENCE-ID;TZID=Europe/Moscow:20261013T100000', 'DTSTART;TZID=Europe/Moscow:20261014T150000', 'DTEND;TZID=Europe/Moscow:20261014T153000'),
      vevent('UID:w', 'SUMMARY:Планёрка', 'STATUS:CANCELLED', 'RECURRENCE-ID;TZID=Europe/Moscow:20261020T100000', 'DTSTART;TZID=Europe/Moscow:20261020T100000', 'DTEND;TZID=Europe/Moscow:20261020T103000'),
    )
    const starts = between(text, '2026-10-01', '2026-10-31').map((e) => e.start.toISOString())
    expect(starts).toEqual(['2026-10-14T12:00:00.000Z', '2026-10-27T07:00:00.000Z'])
  })

  it('leaves out meetings outside the range and keeps one that crosses into it', () => {
    const text = feed(
      vevent('UID:old', 'SUMMARY:Раньше', 'DTSTART:20260901T100000Z', 'DTEND:20260901T110000Z'),
      vevent('UID:span', 'SUMMARY:Конференция', 'DTSTART;VALUE=DATE:20260929', 'DTEND;VALUE=DATE:20261003'),
    )
    expect(between(text, '2026-10-01', '2026-10-31').map((e) => e.title)).toEqual(['Конференция'])
  })

  it('one feed can not change the time zone of another', () => {
    // A feed naming a zone it doesn't define (Outlook does this) reads it from the shared registry.
    const bare = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', vevent('UID:a', 'DTSTART;TZID=Europe/Moscow:20261007T100000'), 'END:VCALENDAR'].join('\r\n')
    const start = () => between(bare, '2026-10-01', '2026-10-31')[0]?.start.toISOString()
    const before = start()
    parseFeed(
      [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN',
        'BEGIN:VTIMEZONE', 'TZID:Europe/Moscow', 'BEGIN:STANDARD', 'TZOFFSETFROM:+1200', 'TZOFFSETTO:+1200', 'DTSTART:19700101T000000', 'END:STANDARD', 'END:VTIMEZONE',
        'END:VCALENDAR',
      ].join('\r\n'),
    )
    expect(start()).toBe(before)
  })

  it('a meeting without a name still shows', () => {
    const [event] = between(feed(vevent('UID:n', 'DTSTART:20261007T100000Z', 'DTEND:20261007T110000Z')), '2026-10-01', '2026-10-31')
    expect(event?.title).toBe('Без названия')
  })
})
