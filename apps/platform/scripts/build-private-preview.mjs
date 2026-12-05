import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const target = process.argv.includes('--dev') ? 'public' : 'out'
const output = fileURLToPath(new URL(`../${target}/private-invoice-preview/`, import.meta.url))
rmSync(output, { recursive: true, force: true })
if (process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS === '1') {
  const cwd = fileURLToPath(new URL('../../api/', import.meta.url))
  const goroot = execFileSync('go', ['env', 'GOROOT'], { cwd, encoding: 'utf8' }).trim()
  mkdirSync(output, { recursive: true })
  for (const [name, command] of [
    ['calculator', 'private-invoice-preview'],
    ['pdf', 'private-invoice-pdf'],
  ]) {
    execFileSync(
      'go',
      ['build', '-trimpath', '-o', join(output, name + '.wasm'), './cmd/' + command],
      {
        cwd,
        env: { ...process.env, GOOS: 'js', GOARCH: 'wasm', CGO_ENABLED: '0' },
        stdio: 'inherit',
      },
    )
  }
  copyFileSync(join(goroot, 'lib/wasm/wasm_exec.js'), join(output, 'wasm_exec.js'))
  copyFileSync(new URL('./private-preview-worker.js', import.meta.url), join(output, 'worker.js'))
}
