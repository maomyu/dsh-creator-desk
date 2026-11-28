import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { analyzeReady } from '../src/analyze/index.js'
import { DeskStore } from '../src/desk.js'
import { Making } from '../src/making.js'
import { keepNativeOriginal } from '../src/native-original.js'
import { createSkillTools } from '../src/skill-tools.js'
import { resolveUserFile } from '../src/user-file.js'

const run = promisify(execFile)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfwQAAAAASUVORK5CYII=', 'base64')
const otherPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'creator-native-original-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, 'creator-desk')
  const desk = new DeskStore(directory)
  const make = new Making({ desk, directory })
  async function prepare(blockType, bytes, name) {
    const hash = createHash('sha256').update(bytes).digest('hex')
    const storage = join(root, 'attachments', 'v1')
    const path = blockType === 'image' ? join(storage, 'objects', hash.slice(0, 2), hash) : join(storage, 'files', hash.slice(0, 2), hash, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)
    return { type: blockType, attachment: { attachmentId: `sha256:${hash}`, bytes: bytes.length, ...(name ? { name } : {}) } }
  }
  const resolve = (id) => resolveUserFile(id, { dataRoots: [root] })
  const keep = (sessionId, content, source = { kind: 'user', principal: { kind: 'owner' } }) => keepNativeOriginal({
    desk, draftId: desk.sessionOwner(sessionId), messages: [{ source, content }],
    resolve: block => resolve(block.attachment.attachmentId),
  })
  return { root, desk, make, prepare, keep, resolve }
}

test('仅上传附件留在对话，明确开稿后沿用原会话和两张原图', async t => {
  const { desk, make, prepare, keep, resolve } = await setup(t)
  const home = await desk.assistant()
  await desk.newSession(home.id, 'native-chat')
  const files = [await prepare('image', png), await prepare('image', otherPng)]
  assert.equal(await keep('native-chat', files), undefined)
  assert.equal(desk.sessionOwner('native-chat'), home.id)
  assert.equal((await desk.overview()).drafts.length, 0)
  const work = await desk.openDraft({ title: '参考这两张图做成图文', platform: 'xiaohongshu' })
  assert.equal((await desk.claimDraftSession(work.id, 'native-chat')).previousId, home.id)
  const draft = await keep('native-chat', files)
  const platform = draft.platform
  const ids = files.map(file => file.attachment.attachmentId)
  assert.equal(draft.sessionId, 'native-chat')
  assert.equal(desk.sessionOwner('native-chat'), draft.id)
  assert.deepEqual(draft.kinds, {})
  assert.deepEqual(draft.refs[platform].attachmentIds, ids)
  assert.deepEqual(await Promise.all(draft.refs[platform].shots.map(({ path }) => readFile(path))), [png, otherPng])

  const tool = createSkillTools({
    defineTool: definition => definition, desk, draftIdFor: () => draft.id,
    produce: { originalEvidence: (id, key) => make.originalEvidence(id, key) }, resolveFile: resolve,
  }).find(({ name }) => name === 'desk_origin')
  const existing = JSON.parse(await tool.execute({ op: 'images', files: ids }, {}))
  assert.equal(existing.available, true)
  assert.equal(existing.count, 2)
  assert.deepEqual((await desk.draft(draft.id)).media, [])
})

test('已有项目保留原素材，不接受非所有者、文本哈希或尺寸失配的附件', async t => {
  const { desk, prepare, keep } = await setup(t)
  const old = await desk.openDraft({ title: '已有文章', platform: 'wechat' })
  await desk.bindSession(old.id, 'old-chat')
  await desk.saveReferenceImages(old.id, old.platform, { images: [otherPng] })
  const file = await prepare('image', png)
  await keep('old-chat', [file])
  assert.deepEqual(await readFile((await desk.draft(old.id)).refs[old.platform].shots[0].path), otherPng)

  const other = await desk.openDraft({ title: '另一篇作品', platform: 'xiaohongshu' })
  await desk.newSession(other.id, 'other-chat')
  await keep('other-chat', [file], { kind: 'user', principal: { kind: 'guest' } })
  await keep('other-chat', [file], { kind: 'user', rpcId: 'im:message' })
  await keep('other-chat', [{ type: 'text', text: file.attachment.attachmentId }])
  await keep('other-chat', [{ ...file, attachment: { ...file.attachment, bytes: 128 } }])
  assert.equal(desk.sessionOwner('other-chat'), other.id)
  assert.deepEqual((await desk.draft(other.id)).refs, {})
})

test('真实 WebM 保留原件和对话，仅在读取参考视频时分析，不改变成稿形式', async t => {
  const { root, desk, make, prepare, keep } = await setup(t)
  const tools = await analyzeReady()
  if (!tools.ready) return t.skip('本机需要 FFmpeg')
  const video = join(root, '参考视频.webm')
  await run(tools.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x96:d=1', '-an', '-c:v', 'libvpx-vp9', video])
  const work = await desk.openDraft({ title: '验收视频素材', platform: 'xiaohongshu' })
  await desk.newSession(work.id, 'native-video-chat')
  const bytes = await readFile(video)
  const draft = await keep('native-video-chat', [await prepare('file', bytes, '参考视频.webm')])
  const platform = draft.platform
  assert.deepEqual(draft.kinds, {})
  assert.deepEqual(draft.refs[platform].shots, [])
  assert.match(draft.refs[platform].video, /\.webm$/u)
  assert.deepEqual(await readFile(draft.refs[platform].video), bytes)

  const analyzed = await make.videoReference({ draftId: draft.id, platform })
  assert.equal(analyzed.available, true)
  assert.equal(analyzed.kind, 'video')
  assert.equal(analyzed.count, analyzed.shots.length)
  assert.ok(analyzed.shots.length)
  assert.deepEqual(await readFile(analyzed.file), bytes)
  assert.deepEqual((await desk.draft(draft.id)).kinds, {})
})
