/**
 * 画布本体：页签、每一页的数据、以及动作有没有真的走到宿主接口。
 */
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { weekStartOf } from '../src/stage/desk-model.js'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `export { DeskStage } from './stage/DeskStage.jsx'`,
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
const h = React.createElement

globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
globalThis.document ??= {}
document.visibilityState ??= 'visible'
document.addEventListener ??= () => {}
document.removeEventListener ??= () => {}
globalThis.window ??= globalThis
window.setInterval ??= setInterval
window.clearInterval ??= clearInterval
window.addEventListener ??= () => {}
window.removeEventListener ??= () => {}
globalThis.navigator ??= { clipboard: { writeText: async () => {} } }

const text = (node) => JSON.stringify(node.toJSON())

const draft = {
  id: 'd1', kind: 'draft', title: '下班后 30 秒复习法', platform: 'xiaohongshu', updatedAt: '2026-11-19T10:00:00Z',
  kinds: { xiaohongshu: { form: 'note' } },
  versions: { xiaohongshu: [{ at: '2026-11-19T09:00:00.000Z', note: '先把五页立住', words: 612, by: 'user', body: { title: '下班后 30 秒复习法', body: '正文', pages: [{ heading: '第一页', text: 'A' }] } }] },
  current: { xiaohongshu: 0 },
  media: [], plans: {}, refs: {}, finals: {},
}

const overview = {
  ideas: [
    { id: 'i1', text: '冷萃咖啡', status: 'open', kind: 'note', link: 'https://example.com/a?x=1', createdAt: '2026-11-18T00:00:00.000Z' },
  ],
  drafts: [{ id: 'd1', title: '下班后 30 秒复习法', hasVersion: true, ready: [] }],
  studies: [],
  // 跟着本周的周一算：写死某一周会让这条用例在每个周一变红。
  schedule: [{ id: 's1', draftId: 'd1', platform: 'xiaohongshu', at: `${weekStartOf(new Date())}T20:30:00`, status: 'planned', title: '复习法这一篇' }],
  works: [], rules: [], sessions: {}, assistantId: 'a1',
}

/** 挂载着的画布：某条用例中途失败时也要收掉，不然轮询定时器会把进程吊住。 */
const live = new Set()
afterEach(async () => {
  for (const row of live) {
    try { await act(async () => row.unmount()) } catch {}
    live.delete(row)
  }
})

let seq = 0
async function mount({ ownerId = `d${++seq}`, kind = 'draft', page = 'write', focusPart = null, drafts = overview.drafts, ideas = overview.ideas, studies = overview.studies, schedule = overview.schedule, week = null } = {}) {
  const owner = kind === 'desk' ? { id: ownerId, kind: 'desk', title: '本周' } : { id: ownerId, kind: 'draft', title: '下班后 30 秒复习法' }
  const calls = [], said = [], opened = [], docs = []
  const api = async (input) => {
    calls.push(input)
    if (input.op === 'overview') return { ...overview, ideas, studies, drafts, schedule }
    if (input.op === 'draft') return { ...draft, id: input.id }
    if (input.op === 'week') return week || { date: '', waiting: [], running: [], ideas: [], days: [] }
    if (input.op === 'idea-add') return { id: 'i2' }
    if (input.op === 'draft-open') return { id: 'd9' }
    return {}
  }
  let row
  const props = {
    api, owner, page, focusPart,
    onPage: (id) => calls.push({ op: 'page', id }),
    open: async (id) => opened.push(id),
    suggest: async (t) => said.push(t),
    onDoc: (doc) => docs.push(doc.id),
    dock: null,
  }
  await act(async () => { row = create(h(DeskStage, props)) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  live.add(row)
  return {
    row, calls, said, opened, docs, id: ownerId,
    // 顶栏那条页面条点了某一页：画布跟着翻过去（画布里已经没有重复的页面条）。
    showPage: async (id) => { await act(async () => { row.update(h(DeskStage, { ...props, page: id })) }) },
  }
}


/** 画布此刻停在哪一页：从树里取唯一的 data-stage-tab，而不是拿查找条件回证自身。 */
const stageTabValue = (row) => {
  const values = row.root.findAll((n) => n.props && n.props['data-stage-tab'] !== undefined).map((n) => n.props['data-stage-tab'])
  assert.equal(values.length, 1, '画布根节点只有一个')
  return values[0]
}

test('成稿页：读的是宿主里的这一篇稿子，图片未生成时仍显示已保存的文案', async () => {
  const { row, calls, docs, id } = await mount()
  assert.ok(calls.some((c) => c.op === 'draft' && c.id === id), '读了这一篇稿子')
  assert.equal(calls.some((c) => c.op === 'overview'), false, '已绑定的成稿只读当前作品')
  assert.deepEqual(docs, [id], '读到的稿子交给外面，顶栏的标题跟着换')
  assert.match(text(row), /正文/)
  assert.match(text(row), /第一页/)
  assert.equal(row.root.findAllByProps({ 'data-testid': 'preview-copy' }).length, 1)
  assert.equal(stageTabValue(row), 'doc', '画布停在成稿')
  await act(async () => row.unmount())
})

test('点顶栏「选题箱」翻到选题页：总览里的灵感原样摆出来', async () => {
  const { row, showPage } = await mount({ kind: 'desk', page: 'home' })
  await showPage('inbox')
  assert.match(text(row), /冷萃咖啡/)
  assert.equal(stageTabValue(row), 'topics', '画布停在选题箱')
  await act(async () => row.unmount())
})

test('选题页：写一句回车就进选题箱，不经过模型', async () => {
  const { row, calls } = await mount({ kind: 'desk', page: 'inbox' })
  const input = row.root.find((n) => n.props['data-testid'] === 'topic-capture')
  await act(async () => { input.props.onChange({ target: { value: '通勤 10 分钟背单词' } }) })
  const form = row.root.find((n) => n.type === 'form')
  await act(async () => { await form.props.onSubmit({ preventDefault() {} }) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  assert.ok(calls.some((c) => c.op === 'idea-add' && c.text === '通勤 10 分钟背单词'), '记进了选题箱')
  await act(async () => row.unmount())
})

test('选题页：「写这篇」打开稿子，走宿主的 draft-open', async () => {
  const { row, calls, opened } = await mount({ kind: 'desk', page: 'inbox' })
  const write = row.root.find((n) => n.props['data-testid'] === 'topic-write')
  await act(async () => { await write.props.onClick({ stopPropagation() {} }) })
  assert.ok(calls.some((c) => c.op === 'draft-open' && c.ideaId === 'i1'))
  assert.deepEqual(opened, ['d9'])
  await act(async () => row.unmount())
})

test('排期页：这一周已经排进去的篇目在周历上', async () => {
  const { row, showPage } = await mount({ kind: 'desk', page: 'home' })
  await showPage('cal')
  assert.match(text(row), /复习法这一篇/)
  assert.match(text(row), /20:30/)
  await act(async () => row.unmount())
})

test('排期页：到点的卡点「已发了」就写宿主 published，成功后重读', async () => {
  const at = `${weekStartOf(new Date())}T00:00:01`
  const { row, calls } = await mount({
    page: 'cal',
    schedule: [{ id: 'due-1', draftId: 'd1', platform: 'xiaohongshu', at, status: 'planned', title: '到点的一篇' }],
  })
  const button = row.root.findAll((n) => n.props && n.props['data-testid'] === 'schedule-published-due-1')[0]
  assert.ok(button, '到点的卡有「已发了」')
  const before = calls.filter((c) => c.op === 'overview').length
  await act(async () => { await button.props.onClick({ stopPropagation() {} }) })
  assert.ok(calls.some((c) => c.op === 'published' && c.id === 'due-1'), '宿主真正的那条 op：published + id')
  assert.ok(calls.filter((c) => c.op === 'overview').length > before, '标完重读，状态从宿主回来')
  await act(async () => row.unmount())
})

test('顶栏那一排换页时，画布跟着翻过去', async () => {
  const calls = []
  const api = async (input) => (input.op === 'overview' ? overview : input.op === 'draft' ? { ...draft, id: input.id } : {})
  let row
  const props = { api, owner: { id: `sync-${++seq}`, kind: 'desk', title: '本周' }, onPage: (id) => calls.push(id), open: async () => {}, suggest: async () => {} }
  await act(async () => { row = create(h(DeskStage, { ...props, page: 'home' })) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  live.add(row)
  assert.equal(stageTabValue(row), 'week', '「本周」是一页真的页面')
  await act(async () => { row.update(h(DeskStage, { ...props, page: 'cal' })) })
  assert.equal(stageTabValue(row), 'schedule', '顶栏点了排期')
  await act(async () => { row.update(h(DeskStage, { ...props, page: 'write' })) })
  assert.equal(stageTabValue(row), 'doc')
  await act(async () => row.unmount())
})

test('没有稿子时成稿页是一张卡：给下一步，不拿选题箱顶替', async () => {
  const { row } = await mount({ kind: 'desk', page: 'write', drafts: [] })
  const body = text(row)
  assert.equal(row.root.findAllByProps({ 'data-testid': 'doc-empty' }).length, 1)
  assert.doesNotMatch(body, /冷萃咖啡/, '选题箱只在它自己那一页')
  await act(async () => row.unmount())
})

test('选题箱是顶栏单独的一页：卡片打开那篇的对话', async () => {
  const { row, calls, opened } = await mount({ kind: 'desk', page: 'inbox' })
  assert.equal(stageTabValue(row), 'topics', '停在选题箱')
  const card = row.root.findAll((n) => n.props && n.props['data-testid'] === 'topic-write')[0]
  assert.ok(card, '选题箱里有「写这篇」')
  await act(async () => { await card.props.onClick({ stopPropagation() {} }) })
  assert.ok(calls.some((c) => c.op === 'draft-open'), '点卡去开稿（已有稿就接着，没有就新开）')
  assert.deepEqual(opened, ['d9'])
  await act(async () => row.unmount())
})


/** 选题页里的四个分类（待写 / 来自雷达 / 灵感 / 拆解） */
const topicTabs = (row) => row.root
  .find((node) => node.props.role === 'tablist' && node.props['aria-label'] === '选题分类')
  .findAll((node) => node.type === 'button' && node.props.role === 'tab')

test('选题页：已经动笔的卡点「写这篇」也走 draft-open 拿到的稿子', async () => {
  const { row, calls, opened } = await mount({ kind: 'desk', page: 'inbox', ideas: [{ id: 'idea-written', text: '已经在写的那篇', status: 'writing', kind: 'radar', createdAt: '2026-11-18T00:00:00.000Z' }] })
  await act(async () => topicTabs(row)[1].props.onClick())
  const write = row.root.find((n) => n.props['data-testid'] === 'topic-write')
  await act(async () => { await write.props.onClick({ stopPropagation() {} }) })
  assert.ok(calls.some((c) => c.op === 'draft-open' && c.ideaId === 'idea-written'), '先拿这条选题对应的稿子')
  assert.deepEqual(opened, ['d9'], '打开的是稿子，不是选题 id')
  assert.deepEqual(opened.filter((id) => id === 'idea-written'), [], '不把 idea id 当稿子 id 交出去')
  await act(async () => row.unmount())
})

/** 分类后面的那个计数 */
const topicCount = (tab) => tab.props.children[1].props.children

test('选题页：带 studyId 的卡算「拆解」，没有拆解时指向同一对话', async () => {
  const { row } = await mount({ kind: 'desk', page: 'inbox', ideas: [{ id: 'idea-study', text: '拆出来的选题', status: 'open', kind: 'radar', studyId: 'study-1', createdAt: '2026-11-18T00:00:00.000Z' }] })
  const tabs = topicTabs(row)
  assert.equal(topicCount(tabs[3]), 1, '拆解分类的计数不是 0')
  await act(async () => tabs[3].props.onClick())
  assert.match(text(row), /拆出来的选题/)
  const empty = await mount({ kind: 'desk', page: 'inbox', ideas: [] })
  await act(async () => topicTabs(empty.row)[3].props.onClick())
  assert.match(text(empty.row), /还没有拆解。可以在对话里挑一条样本来拆/)
  await act(async () => row.unmount())
  await act(async () => empty.row.unmount())
})

test('选题页：拆解记录本身也摆进「拆解」，不占「待写」', async () => {
  const { row, calls, opened } = await mount({ kind: 'desk', page: 'inbox', ideas: [], studies: [{ id: 'study-1', title: '一条 43 万赞的独居 vlog', breakdown: { hook: '前三秒把结论说完' }, createdAt: '2026-11-20T03:00:00.000Z', status: 'done' }] })
  assert.doesNotMatch(text(row), /独居 vlog/, '「待写」里不摆拆解本身')
  await act(async () => topicTabs(row)[3].props.onClick())
  assert.match(text(row), /一条 43 万赞的独居 vlog/)
  assert.match(text(row), /前三秒把结论说完/)
  const write = row.root.find((n) => n.props['data-testid'] === 'topic-write')
  await act(async () => { await write.props.onClick({ stopPropagation() {} }) })
  assert.deepEqual(opened, ['study-1'], '拆解卡打开的是那场拆解对话本身')
  assert.ok(!calls.some((c) => c.op === 'draft-open'), '不拿拆解 id 去当选题查')
  await act(async () => row.unmount())
})
