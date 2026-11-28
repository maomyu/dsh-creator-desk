/**
 * 「本周」是画布上真的一页：读宿主的 week，今天要发几篇 / 配音中 / 出图 N/M / 该贴数据都按真实计数写；
 * 画布同时给回执定位留了 data-wb-object / data-part，顶栏点已高亮的那页也走这里翻页签。
 */
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      export { DeskStage } from './stage/DeskStage.jsx'
      export { STAGE_TABS } from './desk-nav.js'
      export { weekCount } from './week.jsx'
    `,
  },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react', 'react-dom'], loader: { '.css': 'text' },
  jsx: 'automatic', jsxImportSource: 'react',
  alias: { 'react/jsx-runtime': fileURLToPath(new URL('../src/stage/jsx-runtime.js', import.meta.url)) },
})
const module = { exports: {} }
const stubbed = (id) => (id === 'react-dom' ? { createPortal: (node) => node } : require(id))
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module, module.exports, stubbed)
const { DeskStage, weekCount } = module.exports
const h = React.createElement

globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
globalThis.document ??= {}
document.visibilityState ??= 'visible'
document.addEventListener ??= () => {}
document.removeEventListener ??= () => {}
globalThis.window ??= globalThis
window.setInterval ??= setInterval
window.clearInterval ??= clearInterval
window.setTimeout ??= setTimeout
window.clearTimeout ??= clearTimeout
globalThis.navigator ??= { clipboard: { writeText: async () => {} } }

/** 真的事件表：DeskStage 靠 window 上的自定义事件翻页签，这里要能转发。 */
const listeners = new Map()
window.addEventListener = (type, fn) => { const set = listeners.get(type) || new Set(); set.add(fn); listeners.set(type, set) }
window.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn) }
const fire = (type, detail) => { for (const fn of [...(listeners.get(type) || [])]) fn({ type, detail }) }

const draft = {
  id: 'd1', kind: 'draft', title: '下班后 30 秒复习法', platform: 'xiaohongshu', updatedAt: '2026-11-19T10:00:00Z',
  kinds: { xiaohongshu: { form: 'note' } },
  versions: { xiaohongshu: [{ at: '2026-11-19T09:00:00.000Z', note: '先把五页立住', words: 612, by: 'user', body: { title: '下班后 30 秒复习法', body: '正文', pages: [{ heading: '第一页', text: 'A' }] } }] },
  current: { xiaohongshu: 0 },
  media: [], plans: {}, refs: {}, finals: {},
}

const week = {
  date: '11 月 22 日 周六',
  waiting: [
    { type: 'calendar', text: '《公基》今天 20:00 发小红书', note: '只提醒，不代发', action: '打开发布包', prompt: '查看《公基》的小红书发布包' },
    { type: 'review', text: '《复习法》发了 3 天', note: '贴一下数据，我来复盘', action: '贴数据', prompt: '为《复习法》录入复盘数据：' },
  ],
  running: [
    { type: 'image', text: '《复习法》出图 1 / 4', note: '在生图工作台后台跑，好了会说', done: 1, total: 4 },
    { type: 'voice', text: '《口播》配音中…', note: '声音工作台' },
  ],
  ideas: [],
  days: [],
}

const overview = {
  ideas: [],
  drafts: [{ id: 'd1', title: '下班后 30 秒复习法', hasVersion: true, ready: [] }],
  studies: [], schedule: [], works: [], rules: [], sessions: {}, assistantId: 'a1',
}

const live = new Set()
afterEach(async () => {
  for (const row of live) { try { await act(async () => row.unmount()) } catch {} ; live.delete(row) }
})

let seq = 0
async function mount({ page = 'home', owner = null, tabs = [], data = overview } = {}) {
  const calls = [], opened = [], said = [], pages = []
  const api = async (input) => {
    calls.push(input)
    if (input.op === 'overview') return data
    if (input.op === 'draft') return { ...draft, id: input.id }
    if (input.op === 'week') return week
    if (input.op === 'draft-stems') return { stems: [] }
    return {}
  }
  let row
  const props = {
    api,
    owner: owner || { id: `home-${++seq}`, kind: 'desk', title: '本周' },
    page,
    onPage: (id) => pages.push(id),
    onTab: (key) => tabs.push(key),
    open: async (id) => opened.push(id),
    suggest: async (t) => said.push(t),
    onDoc: () => {},
    dock: null,
  }
  await act(async () => { row = create(h(DeskStage, props)) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  live.add(row)
  // 顶栏那条页面条点了某一页：画布跟着翻过去。
  return { row, calls, opened, said, tabs, pages, showPage: async (id) => { await act(async () => { row.update(h(DeskStage, { ...props, page: id })) }) } }
}

/** 把 react-test-renderer 的 JSON 树拍平成纯文本，好断言一句话不被标签拆开。 */
const plain = (node) => node == null ? ''
  : Array.isArray(node) ? node.map(plain).join('')
    : typeof node === 'string' || typeof node === 'number' ? String(node)
      : node.props?.children !== undefined ? plain(node.props.children) : plain(node.children)
const flat = (row) => plain(row.toJSON())
const stageTab = (row) => row.root.findAll((n) => n.props && n.props['data-stage-tab'] !== undefined)[0]
const stagePart = (row) => row.root.findAll((n) => n.props?.className === 'stage-page')[0]?.props['data-part']

test('page=home 渲染的是「本周」页，不是成稿页', async () => {
  const { row } = await mount({ page: 'home' })
  assert.equal(stageTab(row).props['data-stage-tab'], 'week')
  assert.equal(row.root.findByProps({ 'aria-label': '本周' }).type, 'article')
  assert.match(flat(row), /11 月 22 日 周六/)
  assert.doesNotMatch(flat(row), /下班后 30 秒复习法/)
  await act(async () => row.unmount())
})

test('本周页的数字来自真实数据：今天要发、配音中、出图 N/M、该贴数据', async () => {
  const { row } = await mount({ page: 'home' })
  const summary = row.root.findByProps({ className: 'md-week-summary' })
  const line = plain(summary.props.children)
  assert.match(line, /今天要发 1 篇/, '今天只有一条排期到点')
  assert.match(line, /出图 1 \/ 4/, '出图是后台任务加起来的那一份')
  assert.match(line, /配音中 1 个/)
  assert.match(line, /1 篇该贴数据/, '发满三天的作品提醒贴数据')
  assert.equal(weekCount.get(), 2, '等你处理两件：今天要发 + 该贴数据')
  await act(async () => row.unmount())
})


const emptyDesk = { ...overview, drafts: [] }

