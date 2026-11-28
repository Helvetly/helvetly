import { Fragment } from 'react'

/**
 * A translated sentence whose `<b>…</b>` parts are bold. Messages are formatted with tags ignored, so the tag
 * survives as text; only `<b>` is recognised and everything else stays plain text (React escapes it).
 */
export function Bold({ text }: { text: string }) {
  return text
    .split(/<b>(.*?)<\/b>/)
    .map((part, index) =>
      index % 2 ? (
        <strong key={index} className="font-semibold">
          {part}
        </strong>
      ) : (
        <Fragment key={index}>{part}</Fragment>
      ),
    )
}
