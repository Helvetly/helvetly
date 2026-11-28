import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { baselineImages } from './accept-visual.mjs'

test('only actual story screenshots can become baselines; duplicate or invalid images fail', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'accept-visual-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  function image(artifact, name, bytes = Buffer.from('89504e470d0a1a0a', 'hex')) {
    const path = join(dir, artifact, 'test-results', 'stories-page')
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, name), bytes)
  }
  image('a', 'page--default--phone-dark-diff.png')
  assert.throws(() => baselineImages(dir), /No screenshot/)
  const name = 'page--default--phone-dark-actual.png'
  image('a', name)
  assert.deepEqual([...baselineImages(dir).keys()], ['page--default--phone-dark.png'])
  image('b', name)
  assert.throws(() => baselineImages(dir), /duplicate/)
  image('a', name, Buffer.from('invalid'))
  assert.throws(() => baselineImages(dir), /Invalid/)
})
