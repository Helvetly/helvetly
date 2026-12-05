import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('verify both exports against an independently supplied inventory', async t => {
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
  const manifest = run()
  assert.equal(manifest.status, 0)
  await writeFile(join(cwd, 'trusted.json'), manifest.stdout)
  const verify = () => run('--verify', 'trusted.json').status
  assert.equal(verify(), 0)
  await writeFile(join(cwd, 'apps/platform/out/index.html'), 'changed')
  assert.equal(verify(), 1)
  await writeFile(join(cwd, 'apps/platform/out/index.html'), 'platform')
  await writeFile(join(cwd, 'apps/portal/out/extra.js'), 'extra')
  assert.equal(verify(), 1)
})
