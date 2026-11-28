/**
 * 复盘页：外部（对话里）录了作品之后，页面自己再取一次总览，不用手动点；
 * 页面藏着时不轮询。趋势线只连有播放数的点，缺数据的地方断开；一条播放数都没录时，
 * 抬头写「还没有录入播放数」，不写「已录入 — 次播放」。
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
  stdin: { resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), contents: `export { DeskPages } from './client.jsx'` },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react', 'react-dom'], loader: { '.css': 'text', '.svg': 'dataurl', '.png': 'dataurl' },
})
const module = { exports: {} }
const stubbed = (id) => id === 'react-dom' ? { createPortal: (node) => node } : require(id)
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module, module.exports, stubbed)
const { DeskPages } = module.exports
const h = React.createElement
globalThis.matchMedia ??= () => ({ matches: false })
globalThis.document = Object.assign(new EventTarget(), {visibilityState:'visible'})
globalThis.window = Object.assign(new EventTarget(), {setTimeout, clearTimeout})

const worksOverview = (works) => ({
  ideas: [], drafts: [], studies: [], schedule: [], works, rules: [], sessions: {}, assistantId: 'a1',
})

/** 把 react-test-renderer 的 JSON 树拍平成纯文本。 */
const plain = (node) => node == null ? ''
  : Array.isArray(node) ? node.map(plain).join('')
    : typeof node === 'string' || typeof node === 'number' ? String(node)
      : node.props?.children !== undefined ? plain(node.props.children) : plain(node.children)
const flat = (row) => plain(row.toJSON())

const live = new Set()
afterEach(async () => {
  for (const row of live) { try { await act(async () => row.unmount()) } catch {} ; live.delete(row) }
  document.visibilityState = 'visible'
})

async function mountReview({ works = [], api, pollMs } = {}) {
  let current = works
  const calls = []
  const call = api || (async (input) => {
    calls.push(input)
    if (input.op === 'overview') return worksOverview(current)
    return {}
  })
  let row
  await act(async () => {
    row = create(h(DeskPages, {
      api: call, page: 'review', setPage: () => {}, openRadar: () => {}, open: async () => {}, suggest: async () => {},
      ...(pollMs ? { pollMs } : {}),
    }))
  })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  live.add(row)
  return { row, calls, setWorks: (next) => { current = next } }
}

test('一条播放数都没录：抬头写「还没有录入播放数」，不是「已录入 — 次播放」', async () => {
  const { row } = await mountReview({ works: [{ id: 'w1', title: '没贴数', platform: 'douyin', publishedAt: '2026-11-18', views: null }] })
  const copy = flat(row)
  assert.match(copy, /1 条作品，\s*还没有录入播放数/)
  assert.doesNotMatch(copy, /已录入\s*—\s*次播放/)
})

test('全 0 也是录过了：抬头写已录入 0 次播放', async () => {
  const { row } = await mountReview({ works: [{ id: 'w1', title: '零播放', platform: 'douyin', publishedAt: '2026-11-18', views: 0 }] })
  const copy = flat(row)
  assert.match(copy, /已录入\s*0\s*次播放/)
  assert.doesNotMatch(copy, /还没有录入播放数/)
})

test('趋势线只连有数据的点：中间缺一条就断开', async () => {
  const { row } = await mountReview({
    works: [
      { id: 'a', title: 'A', platform: 'douyin', publishedAt: '2026-11-15', views: 100 },
      { id: 'b', title: 'B', platform: 'douyin', publishedAt: '2026-11-16', views: null },
      { id: 'c', title: 'C', platform: 'douyin', publishedAt: '2026-11-17', views: 50 },
    ],
  })
  const line = row.root.findAll((n) => n.props?.className === 'md-l')[0]
  assert.ok(line, '画了趋势线')
  const d = line.props.d
  assert.equal((d.match(/M/g) || []).length, 2, '缺数据处另起一段')
  assert.equal((d.match(/L/g) || []).length, 0, '没有把缺的那条当 0 连起来')
  assert.equal(row.root.findAll((n) => n.props?.className === 'md-dot').length, 2, '有数据的点都画出来')
})

test('三条都有数据：一条连续的趋势线', async () => {
  const { row } = await mountReview({
    works: [
      { id: 'a', title: 'A', platform: 'douyin', publishedAt: '2026-11-15', views: 10 },
      { id: 'b', title: 'B', platform: 'douyin', publishedAt: '2026-11-16', views: 30 },
      { id: 'c', title: 'C', platform: 'douyin', publishedAt: '2026-11-17', views: 20 },
    ],
  })
  const d = row.root.findAll((n) => n.props?.className === 'md-l')[0].props.d
  assert.equal((d.match(/M/g) || []).length, 1)
  assert.equal((d.match(/L/g) || []).length, 2)
})

test('对话里录了作品：DeskPages 自己重新取数，页面跟着更新', async () => {
  let works = []
  const calls = []
  const api = async (input) => {
    calls.push(input)
    if (input.op === 'overview') return worksOverview(works)
    return {}
  }
  const { row } = await mountReview({ api, pollMs: 20 })
  const initialReads = calls.filter((c) => c.op === 'overview').length
  assert.ok(initialReads > 0, '挂载后已经取过总览')
  works = [{ id: 'w1', title: '对话里刚录的', platform: 'douyin', publishedAt: '2026-11-21', views: 120 }]
  await act(async () => { await new Promise((r) => setTimeout(r, 120)) })
  assert.ok(calls.filter((c) => c.op === 'overview').length > initialReads, '隔一会儿自己再取')
  assert.match(flat(row), /对话里刚录的/)
})

test('页面藏着时不轮询，回到前台再取', async () => {
  document.visibilityState = 'hidden'
  const calls = []
  const api = async (input) => {
    calls.push(input)
    if (input.op === 'overview') return worksOverview([])
    return {}
  }
  await mountReview({ api, pollMs: 15 })
  const before = calls.filter((c) => c.op === 'overview').length
  await act(async () => { await new Promise((r) => setTimeout(r, 90)) })
  assert.equal(calls.filter((c) => c.op === 'overview').length, before, '藏着的时候不动')
  document.visibilityState = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  await act(async () => { await new Promise((r) => setTimeout(r, 90)) })
  assert.ok(calls.filter((c) => c.op === 'overview').length > before, '回来了接着取')
})

test('写入规则期间已在途的旧复盘数据不回显，完成后立刻读取新数据', async () => {
  let reads = 0, release
  const result = adopted => ({...worksOverview([]),rules:[{id:'r',text:'一句规则',adopted}]})
  const api = async input => {
    if (input.op !== 'overview') return {}
    reads++
    if (reads === 2) return new Promise(resolve => { release = resolve })
    return result(reads > 2)
  }
  const {row} = await mountReview({api,pollMs:60_000})
  window.dispatchEvent(new Event('dsh:media-desk:changed'))
  const button = row.root.findByProps({'aria-pressed':false})
  let saved
  await act(async () => { saved = button.props.onClick(); await Promise.resolve() })
  assert.equal(reads, 2)
  await act(async () => { release({...result(false),rules:[{id:'r',text:'过期规则'}]}); await saved })
  assert.equal(reads, 3)
  assert.match(flat(row), /已写进风格/)
  assert.doesNotMatch(flat(row), /过期规则/)
})
