// Run from the repository root after building both experimental static exports.
// Compare against a manifest obtained through the independent publisher.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

async function inventory(root, relative = '') {
  const files = []
  for (const entry of await readdir(join(root, relative), { withFileTypes: true })) {
    const path = relative ? relative + '/' + entry.name : entry.name
    if (entry.isDirectory()) {
      files.push(...await inventory(root, path))
    } else if (entry.isFile()) {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(join(root, path))) hash.update(chunk)
      files.push([path, hash.digest('hex')])
    } else {
      throw new Error('Unexpected non-regular export entry: ' + path)
    }
  }
  return files
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[0] !== '--verify'))
    throw new Error('Usage: node scripts/private-client-manifest.mjs [--verify MANIFEST]')
  const exports = {}
  for (const app of ['platform', 'portal']) {
    const root = join('apps', app, 'out')
    if (!(await lstat(root)).isDirectory()) throw new Error('Invalid export: ' + root)
    const files = new Map(await inventory(root))
    if (!files.has('index.html')) throw new Error('Missing index.html in ' + root)
    exports[app] = [...files.keys()].sort().map(path => [path, files.get(path)])
  }
  const manifest = JSON.stringify({ version: 1, sha256: exports }) + '\n'
  if (!args.length) process.stdout.write(manifest)
  else if (await readFile(args[1], 'utf8') !== manifest) throw new Error('Client export differs from manifest')
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
