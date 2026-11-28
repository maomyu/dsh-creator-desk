import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { originalMedia } from '../src/original-media-route.js'

test('原件播放支持分段读取，只读取工作台的素材目录', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-original-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const media = join(directory, 'media')
  const original = join(media, 'source.mp4')
  const elsewhere = join(directory, 'outside.mp4')
  const link = join(media, 'outside.mp4')
  await mkdir(media)
  await writeFile(original, '0123456789')
  await writeFile(elsewhere, 'outside')
  await symlink(elsewhere, link)
  const get = (path, options) => originalMedia(new Request(`http://localhost/api/media-desk/original?path=${encodeURIComponent(path)}`, options), media)

  const ranged = await get(original, { headers: { Range: 'bytes=2-5' } })
  assert.equal(ranged.status, 206)
  assert.equal(ranged.headers.get('content-range'), 'bytes 2-5/10')
  assert.equal(ranged.headers.get('content-type'), 'video/mp4')
  assert.equal(await ranged.text(), '2345')
  assert.equal((await get(original, { method: 'HEAD' })).headers.get('content-length'), '10')
  assert.equal((await get(original, { headers: { Range: 'bytes=10-' } })).status, 416)
  const version = ranged.headers.get('etag')
  assert.ok(version)
  const same = await get(original, { headers: { 'If-None-Match': version } })
  assert.equal(same.status, 304)
  assert.equal(same.body, null)
  assert.equal((await get(link, { headers: { 'If-None-Match': version } })).status, 404)
  await writeFile(original, 'new recording')
  const changed = await get(original, { headers: { Range: 'bytes=2-5', 'If-Range': version, 'If-None-Match': version } })
  assert.equal(changed.status, 200)
  assert.notEqual(changed.headers.get('etag'), version)
  assert.equal(await changed.text(), 'new recording')
})

test('已打开的媒体响应在原子替换后仍播放标记所对应的完整版本', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-playing-generation-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'film.mp4')
  const request = new Request('http://localhost/api/media-desk/original?path=' + encodeURIComponent(file))
  const original = Buffer.alloc(2 * 1024 * 1024, 0x61)
  await writeFile(file, original)
  const playing = await originalMedia(request, directory)
  const tag = playing.headers.get('etag')
  await writeFile(join(directory, 'new.mp4'), 'second edit')
  await rename(join(directory, 'new.mp4'), file)
  assert.deepEqual(Buffer.from(await playing.arrayBuffer()), original)
  const next = await originalMedia(new Request(request.url, { headers:{ 'If-None-Match': tag } }), directory)
  assert.equal(next.status, 200)
  assert.notEqual(next.headers.get('etag'), tag)
  assert.equal(await next.text(), 'second edit')
})
