// Holds every page of the static export (all languages) to the rules a site audit (Ahrefs, Google's rich results
// test) checks: a title of at most 60 characters, a meta description of 110 to 160, no rel="nofollow" on a link to
// our own hosts, internal links that point at the final URL (no redirect) and JSON-LD with Google's required fields.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const out = fileURLToPath(new URL('../out/', import.meta.url))
const site = 'https://www.helvetly.com'
const platform = new URL(process.env.NEXT_PUBLIC_PLATFORM_URL ?? 'http://localhost:8000').origin

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  )

/** The page's URL: Cloudflare serves /x from x.html and /x/ from x/index.html. */
const urlOf = (file: string) =>
  `${site}/${relative(out, file)
    .replace(/index\.html$/, '')
    .replace(/\.html$/, '')}`

const decode = (text: string) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')

const pages = walk(out)
  .filter((f) => f.endsWith('.html') && !/(^|\/)(404|_not-found)\.html$/.test(relative(out, f)))
  .map((file) => ({ url: urlOf(file), html: readFileSync(file, 'utf8') }))

const redirects = new Set(
  readFileSync(join(out, '_redirects'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.split(' ')[0]),
)

/** Why a link to our site would be answered with a redirect, or undefined when it reaches the page itself. */
function redirectOf(href: string, from: string): string | undefined {
  const target = new URL(href, from)
  if (target.hostname === 'helvetly.com' || target.hostname === 'www.helvetly.com') {
    if (target.origin !== site) return `not ${site}`
  } else return undefined
  const path = decodeURIComponent(target.pathname)
  if (redirects.has(path)) return 'listed in _redirects'
  if (path === '/') return undefined
  if (path.endsWith('/') && !existsSync(join(out, path, 'index.html')))
    return 'needs no trailing slash'
  if (!path.endsWith('/') && existsSync(join(out, path, 'index.html')))
    return 'needs a trailing slash'
  return undefined
}

const isOurs = (href: string, from: string) => {
  const { origin, hostname } = new URL(href, from)
  return origin === platform || hostname === 'helvetly.com' || hostname.endsWith('.helvetly.com')
}

// Repeat until stable so a removal cannot join a new `<script` (CodeQL: incomplete sanitization).
function markupOf(html: string) {
  let previous
  do {
    previous = html
    html = html.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, '')
  } while (html !== previous)
  return html
}

function failures(check: (page: { url: string; html: string }) => string[]) {
  const found = pages.flatMap(check)
  return found.length === 0 ? '' : `${found.length} problem(s):\n  ${found.join('\n  ')}`
}

test('every page has a title of at most 60 characters', () => {
  const problems = failures(({ url, html }) => {
    const title = decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '')
    return title.length > 60 || title.length === 0 ? [`${url}: ${title.length} "${title}"`] : []
  })
  assert.equal(problems, '')
})

test('every page has a meta description of 110 to 160 characters', () => {
  const problems = failures(({ url, html }) => {
    const description = decode(/<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '')
    return description.length < 110 || description.length > 160
      ? [`${url}: ${description.length} "${description}"`]
      : []
  })
  assert.equal(problems, '')
})

test('no link to our own hosts carries rel="nofollow"', () => {
  const problems = failures(({ url, html }) =>
    [...markupOf(html).matchAll(/<a\b[^>]*\shref="([^"]+)"[^>]*>/g)]
      .filter(
        ([anchor, href]) => /\srel="[^"]*\bnofollow\b/.test(anchor) && isOurs(decode(href!), url),
      )
      .map(([, href]) => `${url} → ${href}`),
  )
  assert.equal(problems, '')
})

test('internal links, canonicals and alternates point at final URLs', () => {
  const problems = failures(({ url, html }) => {
    const head = html.split('</head>', 1)[0] ?? ''
    const hrefs = [
      ...[...markupOf(html).matchAll(/<a\b[^>]*\shref="([^"#][^"]*)"/g)].map((m) => m[1]!),
      ...[...head.matchAll(/<link rel="(?:canonical|alternate)"[^>]*\shref="([^"]+)"/g)].map(
        (m) => m[1]!,
      ),
      ...[...head.matchAll(/<meta property="og:url" content="([^"]+)"/g)].map((m) => m[1]!),
    ]
    return hrefs.flatMap((raw) => {
      const href = decode(raw)
      if (/^(?:mailto|tel|data):/.test(href)) return []
      const reason = redirectOf(href, url)
      return reason ? [`${url} → ${href} (${reason})`] : []
    })
  })
  assert.equal(problems, '')
})

type Node = Record<string, unknown>
const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value]
const typesOf = (node: Node) => list(node['@type']).map(String)
const text = (value: unknown) => typeof value === 'string' && value.trim() !== ''

/** Google's required properties per rich result type (developers.google.com/search/docs/appearance/structured-data). */
const required: Record<string, (node: Node) => string[]> = {
  Organization: (node) => (text(node.name) || text(node.url) ? [] : ['name or url']),
  FAQPage: (node) => {
    const questions = list(node.mainEntity)
    if (questions.length === 0) return ['mainEntity']
    return questions.flatMap((q, i) =>
      isNode(q) &&
      typesOf(q).includes('Question') &&
      text(q.name) &&
      isNode(q.acceptedAnswer) &&
      text(q.acceptedAnswer.text)
        ? []
        : [`mainEntity[${i}] needs a Question with name and acceptedAnswer.text`],
    )
  },
  BreadcrumbList: (node) => {
    const items = list(node.itemListElement)
    if (items.length === 0) return ['itemListElement']
    return items.flatMap((item, i) =>
      isNode(item) &&
      typeof item.position === 'number' &&
      text(item.name) &&
      (i === items.length - 1 || text(item.item))
        ? []
        : [`itemListElement[${i}] needs position, name and item`],
    )
  },
  Article: (node) => (text(node.headline) ? [] : ['headline']),
  BlogPosting: (node) => (text(node.headline) ? [] : ['headline']),
  SoftwareApplication: (node) => [
    ...(list(node.offers).some((o) => isNode(o) && o.price !== undefined) ? [] : ['offers.price']),
    ...(node.aggregateRating || node.review ? [] : ['aggregateRating or review']),
  ],
}
// We have no public ratings, and inventing them breaks Google's policy: these types must not appear without them.
required.WebApplication = required.SoftwareApplication!
required.MobileApplication = required.SoftwareApplication!
required.Product = (node) =>
  node.aggregateRating || node.review ? [] : ['aggregateRating or review']

function nodesOf(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodesOf)
  if (!isNode(value)) return []
  return [value, ...Object.values(value).flatMap(nodesOf)]
}

test('structured data parses and has Google rich results required properties', () => {
  const problems = failures(({ url, html }) =>
    [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(
      ([, json]) => {
        let data: unknown
        try {
          data = JSON.parse(json!)
        } catch (error) {
          return [`${url}: invalid JSON-LD (${String(error)})`]
        }
        return nodesOf(data).flatMap((node) =>
          typesOf(node).flatMap((type) =>
            (required[type]?.(node) ?? []).map((missing) => `${url}: ${type} lacks ${missing}`),
          ),
        )
      },
    ),
  )
  assert.equal(problems, '')
})
