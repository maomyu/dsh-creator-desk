/**
 * 「下载好了却没进稿件」和「新对话被稿子接管后找不到」两件事的护栏。
 *
 * - attachReference：把本机下好的文件登记成原片/原声，放在 attached/ 下——
 *   下次换原素材（replaceReference 会整个重建 ref-<platform>）不能把它一起清掉。
 * - bindSession + handOver：首页对话里开出来的稿子，把这段对话转过去，
 *   同时在首页留一条 movedTo，点得回来。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'

const dir = () => mkdtemp(join(tmpdir(), 'desk-attach-'))

async function draftIn(desk, text = '一条稿子') {
  const idea = await desk.addIdea({ text })
  return desk.openDraft({ ideaId: idea.id })
}

test('挂进来的原声：复制到 attached/，记在 refs 上，素材区读得到', async () => {
  const desk = new DeskStore(await dir())
  const draft = await draftIn(desk)
  const source = join(await dir(), 'original-music.mp3')
  await writeFile(source, Buffer.from('fake-mp3-bytes'))

  const r = await desk.attachReference(draft.id, 'douyin', { file: source, role: 'audio', name: '原声', seconds: 30 })
  assert.equal(r.role, 'audio')
  const saved = await stat(r.path)
  assert.ok(saved.isFile(), '文件真的落进稿件目录')
  assert.match(r.path, /\/attached\//, '放在 attached/ 里，不跟 ref-<platform> 混')

  const got = await desk.draft(draft.id)
  assert.equal(got.refs.douyin.audio.path, r.path)
  assert.equal(got.refs.douyin.audio.seconds, 30)
})

test('挂进来的原片：写进 video，并且再换一次原素材也不会被冲掉', async () => {
  const desk = new DeskStore(await dir())
  const draft = await draftIn(desk)
  const source = join(await dir(), 'ref.mp4')
  await writeFile(source, Buffer.from('fake-mp4'))

  const r = await desk.attachReference(draft.id, 'douyin', { file: source, role: 'video', name: '原片', seconds: 12 })
  const first = (await desk.draft(draft.id)).refs.douyin.video
  assert.equal(first, r.path)

  // 换原素材：ref-douyin 会被整个重建。
  await desk.saveReference(draft.id, 'douyin', { name: '新原片', duration: 5, shots: [{ start: 0, end: 5, frame: Buffer.from('jpg') }], file: '' })
  const after = await desk.draft(draft.id)
  assert.equal(after.refs.douyin.video, undefined, '换了原素材，旧原片这一栏清掉')
  const still = await stat(r.path).catch(() => null)
  assert.ok(still?.isFile(), '下载来的那个文件还在 attached/ 里，没被删')
})

test('挂文件：路径不对、文件不在，都说人话，不写坏数据', async () => {
  const desk = new DeskStore(await dir())
  const draft = await draftIn(desk)
  await assert.rejects(() => desk.attachReference(draft.id, 'douyin', { file: 'relative/path.mp3', role: 'audio' }), /本机的完整路径/)
  await assert.rejects(() => desk.attachReference(draft.id, 'douyin', { file: '/nope/missing.mp3', role: 'audio' }), /找不到这个文件/)
  const got = await desk.draft(draft.id)
  assert.equal(got.refs?.douyin, undefined, '没成就不留半条记录')
})

test('首页开的稿子接过这段对话：首页留一条 movedTo，稿子拿到会话', async () => {
  const desk = new DeskStore(await dir())
  const home = await desk.assistant()
  const sessionId = 'session-moved'
  await desk.setSession(home.id, sessionId)

  const idea = await desk.addIdea({ text: '起势走运' })
  const draft = await desk.openDraft({ ideaId: idea.id })

  await desk.bindSession(draft.id, sessionId)
  await desk.handOver(home.id, sessionId, draft.id)

  const after = await desk.draft(home.id)
  assert.equal(after.sessionId, '', '首页不再挂着这段会话')
  assert.equal(after.pastSessions[0].sessionId, sessionId)
  assert.equal(after.pastSessions[0].movedTo, draft.id, '留一条：转到哪篇稿子')

  const target = await desk.draft(draft.id)
  assert.equal(target.sessionId, sessionId, '这段对话现在是这篇稿子的')
})

test('一段对话不能同时是两篇的当前对话', async () => {
  const desk = new DeskStore(await dir())
  const a = await draftIn(desk, '甲')
  const b = await draftIn(desk, '乙')
  await desk.setSession(a.id, 'session-shared')
  await desk.bindSession(b.id, 'session-shared')
  assert.equal((await desk.draft(a.id)).sessionId, '', '甲那边摘掉')
  assert.equal((await desk.draft(b.id)).sessionId, 'session-shared')
})

test('助手自己剪好的成片：attach role=film 写进 videos，成片预览和素材区都认得', async () => {
  const desk = new DeskStore(await dir())
  const idea = await desk.addIdea({ text: '起势走运' })
  const draft = await desk.openDraft({ ideaId: idea.id })
  await desk.setKind(draft.id, 'douyin', { form: 'video', way: 'clone' })
  const source = join(await dir(), 'final.mp4')
  await writeFile(source, Buffer.from('fake-mp4'))

  const r = await desk.attachReference(draft.id, 'douyin', { file: source, role: 'film', name: '成片 29 秒', seconds: 29 })
  assert.equal(r.role, 'film')
  const got = await desk.draft(draft.id)
  const film = got.videos['douyin:clone']
  assert.equal(film.path, r.path, '成片路径写进 videos')
  assert.equal(film.duration, 29)
  assert.equal(film.review, true, '刚挂回来等用户看')
  assert.match(r.path, /\/attached\//)

  // 再挂一版：版本号往上走，旧的留着不再指向。
  await desk.attachReference(draft.id, 'douyin', { file: source, role: 'film', seconds: 31 })
  assert.equal((await desk.draft(draft.id)).videos['douyin:clone'].version, 2)
})
