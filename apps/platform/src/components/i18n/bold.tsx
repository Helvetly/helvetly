import { Fragment } from 'react'

/**
 * A translated sentence whose `<b>…</b>` parts are bold. Messages are formatted with tags ignored, so the tag
 * survives as text; only `<b>` is recognised and everything else stays plain text (React escapes it).
 */
export function Bold({ text }: { text: string }) {
  // Each part is keyed by where it starts in the sentence: stable, and unique.
  let at = 0
  return text.split(/<b>(.*?)<\/b>/).map((part, position) => {
    const key = at
    at += part.length + (position % 2 ? 4 : 3)
    return position % 2 ? (
      <strong key={key} className="font-semibold">
        {part}
      </strong>
    ) : (
      <Fragment key={key}>{part}</Fragment>
    )
  })
}
