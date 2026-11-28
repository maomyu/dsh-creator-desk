/** 回执卡缩略图：取到原片 3 张原片帧；成片挂回稿子时用 ffmpeg 截一帧作海报。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { withResponseCard } from '../src/response-card.js'
import { filmPoster, findFfmpeg, posterPath } from '../src/film-poster.js'

test('「取到原片」带前 3 张原片帧的本机路径', () => {
  const frames = [1, 2, 3, 4, 5].map(i => ({ path: '/bench/ref/frames/0' + i + '.jpg' }))
  const r = withResponseCard('desk_origin', { op: 'obtain', platform: 'douyin' }, { available: true, kind: 'video', duration: 34, count: 9, platform: 'douyin', frames })
  assert.deepEqual(r.card.thumbs, frames.slice(0, 3).map(f => f.path))
})

test('文案回执只显示形式和版本，原片回执显示时长与分析结果', () => {
  const copy = withResponseCard('desk_write', {}, { saved: true, platform: 'xiaohongshu', form: 'video', version: 2 })
  assert.equal(copy.card.summary, '视频 · 第 2 版')
  const original = withResponseCard('desk_origin', { op: 'video' }, {
    available: true, kind: 'video', duration: 127.52, count: 26, narration: { status: 'ready' },
  })
  assert.equal(original.card.summary, '2:07 · 26 镜 · 旁白已识别')
})

test('海报放在成片同目录，文件名加 .poster.jpg', () => {
  assert.equal(posterPath('/m/draft-1/video-abc.mp4'), '/m/draft-1/video-abc.poster.jpg')
})

test('没有 ffmpeg 或截帧失败时不出海报，也不报错', async () => {
  assert.equal(await filmPoster('/no/such/film.mp4', { ffmpeg: '' }), '')
  assert.equal(await filmPoster('/no/such/film.mp4', { ffmpeg: '/no/such/ffmpeg' }), '')
  assert.equal(await filmPoster(''), '')
})

test('ffmpeg 现场生成 1 秒视频，截出的海报大于 0 字节', async t => {
  const ffmpeg = await findFfmpeg()
  if (!ffmpeg) { t.skip('本机没有 ffmpeg'); return }
  const dir = await mkdtemp(join(tmpdir(), 'desk-poster-'))
  const film = join(dir, 'film.mp4')
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=orange:s=1080x1920:d=1', '-pix_fmt', 'yuv420p', film])
  const out = await filmPoster(film)
  assert.equal(out, join(dir, 'film.poster.jpg'))
  assert.ok((await stat(out)).size > 0)
})

test('成片挂回稿子时成片记录带 poster', async t => {
  const ffmpeg = await findFfmpeg()
  if (!ffmpeg) { t.skip('本机没有 ffmpeg'); return }
  const { DeskStore } = await import('../src/desk.js')
  const { readFile } = await import('node:fs/promises')
  const dir = await mkdtemp(join(tmpdir(), 'desk-poster-store-'))
  const film = join(dir, 'in.mp4')
  await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=360x640:d=1', '-pix_fmt', 'yuv420p', '-movflags', 'faststart', film])
  const desk = new DeskStore(join(dir, 'desk'))
  const draft = await desk.openDraft({ title: '下班后 30 秒复习法', platform: 'douyin' })
  await desk.addMedia(draft.id, { role: 'video', platform: 'douyin', data: await readFile(film), source: 'Hypit · b-1' })
  const saved = Object.values((await desk.draft(draft.id)).videos)[0]
  assert.ok(saved.poster.endsWith('.poster.jpg'))
  assert.ok((await stat(saved.poster)).size > 0)
})
