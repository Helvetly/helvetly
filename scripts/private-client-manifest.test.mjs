import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const pem = (key) => key.export({ type: 'spki', format: 'pem' })

test('verify both exports against an independently supplied inventory', async (t) => {
  const temp = join(tmpdir(), 'helvetly')
  await mkdir(temp, { recursive: true })
  const cwd = await mkdtemp(join(temp, 'manifest-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const script = fileURLToPath(new URL('./private-client-manifest.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' })
  for (const app of ['platform', 'portal']) {
    const dir = join(cwd, 'apps', app, 'out')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'index.html'), app)
  }
  const bootstrap = 'self.__next_f = [];'
  const platformHTML = `<script>${bootstrap}</script><script src="/app.js"></script>`
  await writeFile(join(cwd, 'apps/platform/out/index.html'), platformHTML)
  const manifest = run()
  assert.equal(manifest.status, 0)
  await writeFile(join(cwd, 'trusted.json'), manifest.stdout)
  const publisher = generateKeyPairSync('ml-dsa-65')
  await writeFile(join(cwd, 'publisher.pem'), pem(publisher.publicKey))
  await writeFile(
    join(cwd, 'signature'),
    sign(null, Buffer.from(manifest.stdout), publisher.privateKey),
  )
  const signed = () => run('--verify-signed', 'trusted.json', 'signature', 'publisher.pem').status
  const staging = join(cwd, 'staging')
  await mkdir(staging)
  const stageScript = fileURLToPath(new URL('./stage-private-client.mjs', import.meta.url))
  const stage = () =>
    spawnSync(
      process.execPath,
      [stageScript, 'trusted.json', 'signature', 'publisher.pem', staging],
      { cwd, encoding: 'utf8' },
    )
  const release = stage()
  assert.equal(release.status, 0, release.stderr)
  const installed = release.stdout.trim()
  const mapPath = join(installed, 'script-hashes.conf')
  const expectedHash = createHash('sha256').update(bootstrap).digest('base64')
  const scriptHashes = await readFile(mapPath, 'utf8')
  assert.equal(scriptHashes, `"platform:/index.html" "'sha256-${expectedHash}'";\n`)
  const checkRelease = () =>
    spawnSync(
      process.execPath,
      [stageScript, '--verify-staged', 'trusted.json', 'signature', 'publisher.pem', installed],
      { cwd, encoding: 'utf8' },
    ).status
  assert.equal(checkRelease(), 0)
  await writeFile(mapPath, '')
  assert.equal(checkRelease(), 1)
  await writeFile(mapPath, scriptHashes)
  const verifyInstalled = () =>
    spawnSync(
      process.execPath,
      [
        script,
        '--verify-signed',
        ...['trusted.json', 'signature', 'publisher.pem'].map((name) => join(cwd, name)),
      ],
      { cwd: installed },
    ).status
  assert.equal(verifyInstalled(), 0)
  const portal = join(installed, 'apps/portal')
  const external = join(cwd, 'external-portal')
  await rename(portal, external)
  await symlink(external, portal, 'dir')
  assert.equal(verifyInstalled(), 1)
  await unlink(portal)
  await rename(external, portal)
  const portalIndex = join(installed, 'apps/portal/out/index.html')
  const shared = join(cwd, 'shared-portal.html')
  await rename(portalIndex, shared)
  await link(shared, portalIndex)
  assert.equal(verifyInstalled(), 1)
  await unlink(portalIndex)
  await rename(shared, portalIndex)
  await writeFile(portalIndex, 'modified after staging')
  assert.equal(verifyInstalled(), 1)
  await writeFile(portalIndex, 'portal')
  assert.equal(verifyInstalled(), 0)
  assert.equal(signed(), 0)
  await writeFile(join(cwd, 'publisher.pem'), pem(generateKeyPairSync('ml-dsa-65').publicKey))
  assert.equal(signed(), 1)
  await writeFile(join(cwd, 'publisher.pem'), pem(publisher.publicKey))
  const verify = () => run('--verify', 'trusted.json').status
  assert.equal(verify(), 0)
  await writeFile(join(cwd, 'apps/platform/out/index.html'), 'changed')
  assert.equal(signed(), 1)
  assert.equal(stage().status, 1)
  assert.equal((await readdir(staging)).length, 1)
  assert.equal(
    await readFile(join(release.stdout.trim(), 'apps/platform/out/index.html'), 'utf8'),
    platformHTML,
  )
  assert.equal(verify(), 1)
  await writeFile(join(cwd, 'apps/platform/out/index.html'), platformHTML)
  await writeFile(join(cwd, 'apps/portal/out/extra.js'), 'extra')
  assert.equal(verify(), 1)
})
