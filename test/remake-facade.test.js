import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Making, videoDeskFacade } from '../src/making.js'
import { referenceKey } from '../src/remake-data.js'

test('视频只拿到 draft 和 remake 两样，其他存储字段拿不到', () => {
  const desk = {
    draft: async (id) => ({ id }),
    remake: { update: async () => true },
    load: async () => ({}), addMedia: async () => {}, schedule: async () => {},
  }
  const facade = videoDeskFacade(desk)
  assert.deepEqual(Object.keys(facade).sort(), ['draft', 'remake'])
  assert.equal(facade.load, undefined)
  assert.equal(facade.addMedia, undefined)
  assert.equal(facade.schedule, undefined)
  assert.equal(typeof facade.draft, 'function')
  assert.equal(facade.remake, desk.remake)
})

test('同一个 Making 反复取 remakeProduction，交给视频的是同一个门面对象', () => {
  // 视频工作台按传入对象的身份用 WeakMap 缓存 RemakeProduction：每次新建门面会泄漏缓存、丢状态。
  const seen = []
  const host = { version: 5, productionFor: (facade) => { seen.push(facade); return { supported: true } } }
  const desk = { draft: async (id) => ({ id }), remake: { update: async () => true } }
  const making = new Making({ desk, directory: '/tmp/dsh-facade', video: () => host, image: () => null, radar: () => null })
  const first = making.remakeProduction
  const second = making.remakeProduction
  assert.equal(first.supported, true)
  assert.equal(second.supported, true)
  assert.equal(seen.length, 2)
  assert.equal(seen[0], seen[1], '门面按 Making 实例只建一次、反复复用')
  assert.equal(seen[0], making.videoDeskFacade, '门面存在 Making 实例的 videoDeskFacade 字段上')
  assert.deepEqual(Object.keys(seen[0]).sort(), ['draft', 'remake'])
})

test('不同的 Making 实例各有自己的门面', () => {
  const seen = []
  const host = { version: 5, productionFor: (facade) => { seen.push(facade); return { supported: true } } }
  const desk = { draft: async (id) => ({ id }), remake: { update: async () => true } }
  const one = new Making({ desk, directory: '/tmp/dsh-facade', video: () => host, image: () => null, radar: () => null })
  const two = new Making({ desk, directory: '/tmp/dsh-facade', video: () => host, image: () => null, radar: () => null })
  one.remakeProduction
  two.remakeProduction
  assert.notEqual(seen[0], seen[1])
})

test('复刻交接按实际请求取视频项目中的消息，附带新旧进度且不串会话', async () => {
  const project = '/home/work/video', sessionId = 'video-session', jobId = 'a'.repeat(64), previousId = 'b'.repeat(64)
  const message = (id, title) => ({ role: 'user', text: `这是自媒体工作台交过来的 1:1 复刻。${title}\n写到 notes/remake/${id}/analysis.json\nhttps://example.com/post?token=secret-value&source=owner` })
  const chat = { sessionId, running: true, messages: [message(previousId, '早期要求'), message(jobId, '最新要求')] }
  const draft = { remake: { douyin: { project, requestId: jobId, hypitSessionId: sessionId, production: { stage: 'building', quote: { id: 'quote-1' } } } } }
  const calls = []
  const video = { hypitChatState: async input => {
    assert.equal(input.project, project)
    assert.equal(input.sessionId, sessionId)
    calls.push(input)
    return chat
  } }
  const making = new Making({ desk: { draft: async () => draft }, video: () => video })
  const read = (more = {}) => making.remakeProgress({ draftId: 'draft', platform: 'douyin', jobId, ...more })
  const activity = await read()
  assert.equal(activity.stage, 'analysing')
  assert.equal(calls[0].runKey, jobId)
  assert.match(activity.handoff.text, /最新要求.*\n写到 本次工作记录.*\nhttps:\/\/example\.com\/post\?source=owner/)
  assert.doesNotMatch(activity.handoff.text, /早期要求|secret-value|a{64}/)
  assert.equal(activity.sessionId, sessionId)
  chat.running = false
  assert.equal((await read()).stage, 'waiting-result')
  chat.messages.push({ role: 'note', text: '已停止' })
  assert.equal((await read()).stage, 'stopped')
  chat.messages.push({ role: 'note', tone: 'error', text: '这一轮没跑完' })
  assert.equal((await read()).stage, 'failed')
  const historical = await read({ jobId: previousId })
  assert.match(historical.handoff.text, /早期要求/)
  assert.equal(historical.stage, 'previous')
  assert.deepEqual(await read({ jobId: 'c'.repeat(64) }), {})
  assert.equal((await read({ jobId: createHash('sha256').update('quote-1').digest('hex'), build: true })).stage, 'building')
  const buildReceipt = { jobId: createHash('sha256').update('quote-1').digest('hex'), build: true }
  Object.assign(draft.remake.douyin.production, { stage: 'review', build: { id: 'current' } })
  draft.videos = { 'douyin:clone': { path: '/home/work/old.mp4', source: 'Hypit · previous' } }
  assert.equal((await read(buildReceipt)).filmReady, false)
  draft.videos['douyin:clone'] = { path: '/home/work/final.mp4', source: 'Hypit · current' }
  assert.equal((await read(buildReceipt)).filmReady, true)
  assert.deepEqual(await read({ build: true }), { stage: 'previous' })
})

test('逐镜审查只读当前任务，使用对应原片、实际方案与镜头素材', async t => {
  const project = await mkdtemp(join(tmpdir(), 'dsh-remake-review-'))
  t.after(() => rm(project, { recursive: true, force: true }))
  const jobId = 'd'.repeat(64), manifest = 'analysis.json'
  const ref = { video: '/reference.mp4', duration: 6, shots: [
    { start: 0, end: 2.2, path: '/original-1.jpg' }, { start: 2.2, end: 6, path: '/original-2.jpg' },
  ] }
  await writeFile(join(project, manifest), JSON.stringify({ requestId: jobId, timeline: [
    { ref: 0, visual: '展示产品画面', purpose: '说明效果' }, { ref: 1, visual: '列出步骤', purpose: '解释做法' },
  ] }))
  const draft = {
    refs: { douyin: ref }, remake: { douyin: { project, requestId: jobId, manifest,
      referenceKey: referenceKey(ref), analysis: { ready: true } } },
    plans: { douyin: { seconds: 3.2, shots: [
      { ref: 0, time: '0–1.4s', theirs: '旧描述', mine: '用录屏展示工作台', line: '来看这四个工作台', source: 'upload', asset: '产品素材' },
      { ref: 1, theirs: '旧步骤', mine: '生成一张流程图', line: '', source: 'image' },
    ] } },
    media: [{ role: 'asset', platform: 'xiaohongshu', slot: 0, path: '/other.mp4' }],
  }
  const making = new Making({ desk: { draft: async () => draft }, video: () => { throw Error('审查无需打开视频对话') } })
  const read = (overrides = {}) => making.remakeProgress({ draftId: 'draft', platform: 'douyin', jobId, review: true, ...overrides })
  const result = await read()
  assert.equal(result.stage, 'analysis-ready')
  assert.equal(result.review.originalDuration, '0:06.00')
  assert.equal(result.review.plannedDuration, '0:03.20')
  assert.deepEqual(result.review.shots[0], { number: 1, time: '0:00.00–0:02.20', plannedTime: '0–1.4s', frame: '/original-1.jpg',
    original: '展示产品画面', purpose: '说明效果', picture: '用录屏展示工作台', line: '来看这四个工作台',
    source: '本地素材', material: '产品素材', status: '待补素材' })
  assert.equal(result.review.shots[1].status, '待生成')
  assert.deepEqual(await read({ jobId: 'e'.repeat(64) }), {})
  assert.equal((await read({ review: false })).review, undefined)
  draft.media.push({ role: 'asset', platform: 'douyin', slot: 0, path: '/recording.mp4', label: '我的录屏' })
  assert.equal((await read()).review.shots[0].status, '已关联素材')
  draft.plans.douyin.shots[1].ref = 0
  assert.equal((await read()).review, null)
})
