import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      export { default as Topics } from './stage/magazine/Topics'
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
const { Topics } = module.exports
const h = React.createElement

globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
globalThis.document ??= {}
document.visibilityState ??= 'visible'
globalThis.window ??= globalThis
window.setInterval ??= setInterval
window.clearInterval ??= clearInterval
window.setTimeout ??= setTimeout
window.clearTimeout ??= clearTimeout
globalThis.navigator ??= { clipboard: { writeText: async () => {} } }

const collect = (node) => {
  if (node == null) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(collect).join('')
  return collect(node.children)
}
const text = (row) => collect(row.toJSON())
const all = (row, testid) => row.root.findAll((n) => n.props && n.props['data-testid'] === testid)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const live = new Set()
afterEach(async () => {
  for (const row of live) {
    try { await act(async () => row.unmount()) } catch {}
    live.delete(row)
  }
})

async function render(element) {
  let row
  await act(async () => { row = create(element) })
  live.add(row)
  return row
}

/* ── 选题箱「记下」 ─────────────────────────────────────────────── */

test('选题箱：记上了才清空输入框', async () => {
  const captured = []
  const row = await render(h(Topics, {
    state: { topics: [] },
    actions: { onCapture: async (text) => { captured.push(text) } },
  }))
  const input = all(row, 'topic-capture')[0]
  await act(async () => { input.props.onChange({ target: { value: '通勤路上的四十分钟' } }) })
  const form = row.root.findAll((n) => n.type === 'form')[0]
  await act(async () => { form.props.onSubmit({ preventDefault() {} }) })
  await act(async () => { await sleep(0) })

  assert.deepEqual(captured, ['通勤路上的四十分钟'])
  assert.equal(all(row, 'topic-capture')[0].props.value, '', '存上了才清空')
  assert.match(text(row), /记下了/)
})

test('选题箱：没记上就留着原话，并说清为什么', async () => {
  const row = await render(h(Topics, {
    state: { topics: [] },
    actions: { onCapture: async () => { throw new Error('存储写不进去') } },
  }))
  const input = all(row, 'topic-capture')[0]
  await act(async () => { input.props.onChange({ target: { value: '别丢的一句' } }) })
  const form = row.root.findAll((n) => n.type === 'form')[0]
  await act(async () => { form.props.onSubmit({ preventDefault() {} }) })
  await act(async () => { await sleep(0) })

  assert.equal(all(row, 'topic-capture')[0].props.value, '别丢的一句', '失败时原文还在')
  assert.match(text(row), /没记上/)
  assert.match(text(row), /存储写不进去/)
  assert.doesNotMatch(text(row), /记下了/)
})

/* ── 空选题箱 ───────────────────────────────────────────────────── */

test('空选题箱：读取失败、分类为空、这一分类本来就没有，文案不一样', async () => {
  const failed = await render(h(Topics, { state: { topics: [], error: '连接中断，请稍后再试。' } }))
  assert.match(text(failed), /选题箱没打开：连接中断/)
  assert.equal(all(failed, 'topics-empty-retry').length, 1, '给一次重读的机会')

  const radar = await render(h(Topics, { state: { topics: [], filter: 'radar' } }))
  assert.match(text(radar), /还没有从样本整理出的选题。可以在对话里找样本/)
  const idea = await render(h(Topics, { state: { topics: [], filter: 'idea' } }))
  assert.match(text(idea), /还没记下灵感/)
  assert.equal(all(idea, 'topics-empty-radar').length, 0, '灵感这一类不显示找样本入口')
})

test('空选题箱：「在对话里找样本」调用当前工作台的动作', async () => {
  let went = 0
  const row = await render(h(Topics, {
    state: { topics: [], filter: 'radar' },
    actions: { onRadar: () => { went += 1 } },
  }))
  await act(async () => { all(row, 'topics-empty-radar')[0].props.onClick() })
  assert.equal(went, 1)
})

/* ── 样式：顶栏页签与排期窄栏 ─────────────────────────────────── */

const css = await readFile(new URL('../src/shell/prototype.css', import.meta.url), 'utf8')
const bench = await readFile(new URL('../src/stage/styles/bench.css', import.meta.url), 'utf8')
const scheduleSrc = await readFile(new URL('../src/stage/magazine/Schedule.tsx', import.meta.url), 'utf8')

test('顶栏页面条不静默裁掉最右页签：能横向滚', () => {
  const rule = css.match(/\.wb-header \.wb-pages \{[^}]*\}/)
  assert.ok(rule, '页面条的规则还在')
  assert.doesNotMatch(rule[0], /overflow:\s*hidden/, '不能再一刀切裁掉')
  assert.match(rule[0], /overflow-x:\s*auto/)
})

test('排期：约 620px 以下按天竖排，不把七列挤成一条缝', () => {
  assert.match(scheduleSrc, /schedule-week-grid/)
  assert.match(bench, /@container \(max-width:\s*620px\)/)
  assert.match(bench, /\.stage-scope \.schedule-week-grid \{\s*grid-template-columns:\s*minmax\(0, 1fr\);/)
})

/* ── 选题卡：回车与焦点环 ─────────────────────────────────────── */

const topics = [
  { id: 't1', title: '一张卡', note: '说明', source: 'idea', at: '周一' },
]

test('选题卡：焦点在卡片里的按钮上时，回车是按钮自己的事', async () => {
  const asked = []
  const row = await render(h(Topics, { state: { topics }, actions: { onAsk: (t) => asked.push(t.id) } }))
  const card = all(row, 'topic-card')[0]
  const button = {}
  await act(async () => { card.props.onKeyDown({ key: 'Enter', target: button, currentTarget: card, preventDefault() {} }) })
  assert.deepEqual(asked, [], '按钮上的回车不抢成点卡片')

  await act(async () => { card.props.onKeyDown({ key: 'Enter', target: card, currentTarget: card, preventDefault() {} }) })
  assert.deepEqual(asked, ['t1'], '卡片自己聚焦时回车才点它')
})

test('选题卡：焦点环没有被抹掉', async () => {
  const row = await render(h(Topics, { state: { topics }, actions: {} }))
  const card = all(row, 'topic-card')[0]
  assert.match(card.props.className, /focus-visible:border-\[var\(--stage-c-accent\)\]/)
  for (const id of ['topic-breakdown', 'topic-write']) {
    const button = all(row, id)[0]
    assert.doesNotMatch(button.props.className, /focus-visible:outline-none/)
    assert.match(button.props.className, /focus-visible:outline-accent/)
  }
})
