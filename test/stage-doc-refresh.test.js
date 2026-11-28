import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { DeskStore } from '../src/desk.js'
import { versionMark } from '../src/flow.js'
import { finalPreview } from '../src/stage/final-preview.js'
import { fileRoute } from '../src/local-file.js'
import { createDeskTools } from '../src/tools.js'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: "export { DeskStage } from './stage/DeskStage.jsx'",
  },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react', 'react-dom'], loader: { '.css': 'text' },
  jsx: 'automatic', jsxImportSource: 'react',
  alias: { 'react/jsx-runtime': fileURLToPath(new URL('../src/stage/jsx-runtime.js', import.meta.url)) },
})
const module = { exports: {} }
const stubbed = (id) => (id === 'react-dom' ? { createPortal: (node) => node } : require(id))
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module, module.exports, stubbed)
const { DeskStage } = module.exports

const events = new EventTarget()
globalThis.window ??= globalThis
window.addEventListener ??= events.addEventListener.bind(events)
window.removeEventListener ??= events.removeEventListener.bind(events)
globalThis.document ??= {
  baseURI: 'http://localhost:4292/',
  visibilityState: 'visible',
  addEventListener() {},
  removeEventListener() {},
}

function harness() {
  const draft = {
    id: 'd1', kind: 'draft', title: '这一篇', platform: 'douyin',
    kinds: { douyin: { form: 'video', way: 'talk' } },
    updatedAt: '2026-11-19T10:00:00.000Z',
    versions: { douyin: [{ body: { title: '这一篇', shots: [{ line: '早上的稿子' }] } }] },
    current: { douyin: 0 },
    videos: { 'douyin:talk': { path: '/media/old.mp4', way: 'talk' } },
    media: [], refs: { douyin: { video: '/media/reference.mp4' } },
  }
  const calls = []
  const api = async (query) => {
    calls.push(query)
    if (query.op === 'overview') return { drafts: [{ id: draft.id, title: draft.title }], sessions: {} }
    if (query.op === 'draft' && query.id === draft.id) return structuredClone(draft)
    if (query.op === 'film-seen') return { seen: true }
    return {}
  }
  return { draft, calls, api }
}

const previewPath = (row) => new URL(row.root.findByType('video').props.src).searchParams.get('path')
const textOf = (node) => node.children.map(child => typeof child === 'string' ? child : textOf(child)).join('\n')
const visibleCopy = (row) => textOf(row.root.findByProps({ 'data-testid': 'preview-copy' }))
const openStage = (props) => React.createElement(DeskStage, { page: 'write', ...props })
let row
afterEach(async () => {
  if (row) await act(async () => row.unmount())
  row = undefined
})

test('返回复刻成稿只加载可播放的结果，收到新的伴奏仍会刷新', async () => {
  const { draft, api: fullRead } = harness()
  const compactReads = []
  Object.assign(draft, {
    kinds: { douyin: { form: 'video', way: 'clone' } },
    videos: { 'douyin:clone': { path: '/media/final film.mp4', way: 'clone', mediaId: 'film' } },
    jobs: { 'douyin:clone': { studio: 'hypit', project: '/jobs/remake', production: true } },
    remake: { douyin: { workflow: 'managed', production: { stage: 'review' }, audio: {} } },
  })
  const api = async query => {
    compactReads.push(query)
    if (query.op !== 'draft' || !query.previewOnly) return fullRead(query)
    return {
      id: draft.id, platform: draft.platform, previewPlatform: draft.platform, preview: finalPreview(draft, draft.platform, fileRoute),
      monitor: {}, reviewMediaId: 'film',
    }
  }
  await act(async () => { row = create(openStage({ api, owner: {id:draft.id,kind:'draft'}, sessionId:'same-chat' })) })
  const film = row.root.findByType('video')
  assert.equal(new URL(film.props.src, document.baseURI).searchParams.get('path'), '/media/final film.mp4')
  draft.previewStems = {platform:'douyin',tracks:[{file:'/voice/new.wav',role:'background',sourceRole:'reference'}]}
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  assert.equal(row.root.findByType('video'), film)
  assert.equal(new URL(row.root.findByType('audio').props.src, document.baseURI).searchParams.get('path'), '/voice/new.wav')
  await act(async () => film.props.onPlaying())
  assert.ok(compactReads.some(r => r.op === 'film-seen' && r.mediaId === 'film' && r.sessionId === 'same-chat'))
  assert.ok(compactReads.filter(r => r.op === 'draft').every(r => r.previewOnly))
  assert.ok(!compactReads.some(r => r.op === 'job-state'))
})

test('同稿切换到另一平台等待或失败时不展示旧成片，也不能写回旧片的观看状态', async () => {
  const { draft } = harness()
  let failRead
  const calls = []
  const api = async query => {
    calls.push(query)
    if (query.platform === 'xiaohongshu') return new Promise((resolve, reject) => { failRead = reject })
    return {id:draft.id, platform:'douyin', previewPlatform:'douyin',
      preview:finalPreview(draft), reviewMediaId:'from-douyin'}
  }
  const props = {api, owner:{id:draft.id,kind:'draft'},sessionId:'bound'}
  await act(async () => { row = create(openStage(props)) })
  assert.equal(row.root.findAllByType('video').length, 1)
  await act(async () => row.update(openStage({...props, previewPlatform:'xiaohongshu'})))
  assert.equal(row.root.findAllByType('video').length, 0)
  await act(async () => failRead(new Error('成稿读取失败')))
  assert.equal(row.root.findAllByType('video').length, 0)
  assert.match(textOf(row.root), /成稿读取失败/)
  assert.ok(!calls.some(r => r.op === 'film-seen'))
})

test('新对话不预取最近作品，重开旧对话时只加载绑定的成片', async () => {
  const { api, draft, calls } = harness()
  const starter = { api, owner: { id: 'new', kind: 'desk' }, sessionId: 'new' }
  await act(async () => { row = create(openStage(starter)) })
  assert.equal(row.root.findAllByType('video').length, 0)
  assert.equal(calls.filter(({ op }) => op === 'draft').length, 0)

  await act(async () => row.update(openStage({ api, owner: draft, sessionId: 'old' })))
  assert.equal(previewPath(row), '/media/old.mp4')
  assert.deepEqual(calls.filter(({ op }) => op === 'draft').map(({ id }) => id), [draft.id])

  await act(async () => row.update(openStage(starter)))
  assert.equal(row.root.findAllByType('video').length, 0)
  assert.equal(row.root.findAllByProps({ 'data-testid': 'doc-empty' }).length, 1)
})

test('同一段对话写回新版成片时，成稿页随工具更新直接换片', async () => {
  const { api, draft } = harness()
  await act(async () => { row = create(openStage({ api, owner: draft, sessionId: 'bound' })) })
  assert.equal(previewPath(row), '/media/old.mp4')

  draft.updatedAt = '2026-11-19T12:00:00.000Z'
  draft.videos['douyin:talk'] = { path: '/media/new.mp4', way: 'talk', review: true }
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))

  assert.equal(previewPath(row), '/media/new.mp4')
})

test('声音工作台写回配音后自动出现在当前成稿，历史、其他平台和新对话互不串用', async () => {
  const { api, draft } = harness()
  const stage = openStage({ api, owner: draft, sessionId: 'bound' })
  await act(async () => { row = create(stage) })
  assert.equal(row.root.findAllByType('audio').length, 0)

  const audio = {
    narration: { file: '/voice-workbench/narrations/current.wav' },
    narrations: [{ file: '/voice-workbench/narrations/old.wav' }],
  }
  draft.remake = {
    douyin: { audio },
    xiaohongshu: { audio: { narration: { file: '/voice-workbench/narrations/other.wav' } } },
  }
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  const url = new URL(row.root.findByType('audio').props.src)
  assert.equal(url.pathname, '/api/file')
  assert.equal(url.searchParams.get('path'), audio.narration.file)
  assert.doesNotMatch(JSON.stringify(row.toJSON()), /old\.wav|other\.wav/)

  await act(async () => row.update(openStage({ api, owner: { id: 'new', kind: 'desk' }, sessionId: 'new' })))
  assert.equal(row.root.findAllByType('audio').length, 0)
  await act(async () => row.update(stage))
  assert.equal(row.root.findByType('audio').props.src, url.href)

  audio.noNarration = true
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  assert.equal(row.root.findAllByType('audio').length, 0)
})

test('成稿立即试听已采用伴奏，分离结果回填时更新且同一音轨只显示一次', async () => {
  const { api, draft, calls } = harness()
  const background = '/voice/separations/current/background.wav'
  draft.remake = { douyin: { audio: { narration: { file: '/voice/narration.wav' }, bgm: { file: background } } } }
  const stage = openStage({ api, owner: draft, sessionId: 'bound' })
  await act(async () => { row = create(stage) })
  const audio = () => row.root.findAllByType('audio').map(({ props }) => [props['aria-label'], new URL(props.src).searchParams.get('path')])
  assert.deepEqual(audio(), [['配音试听', '/voice/narration.wav'], ['伴奏试听', background]])
  assert.ok(calls.some(call => call.op === 'draft' && call.previewAudio === true))

  draft.previewStems = { platform: 'douyin', tracks: [
    { role: 'background', sourceRole: 'reference', file: background },
    { role: 'vocals', sourceRole: 'reference', file: '/voice/vocals.wav' },
    { role: 'background', sourceRole: 'take', file: '/voice/recorded.wav' },
  ] }
  // Voice can finish without updating the draft's timestamp.
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  assert.deepEqual(audio(), [['配音试听', '/voice/narration.wav'], ['伴奏试听', background],
    ['原片分离人声试听', '/voice/vocals.wav'], ['录制分离伴奏试听', '/voice/recorded.wav']])

  draft.previewStems.platform = 'xiaohongshu'
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  assert.deepEqual(audio(), [['配音试听', '/voice/narration.wav'], ['伴奏试听', background]])
})

test('对话保存两版视频文案后即时回显，切换项目和重开旧对话仍读正确版本', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'creator-preview-copy-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const desk = new DeskStore(folder)
  const draft = await desk.openDraft({ title: '这条视频', platform: 'douyin' })
  const other = await desk.openDraft({ title: '另一条视频', platform: 'douyin' })
  await desk.setSession(draft.id, 'old')
  await desk.setSession(other.id, 'other')
  const { sessions } = await desk.overview()
  const tool = createDeskTools({ defineTool: (definition) => definition, desk, draftIdFor: (exec) => exec.draftId })
    .find(({ name }) => name === 'desk_write')
  const write = async (owner, line) => {
    const result = JSON.parse(await tool.execute({ platform: 'douyin', form: 'video', title: owner.title,
      shots: [{ line }, { line: '这版的收尾句。' }] }, { draftId: owner.id }))
    assert.equal(result.saved, true)
  }
  const reads = []
  const api = ({ op, id }) => {
    const result = op === 'draft' ? desk.draftView(id) : desk.overview()
    reads.push(result)
    return result
  }
  const finishReads = () => act(async () => { await Promise.all(reads.splice(0)) })
  const refresh = async () => {
    await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
    await finishReads()
  }
  await write(other, '另一项目的口播。')
  await act(async () => { row = create(openStage({ api, owner: sessions.old, sessionId: 'old' })) })
  await finishReads()
  assert.equal(row.root.findAllByProps({ 'data-testid': 'doc-empty' }).length, 1)

  await write(draft, '旧版先说这一句。')
  await refresh()
  assert.match(visibleCopy(row), /旧版先说这一句/)
  assert.equal(row.root.findAllByType('video').length, 0)

  await write(draft, '新版开头换成这里。')
  await refresh()
  assert.match(visibleCopy(row), /新版开头换成这里/)
  assert.doesNotMatch(visibleCopy(row), /旧版先说这一句/)
  assert.equal(row.root.findAllByType('video').length, 0)

  await act(async () => row.update(openStage({ api, owner: sessions.other, sessionId: 'other' })))
  await finishReads()
  assert.match(visibleCopy(row), /另一项目的口播/)
  assert.doesNotMatch(visibleCopy(row), /新版开头换成这里/)
  await act(async () => row.update(openStage({ api, owner: sessions.old, sessionId: 'old' })))
  await finishReads()
  assert.match(visibleCopy(row), /新版开头换成这里/)
  assert.doesNotMatch(visibleCopy(row), /另一项目的口播|旧版先说这一句/)
})

test('视频工作台交付成片后自动回显，候选录制和原片不进入预览', async () => {
  const { api: read, draft, calls } = harness()
  delete draft.videos
  draft.jobs = { 'douyin:talk': { way: 'talk', studio: 'talking-head', project: '/media/project' } }
  draft.media = [{ role: 'take', platform: 'douyin', path: '/media/take.mp4' }]
  let finish
  const pending = new Promise((resolve) => { finish = resolve })
  const api = async (query) => {
    if (query.op !== 'job-state') return read(query)
    calls.push(query)
    return pending
  }

  await act(async () => { row = create(openStage({ api, owner: draft, sessionId: 'bound' })) })
  assert.equal(row.root.findAllByType('video').length, 0)
  assert.deepEqual(calls.find(({ op }) => op === 'job-state'), { op: 'job-state', draftId: draft.id, platform: 'douyin' })

  draft.videos = { 'douyin:talk': { path: '/media/delivered.mp4', way: 'talk', review: true } }
  await act(async () => finish({ arrived: true }))
  assert.equal(previewPath(row), '/media/delivered.mp4')
  assert.match(visibleCopy(row), /早上的稿子/)
  assert.equal(calls.some(({ op }) => op === 'film-seen'), false)
})

test('查看交回的成片按回执所在版本预览，切换回成稿时仍使用稿件当前版本', async () => {
  const { api, draft, calls } = harness()
  draft.kinds.xiaohongshu = { form: 'video', way: 'clone' }
  draft.videos['xiaohongshu:clone'] = { path: '/media/returned.mp4', way: 'clone', review: true }
  draft.versions['xiaohongshu:video'] = [{ body: { shots: [{ line: '交回版本的旁白' }] } }]
  draft.current['xiaohongshu:video'] = 0
  const owner = { api, owner: draft, sessionId: 'bound' }
  await act(async () => { row = create(openStage({ ...owner, previewPlatform: 'xiaohongshu' })) })
  assert.equal(previewPath(row), '/media/returned.mp4')
  assert.match(visibleCopy(row), /交回版本的旁白/)
  await act(async () => row.update(openStage(owner)))
  assert.equal(previewPath(row), '/media/old.mp4')
  assert.match(visibleCopy(row), /早上的稿子/)
  assert.ok(calls.every(({ op }) => ['overview', 'draft'].includes(op)))
})

test('播放待审成片才回报原稿、会话和媒体版本，同一成片不重复回报', async () => {
  const { api, draft, calls } = harness()
  draft.kinds.douyin.way = 'clone'
  draft.remake = { douyin: { production: { stage: 'review' } } }
  draft.videos['douyin:clone'] = { path: '/media/remake.mp4', mediaId: 'film-1', way: 'clone' }
  await act(async () => { row = create(openStage({ api, owner: draft, sessionId: 'bound' })) })
  assert.equal(calls.filter(({ op }) => op === 'film-seen').length, 0)
  const play = () => row.root.findByType('video').props.onPlaying()
  await act(async () => { await play(); await play() })
  assert.deepEqual(calls.filter(({ op }) => op === 'film-seen'), [
    { op: 'film-seen', id: draft.id, platform: 'douyin', sessionId: 'bound', mediaId: 'film-1' },
  ])

  draft.videos['douyin:clone'] = { path: '/media/new-remake.mp4', mediaId: 'film-2', way: 'clone' }
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  await act(async () => { await play() })
  assert.equal(calls.filter(({ op }) => op === 'film-seen').at(-1).mediaId, 'film-2')
  draft.remake.douyin.production.stage = 'accepted'
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  assert.equal(row.root.findByType('video').props.onPlaying, undefined)
})

test('历史图文立即显示已经回填的封面，其他配图写回后原位更新', async () => {
  const { api, draft } = harness()
  draft.platform = 'xiaohongshu'
  draft.prefs = { pictures: { xiaohongshu: 2 } }
  draft.versions.xiaohongshu = [{ body: { body: '图文正文', pages: [{ heading: '第一页', text: '第一页的文字' }, { heading: '第二页' }, { heading: '备用' }] } }]
  draft.media = [{ platform: 'xiaohongshu', role: 'cover', path: '/media/first.png' },
    { platform: 'xiaohongshu', role: 'page', slot: 2, path: '/media/outside-count.png' }]

  await act(async () => { row = create(openStage({ api, owner: draft, sessionId: 'old-note' })) })
  const path = () => new URL(row.root.findByProps({ 'data-testid': 'preview-final-image' }).props.src).searchParams.get('path')
  assert.equal(path(), '/media/first.png')
  assert.equal(row.root.findAllByProps({ 'aria-label': '下一张' }).length, 0)
  assert.match(visibleCopy(row), /图文正文/)
  assert.match(visibleCopy(row), /第一页的文字/)

  draft.media.unshift({ platform: 'xiaohongshu', role: 'page', slot: 1, path: '/media/second.png' })
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  assert.equal(path(), '/media/first.png')
  const prints = row.root.findByProps({ 'aria-label': '成稿画面' }).findAllByType('button')
  assert.equal(prints.length, 2)
  await act(async () => prints[1].props.onClick())
  assert.equal(path(), '/media/second.png')
  await act(async () => prints[0].props.onClick())
  await act(async () => row.root.findByProps({ 'aria-label': '下一张' }).props.onClick())
  assert.equal(path(), '/media/second.png')
  assert.equal(row.root.findByProps({ 'aria-label': '下一张' }).props.disabled, true)
  assert.match(visibleCopy(row), /图文正文/)
})

test('复刻视频成片前显示实际回填镜头图，补图保持当前镜头，成片回写后优先播放成片', async () => {
  const { api, draft } = harness()
  draft.kinds.douyin.way = 'clone'
  draft.plans = { douyin: { shots: ['upload', 'upload', 'image', 'code', 'upload'].map(source => ({ source })) } }
  draft.remake = { douyin: { audio: { narration: { file: '/voice-workbench/ready.wav' } } } }
  draft.media = [
    { platform: 'douyin', role: 'asset', slot: 2, path: '/media/third.webp', mime: 'image/webp' },
    { platform: 'douyin', role: 'asset', slot: 0, path: '/media/first.jpg', mime: 'image/jpeg' },
    { platform: 'douyin', role: 'asset', slot: 3, path: '/media/old-code.jpg', mime: 'image/jpeg' },
    { platform: 'douyin', role: 'asset', slot: 4, path: '/media/recorded.mov', mime: 'video/quicktime' },
    { platform: 'douyin', role: 'spare', slot: 1, path: '/media/spare.jpg' },
    { platform: 'xiaohongshu', role: 'asset', slot: 1, path: '/media/other-platform.jpg' },
  ]
  const stage = openStage({ api, owner: draft, sessionId: 'original-remake' })
  await act(async () => { row = create(stage) })
  const image = () => row.root.findByProps({ 'data-testid': 'preview-final-image' }).props
  const next = () => row.root.findByProps({ 'aria-label': '下一张' }).props
  assert.equal(new URL(image().src).searchParams.get('path'), '/media/first.jpg')
  assert.equal(image().alt, '第 1 镜')
  assert.equal(row.root.findAllByType('audio').length, 1)
  await act(async () => next().onClick())
  assert.equal(image().alt, '第 3 镜')
  assert.equal(next().disabled, true)

  draft.media.push({ platform: 'douyin', role: 'asset', slot: 1, path: '/media/new.jpg' })
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  assert.equal(image().alt, '第 3 镜')
  assert.doesNotMatch(JSON.stringify(row.toJSON()), /old-code|recorded|spare|other-platform/)

  await act(async () => row.update(openStage({ api, owner: { id: 'unrelated', kind: 'desk' }, sessionId: 'other' })))
  assert.equal(row.root.findAllByType('img').length, 0)
  await act(async () => row.update(stage))
  assert.equal(image().alt, '第 1 镜')
  draft.videos['douyin:clone'] = { path: '/media/final.mp4', way: 'clone' }
  await act(async () => events.dispatchEvent(new Event('dsh:media-desk:changed')))
  assert.equal(previewPath(row), '/media/final.mp4')
  assert.equal(row.root.findAllByType('img').length, 0)
})

test('长文回显最新正文和配图，旧版已确认也不覆盖新文案', async () => {
  const { api, draft } = harness()
  draft.platform = 'wechat'
  const confirmed = { at: '2026-11-19T10:00:00.000Z', words: 10, body: { markdown: '旧的确认正文。' } }
  draft.finals = { wechat: { version: versionMark(confirmed) } }
  draft.versions.wechat = [confirmed, { body: { markdown: '## 段落\n\n新写的长文正文。\n\n![手动定位](media:manual)' } }]
  draft.current.wechat = 1
  draft.media = [
    { platform: 'wechat', role: 'cover', id: 'cover', mime: 'image/png', path: '/media/cover.png' },
    { platform: 'wechat', role: 'inline', id: 'diagram-b', slot: 2, mime: 'image/png', path: '/media/diagram-b.png' },
    { platform: 'wechat', role: 'inline', id: 'manual', slot: 1, mime: 'image/png', path: '/media/manual.png' },
    { platform: 'wechat', role: 'inline', id: 'diagram-a', slot: 0, mime: 'image/png', path: '/media/diagram-a.png' },
  ]

  await act(async () => { row = create(openStage({ api, owner: draft, sessionId: 'article' })) })
  const html = row.root.find((node) => node.type === 'div' && node.props.dangerouslySetInnerHTML).props.dangerouslySetInnerHTML.__html
  assert.match(html, /新写的长文正文/)
  assert.doesNotMatch(html, /旧的确认正文/)
  const sources = [...html.matchAll(/<img src="([^"]+)"/g)].map(([, src]) => new URL(src).searchParams.get('path'))
  assert.deepEqual(sources, ['/media/diagram-a.png', '/media/diagram-b.png', '/media/manual.png'])
  assert.equal(new URL(row.root.findByType('img').props.src).searchParams.get('path'), '/media/cover.png')
})
