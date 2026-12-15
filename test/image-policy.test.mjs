import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allowsImageSharing } from '../src/host/image-policy.js'

test('image sharing survives removing the extraction provider and fails closed for malformed settings', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'earth-image-policy-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const old = join(dir, 'vision.json')
  const file = join(dir, 'image-policy.json')
  assert.equal(await allowsImageSharing(file), true)
  await writeFile(old, '{')
  assert.equal(await allowsImageSharing(file), false)
  await writeFile(old, JSON.stringify({ allowImageSharing: false }))
  assert.equal(await allowsImageSharing(file), false)
  await writeFile(file, JSON.stringify({ allowImageSharing: true }))
  assert.equal(await allowsImageSharing(file), true)
  await writeFile(file, '{}')
  assert.equal(await allowsImageSharing(file), false)
})
