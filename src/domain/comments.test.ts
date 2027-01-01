import { describe, expect, it } from 'vitest'
import { findMentions, insertMention, mentionedIds, mentionMatches, mentionQuery, mentionSegments, namesIn } from './comments'
import { assignmentRecipient, commentRecipients } from './notifications'

const people = [
  { id: 'k', name: 'Анна' },
  { id: 'ki', name: 'Анна Иванова' },
  { id: 'me', name: 'Алиса' },
]

describe('mentions', () => {
  it('finds names after «@», the longest one first', () => {
    expect(mentionedIds('@Анна Иванова глянь, и @анна тоже', people)).toEqual(['ki', 'k'])
    expect(findMentions('почта anna@Анна', people)).toEqual([])
    expect(mentionedIds('@Анночка', people)).toEqual([])
  })

  it('checks a name the way the server does', () => {
    expect(namesIn('спроси @анна!', 'Анна')).toBe(true)
    expect(namesIn('спроси @Анночка', 'Анна')).toBe(false)
    expect(namesIn('@Анночка и @Анна', 'Анна')).toBe(true)
  })

  it('cuts the text for showing', () => {
    expect(mentionSegments('привет @Алиса!', people)).toEqual([{ text: 'привет ' }, { text: '@Алиса', userId: 'me' }, { text: '!' }])
  })

  it('knows when a name is being typed', () => {
    expect(mentionQuery('спроси @Ка', 10)).toEqual({ start: 7, query: 'Ка' })
    expect(mentionQuery('anna@mail', 9)).toBeNull()
    expect(mentionQuery('@Ка\nдальше', 11)).toBeNull()
    expect(mentionMatches('ив', people).map((p) => p.id)).toEqual(['ki'])
  })

  it('puts the full name in place of what was typed', () => {
    expect(insertMention('спроси @Ка про бриф', 7, 10, 'Анна')).toEqual({ text: 'спроси @Анна про бриф', caret: 13 })
  })
})

describe('who hears about it', () => {
  const members = new Set(['me', 'k', 'ki'])

  it('an assignment reaches the new assignee, not the one who made it', () => {
    expect(assignmentRecipient(undefined, 'k', 'me', members)).toBe('k')
    expect(assignmentRecipient('k', 'k', 'me', members)).toBeNull()
    expect(assignmentRecipient(undefined, 'me', 'me', members)).toBeNull()
    expect(assignmentRecipient(undefined, 'gone', 'me', members)).toBeNull()
  })

  it('a comment reaches those it names, then the assignee and the creator, each once', () => {
    expect(commentRecipients(['k'], { createdBy: 'me', assignedTo: 'k' }, 'ki', members)).toEqual([
      { userId: 'k', kind: 'mention' },
      { userId: 'me', kind: 'comment' },
    ])
    expect(commentRecipients([], { createdBy: 'me' }, 'me', members)).toEqual([])
  })
})
