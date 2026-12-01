import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { Making } from '../src/making.js'
import { collectFilm } from '../src/produce.js'
import { finalPreview } from '../src/stage/final-preview.js'
import { createRemakeApi } from '../src/studios/video/src/remake-api.js'

async function fixture(t) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'legacy-film-')))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const platform = 'xiaohongshu', buildId = 'bld_20261127T010000Z_AAAA'
  const files = join(directory, '.hypit', 'results', '2026-11-27', buildId, 'files')
  const desk = new DeskStore(join(directory, 'desk'))
  const { id } = await desk.openDraft({ title: '复刻', platform })
  await desk.setKind(id, platform, { form: 'video', way: 'clone' })
  await desk.update(state => { state.drafts[0].refs[platform] = { video: join(directory, 'reference.mp4') } })
  await desk.noteVideo(id, { platform, studio: 'hypit', way: 'clone', project: directory, production: true })
  await mkdir(files, { recursive: true })
  await writeFile(join(directory, 'package.json'), '{"hypit":{"project":true}}')
  const bytes = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(400)])
  await writeFile(join(files, 'final.mp4'), bytes)
  await writeFile(join(files, 'shot.mp4'), Buffer.from('single shot'))
  const record = { format: 'hypit.build-result@1', outcome: 'complete', targets: ['final.video'],
    outputs: { 'final.video': { value: { kind: 'build-file', mediaType: 'video/mp4', path: 'files/final.mp4' } } } }
  const save = () => writeFile(join(files, '..', 'result.json'), JSON.stringify(record))
  await save()
  const api = createRemakeApi({ admit: async project => project === directory ? directory : '' })
  const peer = { version: 5, remakeResult: api.remakeResult, hypitState: async () => ({ stage: 'ready' }),
    latestFilm: async () => ({ file: join(files, 'shot.mp4') }) }
  const making = new Making({ desk, directory, video: () => peer })
  return { desk, id, platform, peer, bytes, record, save, files, directory,
    poll: () => making.jobState({ draftId: id, platform }),
    card: async () => finalPreview(await desk.draft(id), platform, file => file)?.media?.final }
}

test('旧稿轮询会把已完成的 final.video 字节送入小红书成片卡，不拿分镜', async t => {
  const f = await fixture(t)
  assert.equal((await f.poll()).arrived, true)
  assert.deepEqual(await readFile(await f.card()), f.bytes)
  const draft = await f.desk.draft(f.id)
  assert.equal(draft.videos['xiaohongshu:clone'].review, true)
  assert.equal(draft.videos['douyin:clone'], undefined)
})
test('重复或并发的收片轮询保留同一份成片和素材编号', async t => {
  const f = await fixture(t)
  const polls = await Promise.all([f.poll(), f.poll()])
  assert.equal(polls.filter(p => p.arrived).length, 1)
  const before = (await f.desk.draft(f.id)).videos['xiaohongshu:clone']
  assert.equal((await f.poll()).arrived, false)
  assert.deepEqual((await f.desk.draft(f.id)).videos['xiaohongshu:clone'], before)
})
test('只有镜头输出或构建失败时卡片保持等待状态', async t => {
  const f = await fixture(t)
  f.record.outcome = 'failed'
  await f.save()
  assert.equal((await collectFilm(f.desk, f.id, f.peer, f.platform)).waiting, true)
  f.record.outcome = 'complete'
  f.record.targets = ['shot.video']
  await f.save()
  assert.equal((await f.poll()).arrived, false)
  assert.ok(!await f.card())
})
test('新版受管审核、仅分析的项目都不走旧稿收片', async t => {
  const f = await fixture(t)
  let lookups = 0
  f.peer.latestFilm = async () => { lookups++; return null }
  await f.desk.update(s => { s.drafts[0].remake = { xiaohongshu: { workflow: 'managed' } } })
  assert.equal((await f.poll()).arrived, false)
  await f.desk.update(s => { s.drafts[0].remake = {}; delete s.drafts[0].jobs['xiaohongshu:clone'].production })
  assert.equal((await f.poll()).arrived, false)
  assert.ok(!await f.card())
  assert.equal(lookups, 0)
})
test('查片期间人工已交付成片，或任务改绑，旧结果不覆盖', async t => {
  const f = await fixture(t), load = f.peer.remakeResult
  f.peer.remakeResult = async input => {
    const film = await load(input)
    await f.desk.attachReference(f.id, f.platform, { file: film.file, role: 'film', name: '手动.mp4' })
    return film
  }
  assert.equal((await f.poll()).arrived, false)
  assert.match(await f.card(), /attached/)
  await f.desk.update(s => { delete s.drafts[0].videos['xiaohongshu:clone'] })
  f.peer.remakeResult = async input => {
    const film = await load(input)
    await f.desk.noteVideo(f.id, { platform: f.platform, studio: 'hypit', way: 'clone', project: '/another', production: true })
    return film
  }
  assert.equal((await f.poll()).arrived, false)
  assert.ok(!await f.card())
})

test('小红书旧稿在省略平台时能收片，显式选择抖音仍只读抖音', async t => {
  const f = await fixture(t)
  const making = new Making({ desk: f.desk, directory: f.directory, video: () => f.peer })
  assert.equal((await making.jobState({ draftId: f.id, platform: 'douyin' })).arrived, undefined)
  assert.ok(!await f.card())
  assert.equal((await making.jobState({ draftId: f.id })).arrived, true)
  assert.equal((await collectFilm(f.desk, f.id, f.peer)).video.path, await f.card())
  assert.equal((await collectFilm(f.desk, f.id, f.peer, 'douyin')).video, null)
  const another = await fixture(t)
  assert.equal((await collectFilm(another.desk, another.id, another.peer)).arrived, true)
})
