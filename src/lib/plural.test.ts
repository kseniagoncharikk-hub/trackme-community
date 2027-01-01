import { describe, expect, it } from 'vitest'
import { pluralRu } from './plural'

const forms = ['задача', 'задачи', 'задач'] as const

describe('pluralRu', () => {
  it.each([
    [0, 'задач'],
    [1, 'задача'],
    [2, 'задачи'],
    [5, 'задач'],
    [11, 'задач'],
    [12, 'задач'],
    [21, 'задача'],
    [22, 'задачи'],
    [111, 'задач'],
    [104, 'задачи'],
  ])('%i → %s', (n, word) => {
    expect(pluralRu(n, forms)).toBe(word)
  })
})
