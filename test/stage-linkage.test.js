import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { remakeInputKey } from '../src/remake-data.js'

test('视频工作台取回的成片写入自媒体项目', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-film-'))
  const desk = new DeskStore(directory)
  const idea = await desk.addIdea({ text: '口播这一篇' })
  const draft = await desk.openDraft({ ideaId: idea.id })
  await desk.setKind(draft.id, 'douyin', { form: 'video', way: 'talk' })
  await desk.update((s) => {
    const d = s.drafts.find((x) => x.id === draft.id)
    d.videos = { 'douyin:talk': { path: '/m/film.mp4', way: 'talk', version: 1 } }
    return d
  })
  await desk.noteFilm(draft.id, '/m/film.mp4@2026-11-20', 'douyin')
  const got = await desk.draft(draft.id)
  assert.equal(got.videos['douyin:talk'].review, true, '刚回来的成片等用户看')
  assert.equal(got.videos['douyin:talk'].film, '/m/film.mp4@2026-11-20')
})

test('确认成片只清除待确认标记，保留成片记录', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'desk-film-seen-'))
  const desk = new DeskStore(directory)
  const idea = await desk.addIdea({ text: '口播这一篇' })
  const draft = await desk.openDraft({ ideaId: idea.id })
  await desk.setKind(draft.id, 'douyin', { form: 'video', way: 'talk' })
  await desk.update((s) => {
    const d = s.drafts.find((x) => x.id === draft.id)
    d.videos = { 'douyin:talk': { path: '/m/film.mp4', way: 'talk', version: 1 } }
    return d
  })
  await desk.noteFilm(draft.id, '/m/film.mp4@2026-11-20', 'douyin')
  await desk.filmSeen(draft.id, 'douyin')
  const got = await desk.draft(draft.id)
  assert.equal(got.videos['douyin:talk'].review, undefined, '看过就摘掉，不能一直挂着')
  assert.equal(got.videos['douyin:talk'].film, '/m/film.mp4@2026-11-20', '稿子还记着这条成片')
})

test('在成稿播放只能记录当前已回写的成片，保留采用确认', async () => {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-remake-seen-')))
  const idea = await desk.addIdea({ text: '复刻这一篇' })
  const { id } = await desk.openDraft({ ideaId: idea.id })
  await desk.setKind(id, 'douyin', { form: 'video', way: 'clone' })
  await desk.update(state => {
    const draft = state.drafts.find(item => item.id === id)
    draft.videos = { 'douyin:clone': { path: '/m/film.mp4', way: 'clone', mediaId: 'current-film', source: 'Hypit · current', review: true } }
    draft.remake = { douyin: { production: { stage: 'review', build: { id: 'current' }, results: [
      { buildId: 'old', output: 'final.video' }, { buildId: 'current', output: 'final.video' },
    ] } } }
    draft.remake.douyin.production.inputKey = remakeInputKey(draft, 'douyin')
    return draft
  })
  assert.deepEqual(await desk.filmSeen(id, 'douyin', 'old-film'), { seen: false })
  assert.equal((await desk.draft(id)).remake.douyin.production.reviewed, undefined)
  assert.deepEqual(await desk.filmSeen(id, 'douyin', 'current-film'), { seen: true })
  const draft = await desk.draft(id)
  assert.deepEqual(draft.remake.douyin.production.reviewed, { buildId: 'current', output: 'final.video' })
  assert.equal(draft.remake.douyin.production.stage, 'review')
})
