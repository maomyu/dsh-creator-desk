/**
 * 外壳的两条界面要求：
 *
 * 1. 打开工作台先落在「选题箱」，而且工作台首页的列表页（本周 / 选题箱 / 排期 / 复盘）
 *    永远只摆画布本身——不摆原生对话、输入框和中间那条分割条。
 *    对话只跟着具体的东西走：点开某篇稿子、某场拆解，或刚点「新对话」，才是「对话 + 画布」两栏。
 *    之前是「点过一次对话就一直摊开」，点排期、复盘也把对话带出来，才让成稿和对话对不上。
 * 2. 页面条只在顶部外壳那一条：画布里不再重复「本周 / 选题 / 排期 / 复盘」，
 *    但成稿页自己的次级页签（成稿 / 文件 / 原件）还在、仍然可点。
 */
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { DESK_PAGES, DESK_PAGE_LABELS, DESK_START_PAGE, deskPages, paneMode } from '../src/pane-mode.js'
import { pageLabelFor, stageButtonLabel } from '../src/desk-nav.js'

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
  versions: { xiaohongshu: [{ at: '2026-11-19T09:00:00.000Z', note: '', words: 612, by: 'user', body: { title: '下班后 30 秒复习法', body: '正文', pages: [{ heading: '第一页', text: 'A' }] } }] },
  current: { xiaohongshu: 0 },
  media: [], plans: {}, refs: {}, finals: {},
}

const overview = {
  ideas: [{ id: 'i1', text: '冷萃咖啡', status: 'open', kind: 'note', createdAt: '2026-11-18T00:00:00.000Z' }],
  drafts: [{ id: 'd1', title: '下班后 30 秒复习法', hasVersion: true, ready: [] }],
  studies: [],
  schedule: [],
  works: [], rules: [], sessions: {}, assistantId: 'a1',
}

/** 挂着的画布：用例中途失败也要收掉，不然轮询定时器把进程吊住。 */
const live = new Set()
afterEach(async () => {
  for (const row of live) {
    try { await act(async () => row.unmount()) } catch {}
    live.delete(row)
  }
})

let seq = 0
async function mount({ kind = 'desk', page = 'write' } = {}) {
  const owner = kind === 'desk'
    ? { id: `home-${++seq}`, kind: 'desk', title: '选题箱' }
    : { id: 'd1', kind: 'draft', title: '下班后 30 秒复习法' }
  const calls = [], tabs = []
  const api = async (input) => {
    calls.push(input)
    if (input.op === 'overview') return overview
    if (input.op === 'draft') return { ...draft, id: input.id }
    if (input.op === 'week') return { date: '', waiting: [], running: [], ideas: [], days: [] }
    return {}
  }
  const props = {
    api, owner, page, onPage: () => {}, onTab: (key) => tabs.push(key),
    open: async () => {}, suggest: async () => {}, dock: null,
  }
  let row
  await act(async () => { row = create(h(DeskStage, props)) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  live.add(row)
  return { row, props, calls, tabs }
}

const tabIds = (row) => row.root
  .findAll((n) => typeof n.props?.['data-testid'] === 'string' && n.props['data-testid'].startsWith('canvas-tab-'))
  .map((n) => n.props['data-testid'])

/** 画布此刻停在哪一页：从树里取唯一的 data-stage-tab，而不是拿查找条件回证自身。 */
function stageTabValue(row) {
  const values = row.root
    .findAll((n) => n.props && n.props['data-stage-tab'] !== undefined)
    .map((n) => n.props['data-stage-tab'])
  assert.equal(values.length, 1, '画布根节点只有一个，页面是它自己说的')
  return values[0]
}

/* ── 要求 1：默认落在选题箱；首页看列表默认全屏，但能放回对话 ──── */

test('打开工作台先落在「成稿」：选题箱是顶栏单独的一页', () => {
  assert.equal(DESK_START_PAGE, 'write')
  assert.deepEqual(DESK_PAGES, ['home', 'inbox', 'write', 'cal', 'review'], '顶栏五页，选题箱单独一页')
  const desk = { id: 'desk-1', kind: 'desk', title: '成稿' }
})

test('右栏页面条只有一份来源：deskPages() 和 DESK_PAGES 同一份 id、名字、顺序', async () => {
  const pages = deskPages({ write: 3, cal: 1 })
  assert.deepEqual(pages.map((p) => p.id), DESK_PAGES)
  assert.deepEqual(pages.map((p) => p.label), DESK_PAGES.map((id) => DESK_PAGE_LABELS[id]))
  assert.deepEqual(pages.map((p) => p.count), [0, 0, 0, 1, 0], '成稿预览不显示全局计数')
  const client = await readFile(new URL('../src/client.jsx', import.meta.url), 'utf8')
  assert.match(client, /pages: deskPages,/, 'client 的 config.pages 就用这份')
  assert.doesNotMatch(client, /\['inbox', '选题箱'\]/, '别再手抄一份五页表')
})

test('刷新时恢复对话，右栏从会话对应的成果开始', async () => {
  const client = await readFile(new URL('../src/client.jsx', import.meta.url), 'utf8')
  assert.match(client, /let deskPage = DESK_START_PAGE/, '初始页显示成稿')
  assert.match(client, /const lastChatKey = 'dsh-creator-desk:last-chat'/, '记录上一次使用的会话')
  assert.doesNotMatch(client, /localStorage[^\n]*deskPage/, '视图选择保留在当前页面')
  const desk = { id: 'desk-1', kind: 'desk', title: '选题箱' }
  // 同一 owner 重挂两次：默认页和全屏判定都按同一份纯函数来，没有第二次才出现的状态。
  for (let i = 0; i < 2; i++) {
    assert.equal(paneMode(desk, DESK_START_PAGE), 'stage')
  }
})

test('成果始终挂载，目录与对话共用右侧并保留原生会话、附件输入及技能菜单', async () => {
  const client = await readFile(new URL('../src/client.jsx', import.meta.url), 'utf8')
  const table = await readFile(new URL('../src/tabletop/DeskTable.jsx', import.meta.url), 'utf8')
  assert.match(client, /chat=\{<div className="md-native-chat">\{children\}/)
  assert.match(client, /<WorkbenchComposer frame=\{frame\}/)
  assert.match(client, /<WorkbenchSlash frame=\{frame\}/)
  assert.match(table, /key: 'native-chat'/)
  assert.match(table, /\{liveChat\}\{extras\}/, '切换只调整可见性，原生输入一直挂载')
  assert.match(table, /hidden: !chatting/)
  assert.match(table, /className="rt-canvas" ref=\{canvas\}>\{result\}/, '切换对话和目录时成果持续可见')
  assert.doesNotMatch(table, /对话手记|rt-grip/)
})
test('点页面条只翻画布：不换会话、也不自动打开最近那一篇', async () => {
  const client = (await readFile(new URL('../src/client.jsx', import.meta.url), 'utf8')).replace(/\s+/g, ' ')
  assert.match(client, /const showPage = \(id\) => \{/, '同步函数：只改页面')
  assert.doesNotMatch(client, /op: ?'week-open', page/, '不再按页开会话')
  assert.doesNotMatch(client, /const target = recent\.find/, '不再挑「最近改过的一篇」自动打开')
  assert.doesNotMatch(client, /if \(current\?\.kind === 'draft'\) \{/, '不再按对象分支换会话')
  const table = await readFile(new URL('../src/tabletop/DeskTable.jsx', import.meta.url), 'utf8')
  assert.match(table, /aria-label="工作台页面"/, '挂绳上方是唯一的业务页面导航')
})

test('从别的工作台切回来：打开上次使用的对话', async () => {
  const client = (await readFile(new URL('../src/client.jsx', import.meta.url), 'utf8')).replace(/\s+/g, ' ')
  assert.match(client, /await openConversation\(last, stillHere\)/, '回到上次使用的实际会话，切走后不再抢占页面')
  assert.match(client, /await openNewChat\('week-open', stillHere\)/, '首次进入即可开始对话')
})

/* ── 要求 2：页面条只留顶部那一条 ─────────────────────────────── */

test('选题箱是单独的一页：打开就摆选题，不跟在成稿页里', async () => {
  const { row } = await mount({ page: 'inbox' })
  assert.equal(stageTabValue(row), 'topics')
  assert.equal(tabIds(row).length, 0, '选题箱页上不挂成稿页的次级页签')
  assert.match(text(row), /冷萃咖啡/, '选题箱的内容照常摆')
})

test('顶部那一条的四个页面都能把画布切过去', async () => {
  const { row, props, tabs } = await mount({ page: 'write' })
  const pageTab = { home: 'week', inbox: 'topics', write: 'doc', cal: 'schedule', review: 'review' }
  for (const [page, tab] of Object.entries(pageTab)) {
    await act(async () => { row.update(h(DeskStage, { ...props, page })) })
    assert.equal(stageTabValue(row), tab, `点「${page}」画布翻到 ${tab}`)
  }
})

test('窄屏第二个按钮：真实拼装（paneMode + 页面表 + 画布页签）不丢名字', () => {
  const pages = deskPages({})
  const desk = { id: 'desk-1', kind: 'desk' }
  for (const page of DESK_PAGES) {
    const mode = paneMode(desk, page)
    const pageLabel = pageLabelFor({ owner: desk, page, pages })
    const label = stageButtonLabel({ mode, canvasTab: '', pageLabel })
    assert.equal(label, DESK_PAGE_LABELS[page], `顶栏停在「${page}」时按钮写「${DESK_PAGE_LABELS[page]}」`)
  }
  assert.equal(pageLabelFor({ owner: { id: 'd1', kind: 'draft' }, page: '', pages }), '成稿', '稿子是两栏，写「成稿」')
  assert.equal(stageButtonLabel({ mode: 'stage', canvasTab: 'doc', pageLabel: '成稿' }), '成稿')
  assert.equal(stageButtonLabel({ mode: 'stage' }), '选题箱', '什么都不给时落到默认的选题箱')
  assert.equal(stageButtonLabel({ mode: 'study', canvasTab: 'doc', pageLabel: '选题箱' }), '拆解', '拆解页照旧写拆解')
})

test('页面条只翻画布：不随会话里记的页走', async () => {
  const strip = (value) => value.replace(/\s+/g, ' ')
  const client = strip(await readFile(new URL('../src/client.jsx', import.meta.url), 'utf8'))
  assert.match(client, /page: \(\) => deskPage/, '页面条停在哪一页由 deskPage 决定')
  assert.match(client, /const page = config\.page\(owner\)/, '画布按页面条这一页画')
  assert.doesNotMatch(client, /owner\.page \|\| deskPage/, '不再有「会话记的页」压过这一说')
  assert.match(client, /deskPage = r\.owner\.kind === 'study' \? 'study'/, '拆解会话先展示拆解')
})
