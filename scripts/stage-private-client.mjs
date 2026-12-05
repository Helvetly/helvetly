// Run on the independent publisher's machine with a publisher-controlled staging directory.
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [manifest, signature, key, parent] = process.argv.slice(2)
if (process.argv.length !== 6)
  throw new Error('Expected MANIFEST SIGNATURE TRUSTED_PUBLIC_KEY STAGING_DIRECTORY')
const stage = await mkdtemp(join(resolve(parent), 'private-client-'))
try {
  for (const app of ['platform', 'portal']) {
    const target = join(stage, 'apps', app)
    await mkdir(target, { recursive: true })
    await cp(join('apps', app, 'out'), join(target, 'out'), {
      recursive: true,
      verbatimSymlinks: true,
    })
  }
  const verifier = fileURLToPath(new URL('./private-client-manifest.mjs', import.meta.url))
  execFileSync(
    process.execPath,
    [verifier, '--verify-signed', resolve(manifest), resolve(signature), resolve(key)],
    {
      cwd: stage,
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  )
  console.log(stage)
} catch (error) {
  await rm(stage, { recursive: true, force: true })
  throw error
}
