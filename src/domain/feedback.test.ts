import { describe, expect, it } from 'vitest'
import { describeDevice, feedbackCsv, type Feedback } from './feedback'

describe('describeDevice', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 5, 'phone', 'Safari 18, iOS'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 5, 'tablet', 'Safari 18, iPadOS'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 0, 'desktop', 'Safari 18, macOS'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', 5, 'phone', 'Chrome 143, Android'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 5, 'tablet', 'Chrome 143, Android'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 YaBrowser/25.12.0.0 Safari/537.36', 0, 'desktop', 'Яндекс Браузер 25, Windows'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', 5, 'phone', 'другой браузер, iOS'],
    ['', 0, 'desktop', 'другой браузер'],
  ])('%s', (ua, touch, device, browser) => {
    expect(describeDevice(ua, touch)).toEqual({ device, browser })
  })
})

describe('feedbackCsv', () => {
  const item: Feedback = {
    id: 'f1', number: 7, category: 'idea', text: 'Тёмная "тема"; пожалуйста\nи виджет', appVersion: '0.1.0', device: 'phone', browser: 'Safari 18, iOS',
    createdAt: new Date('2027-01-02T10:00:00Z'), authorId: 'u1', authorName: 'Анна', authorEmail: 'anna@example.com', hasScreenshot: true, duplicates: 2,
    status: 'planned', priority: 3, note: '', duplicateOf: null,
  }

  it('quotes text and leaves names and addresses out', () => {
    const csv = feedbackCsv([item])
    expect(csv.split('\r\n')[1]).toBe('7;2027-01-02T10:00:00.000Z;Идея;"Тёмная ""тема""; пожалуйста\nи виджет";Запланировано;Высокий;;;2;0.1.0;телефон;Safari 18, iOS;да;u1;f1')
    expect(csv).not.toMatch(/Анна|anna@/)
  })

  it.each(['=HYPERLINK("http://x")', '+1', '-1', '@SUM(A1)', ' \t=1'])('keeps %s from running as a formula', (text) => {
    expect(feedbackCsv([{ ...item, text }])).toMatch(/;"?'/)
  })
})
