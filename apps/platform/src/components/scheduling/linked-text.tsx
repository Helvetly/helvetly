import { Fragment } from 'react'

/** http(s) addresses in free text, up to whitespace or a closing bracket or quote. */
const URL_PATTERN = /https?:\/\/[^\s<>"'()[\]{}]+/g
/** Sentence punctuation that ends a sentence rather than the address. */
const TRAILING = /[.,;:!?]+$/

/** Splits text into plain parts and http(s) addresses, in order. */
export function splitLinks(text: string): { at: number; text: string; url?: string }[] {
  const parts: { at: number; text: string; url?: string }[] = []
  let last = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(TRAILING, '')
    const start = match.index
    if (start > last) parts.push({ at: last, text: text.slice(last, start) })
    parts.push({ at: start, text: url, url })
    last = start + url.length
  }
  if (last < text.length) parts.push({ at: last, text: text.slice(last) })
  return parts
}

/** Free text (a calendar event's description) with its web addresses as links that open in a new tab. */
export function LinkedText({ text }: { text: string }) {
  return splitLinks(text).map((part) =>
    part.url ? (
      <a
        key={part.at}
        href={part.url}
        target="_blank"
        rel="noreferrer"
        className="break-all text-foreground underline underline-offset-2"
      >
        {part.text}
      </a>
    ) : (
      <Fragment key={part.at}>{part.text}</Fragment>
    ),
  )
}
