import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { DeskStore } from '../src/desk.js'
import { Making } from '../src/making.js'
import { analyzeReady } from '../src/analyze/index.js'
import { createDeskTools } from '../src/tools.js'
import { createSkillTools } from '../src/skill-tools.js'

const link = 'https://www.xiaohongshu.com/explore/6a1ae02200000000350244d9?xsec_token=test%2Bvalue'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfwQAAAAASUVORK5CYII=', 'base64')
const otherPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')
const run = promisify(execFile)

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'creator-reference-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const desk = new DeskStore(directory)
  return { directory, desk, making: new Making({ desk, directory }) }
}

async function upload(making, { draftId, platform, bytes, name, role = 'reference-image' }) {
  const { uploadId, chunk } = await making.takeUpload({ step: 'begin', draftId, platform, role, name, size: bytes.length })
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    await making.takeUpload({ step: 'chunk', draftId, uploadId, offset, data: bytes.subarray(offset, offset + chunk).toString('base64') })
  }
  return making.takeUpload({ step: 'end', draftId, uploadId })
}

test('新对话并发添加原素材只归属一篇稿，原会话和转移记录保留', async t => {
  const { desk } = await setup(t)
  const home = await desk.assistant()
  await desk.newSession(home.id, 'new-native-session')
  await assert.rejects(desk.openReferenceDraft('other-session', { name: '原片.mp4', kind: 'video' }), { code: 'BAD_SESSION' })
  const [left, right] = await Promise.all(Array.from({ length: 2 }, () => desk.openReferenceDraft('new-native-session', { name: '两图.png', kind: 'images' })))
  const { id } = left
  assert.equal(right.id, id)
  assert.equal(left.title, '两图')
  assert.equal(left.kinds.xiaohongshu.form, 'note')
  assert.equal(left.sessionId, 'new-native-session')
  assert.equal((await desk.load()).drafts.length, 2)
  assert.equal(desk.sessionOwner('new-native-session'), id)
  assert.equal((await desk.draft(home.id)).pastSessions[0].movedTo, id)
})

test('新旧原帖工具只记出处并提示在当前对话发素材，首稿等到本机原图就绪', async t => {
  const { desk, making } = await setup(t)
  const { id: draftId } = await desk.openDraft({ title: '原素材实测', platform: 'xiaohongshu' })
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('登记链接不应访问网络') })
  const ctx = { defineTool: x => x, desk, draftIdFor: () => draftId, produce: {
    registerOriginalLink: args => making.registerOriginalLink(args), originalEvidence: (...args) => making.originalEvidence(...args),
  } }
  const origin = createSkillTools(ctx).find(tool => tool.name === 'desk_origin')
  assert.ok(!origin.parameters.op.enum.includes('obtain'))
  const shortUrl = 'https://xhslink.cn/o/5eAl2eTBySU'
  const savedShort = JSON.parse(await origin.execute({ op: 'link', url: shortUrl }, {}))
  assert.equal(savedShort.url, shortUrl)
  assert.equal(savedShort.available, false)
  for (const op of ['link', 'obtain']) {
    const result = JSON.parse(await origin.execute({ op, url: link }, {}))
    assert.equal(result.available, false)
    assert.equal(result.url, link)
    assert.match(result.next, /发到当前对话/)
  }
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual((await desk.draft(draftId)).refs, {})
  const write = createDeskTools(ctx).find(tool => tool.name === 'desk_write')
  const body = { platform: 'xiaohongshu', form: 'note', title: '新图文', pages: [{ heading: '第一页' }] }
  assert.equal(JSON.parse(await write.execute(body, {})).error.code, 'SOURCE_REQUIRED')
  const image = await upload(making, { draftId, platform: 'xiaohongshu', bytes: png, name: '原图.png' })
  assert.deepEqual(await making.referenceImages({ draftId, platform: 'xiaohongshu', uploadIds: [image.uploadId] }), { count: 1 })
  assert.equal(JSON.parse(await write.execute(body, {})).saved, true)
  const result = JSON.parse(await origin.execute({ op: 'link', url: link }, {}))
  assert.equal(result.available, true)
  assert.equal(result.reused, true)
  assert.equal((await desk.draft(draftId)).refs.xiaohongshu.sourceUrl, link)
})

test('分段原图按所选顺序提交，公众号归属准确，失败时保留旧图', async t => {
  const { directory, desk, making } = await setup(t)
  const request = { draftId: (await desk.openDraft({ title: '一篇长文', platform: 'wechat' })).id, platform: 'wechat' }
  const first = await upload(making, { ...request, bytes: png, name: '一.png' })
  const second = await upload(making, { ...request, bytes: otherPng, name: '二.png' })
  const uploadIds = [second.uploadId, first.uploadId]
  await assert.rejects(making.referenceImages({ ...request, platform: 'douyin', uploadIds }), { code: 'BAD_UPLOAD' })
  assert.deepEqual(await making.referenceImages({ ...request, uploadIds }), { count: 2 })
  const saved = await desk.draft(request.draftId)
  assert.equal(saved.platform, 'wechat')
  assert.equal(saved.kinds.wechat, undefined)
  assert.equal(saved.refs.douyin, undefined)
  const reference = saved.refs.wechat
  assert.deepEqual(await Promise.all(reference.shots.map(row => readFile(row.path))), [otherPng, png])
  const broken = await upload(making, { ...request, bytes: Buffer.from('broken'), name: '损坏.png' })
  await assert.rejects(making.referenceImages({ ...request, uploadIds: [broken.uploadId] }), { code: 'BAD_MEDIA' })
  assert.deepEqual((await desk.draft(request.draftId)).refs.wechat, reference)
  assert.deepEqual(await readdir(join(directory, 'incoming')), [])
})

test('分段保存真实 WebM，正确选择视频形式，原文件字节一致', async t => {
  const { directory, desk, making } = await setup(t)
  const tools = await analyzeReady()
  if (!tools.ready) return t.skip('本机需要 FFmpeg')
  const source = join(directory, 'first.webm')
  await run(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x96:d=1', '-an', '-c:v', 'libvpx-vp9', source])
  const bytes = await readFile(source)
  const { id: draftId } = await desk.openDraft({ title: '视频测试', platform: 'xiaohongshu' })
  const request = { draftId, platform: 'xiaohongshu' }
  assert.deepEqual(await upload(making, { ...request, bytes, name: 'first.webm', role: 'reference' }), { analysing: true })
  for (let i = 0; i < 100 && making.referenceState(request) && !making.referenceState(request).error; i += 1) await delay(50)
  assert.equal(making.referenceState(request), null)
  const draft = await desk.draft(draftId)
  const ref = draft.refs.xiaohongshu
  assert.equal(draft.kinds.xiaohongshu.form, 'video')
  assert.match(ref.video, /\.webm$/)
  assert.deepEqual(await readFile(ref.video), bytes)
})
