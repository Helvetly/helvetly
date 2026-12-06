// Run on the independent publisher's machine with a publisher-controlled staging directory.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parse } from 'parse5'

function* inlineScripts(node) {
  if (
    node.tagName === 'script' &&
    node.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
    !node.attrs.some(({ name }) => name === 'src')
  ) {
    const body = node.childNodes.map(({ value }) => value).join('')
    if (body) yield body
  }
  for (const child of node.childNodes ?? []) yield* inlineScripts(child)
}

async function scriptHashes(stage, manifest) {
  const policy = []
  const { sha256 } = JSON.parse(await readFile(manifest, 'utf8'))
  for (const app of ['platform', 'portal']) {
    for (const [path] of sha256[app]) {
      if (!path.endsWith('.html')) continue
      if (!/^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.html$/.test(path))
        throw new Error('Invalid client HTML path: ' + path)
      const page = await readFile(join(stage, 'apps', app, 'out', path), 'utf8')
      const hashes = new Set(
        Array.from(
          inlineScripts(parse(page)),
          (body) => "'sha256-" + createHash('sha256').update(body).digest('base64') + "'",
        ),
      )
      if (hashes.size) policy.push(`"${app}:/${path}" "${[...hashes].join(' ')}";\n`)
    }
  }
  return policy.join('')
}

const args = process.argv.slice(2)
const verifyStaged = args[0] === '--verify-staged'
if (verifyStaged) args.shift()
if (args.length !== 4)
  throw new Error('Expected [--verify-staged] MANIFEST SIGNATURE TRUSTED_PUBLIC_KEY DIRECTORY')
const [manifest, signature, key, directory] = args.map((path) => resolve(path))
const stage = verifyStaged ? directory : await mkdtemp(join(directory, 'private-client-'))
try {
  if (!verifyStaged) {
    for (const app of ['platform', 'portal']) {
      const target = join(stage, 'apps', app)
      await mkdir(target, { recursive: true })
      await cp(join('apps', app, 'out'), join(target, 'out'), {
        recursive: true,
        verbatimSymlinks: true,
      })
    }
  }
  const verifier = fileURLToPath(new URL('./private-client-manifest.mjs', import.meta.url))
  execFileSync(process.execPath, [verifier, '--verify-signed', manifest, signature, key], {
    cwd: stage,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const hashesPath = join(stage, 'script-hashes.conf')
  const hashes = await scriptHashes(stage, manifest)
  if (verifyStaged) {
    const stat = await lstat(hashesPath)
    if (!stat.isFile() || stat.nlink !== 1 || (await readFile(hashesPath, 'utf8')) !== hashes)
      throw new Error('Client script hashes differ from verified HTML')
  } else {
    await writeFile(hashesPath, hashes, { flag: 'wx' })
    console.log(stage)
  }
} catch (error) {
  if (!verifyStaged) await rm(stage, { recursive: true, force: true })
  throw error
}
