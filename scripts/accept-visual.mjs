// Install reviewed screenshots from this PR's pinned Playwright run, then push as the contributor.
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim()
const png = Buffer.from('89504e470d0a1a0a', 'hex')

// Playwright puts the pinned rendering next to its expected/diff images. Never copy a report's paths into git.
export function baselineImages(dir) {
  const images = new Map()
  for (const file of readdirSync(dir, { recursive: true })) {
    if (
      !/^[^/]+\/test-results\/stories-[^/]+\/[a-z0-9-]+--(?:desktop-|phone-)?(?:light|dark)-actual\.png$/.test(
        file,
      )
    )
      continue
    const name = basename(file).replace(/-actual\.png$/, '.png')
    const source = join(dir, file)
    if (
      !lstatSync(source).isFile() ||
      !readFileSync(source).subarray(0, 8).equals(png) ||
      images.has(name)
    )
      throw new Error(`Invalid or duplicate screenshot: ${name}`)
    images.set(name, source)
  }
  if (!images.size) throw new Error('No screenshot differences in these artifacts.')
  return images
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = process.argv[2]
  if (!/^\d+$/.test(run ?? '')) throw new Error('Usage: pnpm visual:accept <CI run ID>')
  if (git('status', '--porcelain')) throw new Error('Start with a clean PR checkout.')
  const head = git('rev-parse', 'HEAD')
  const branch = git('branch', '--show-current')
  const pr = JSON.parse(
    gh(
      'pr',
      'view',
      '--json',
      'state,headRefOid,headRefName,potentialMergeCommit,headRepository,headRepositoryOwner,url',
    ),
  )
  if (
    pr.state !== 'OPEN' ||
    head !== pr.headRefOid ||
    branch !== pr.headRefName ||
    !pr.potentialMergeCommit?.oid
  )
    throw new Error('Check out the current head of an open, mergeable PR.')
  const repo = new URL(pr.url).pathname.split('/').slice(1, 3).join('/')
  const ci = JSON.parse(gh('api', `repos/${repo}/actions/runs/${run}`))
  const fork = `${pr.headRepositoryOwner.login}/${pr.headRepository.name}`
  if (
    ci.path !== '.github/workflows/ci.yml' ||
    ci.event !== 'pull_request' ||
    ci.status !== 'completed' ||
    ci.head_sha !== head ||
    ci.head_branch !== branch ||
    ci.head_repository?.full_name !== fork
  )
    throw new Error('Choose a completed CI run for this PR head.')
  const parent = join(tmpdir(), 'helvetly')
  mkdirSync(parent, { recursive: true })
  const dir = mkdtempSync(join(parent, 'visual-'))
  try {
    gh(
      'run',
      'download',
      run,
      '--repo',
      repo,
      '--pattern',
      `visual-diff-${pr.potentialMergeCommit.oid}-*`,
      '--dir',
      dir,
    )
    const images = baselineImages(dir)
    const target = 'e2e/visual/__screenshots__'
    if (realpathSync(target) !== resolve(target)) throw new Error('Invalid baseline directory.')
    for (const name of images.keys()) {
      const dest = lstatSync(join(target, name), { throwIfNoEntry: false })
      if (dest && !dest.isFile()) throw new Error(`Invalid destination: ${name}`)
    }
    for (const [name, source] of images) copyFileSync(source, join(target, name))
    git('add', '--', target)
    console.log(git('commit', '-m', 'test(ui): accept reviewed visual baselines', '--', target))
    git('push', `https://github.com/${fork}.git`, `HEAD:refs/heads/${branch}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
