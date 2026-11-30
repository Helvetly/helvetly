import { describe, expect, it } from 'vitest'

import { splitLinks } from './linked-text'

describe('splitLinks', () => {
  it.each([
    ['no address', 'Bring notes', [{ text: 'Bring notes' }]],
    [
      'a meeting link on its own line',
      'Join here:\n\nhttps://zoom.us/j/3372456163',
      [
        { text: 'Join here:\n\n' },
        { text: 'https://zoom.us/j/3372456163', url: 'https://zoom.us/j/3372456163' },
      ],
    ],
    [
      'a sentence ends after the address',
      'See https://meet.google.com/abc-defg-hij. Thanks',
      [
        { text: 'See ' },
        {
          text: 'https://meet.google.com/abc-defg-hij',
          url: 'https://meet.google.com/abc-defg-hij',
        },
        { text: '. Thanks' },
      ],
    ],
    [
      'in brackets, with a query',
      '(http://example.com/a?b=1&c=2)',
      [
        { text: '(' },
        { text: 'http://example.com/a?b=1&c=2', url: 'http://example.com/a?b=1&c=2' },
        { text: ')' },
      ],
    ],
    [
      'never another scheme',
      'javascript:alert(1) mailto:a@b.ch',
      [{ text: 'javascript:alert(1) mailto:a@b.ch' }],
    ],
  ])('%s', (_, text, parts) =>
    expect(
      splitLinks(text).map((p) => (p.url ? { text: p.text, url: p.url } : { text: p.text })),
    ).toEqual(parts),
  )
})
