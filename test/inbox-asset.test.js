import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInboxAsset } from '../src/inbox-asset.js'

test('only the actual inbox script digest gets immutable caching; older clients and failed reads can revalidate', async t => {
  const work = await mkdtemp(join(tmpdir(), 'desk-inbox-validator-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const file = join(work, 'inbox.js'), serve = createInboxAsset(file)
  const get = (version, init) => serve(new Request('http://localhost/api/media-desk/inbox.js?v=' + version, init))
  const hash = text => createHash('sha256').update(text).digest('hex')
  assert.equal((await get('')).status, 404)
  await writeFile(file, 'first')
  const version = hash('first'), tag = '"' + version + '"'
  const fresh = await get(version)
  assert.equal(fresh.headers.get('etag'), tag)
  assert.match(fresh.headers.get('cache-control'), /immutable/)
  assert.equal(await fresh.text(), 'first')
  const cached = await get(version, { headers:{ 'If-None-Match':'W/' + tag } })
  assert.equal(cached.status, 304)
  assert.equal(cached.body, null)
  const head = await get(version, { method:'HEAD' })
  assert.equal(head.headers.get('content-length'), '5')
  assert.equal(head.body, null)
  await writeFile(join(work, 'next.js'), 'later')
  await rename(join(work, 'next.js'), file)
  const old = await get(version, { headers:{ 'If-None-Match':tag } })
  assert.equal(old.status, 200)
  assert.equal(old.headers.get('cache-control'), 'private, no-cache')
  assert.equal(await old.text(), 'later')
  assert.match((await get(hash('later'))).headers.get('cache-control'), /immutable/)
})
