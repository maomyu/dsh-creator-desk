/**
 * 选题箱的 HeroUI 岛：打包了岛就用岛画，没打包就还是原来的选题箱。
 * 这里把岛换成一个替身，只测「什么时候用岛、递进去的是什么」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'

const require = createRequire(import.meta.url)
const compiled = buildSync({
  stdin: { resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), contents: `export { DeskStage } from './stage/DeskStage.jsx'` },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react', 'react-dom'], loader: { '.css': 'text' },
  jsx: 'automatic', jsxImportSource: 'react',
  alias: { 'react/jsx-runtime': fileURLToPath(new URL('../src/stage/jsx-runtime.js', import.meta.url)) },
})
const module = { exports: {} }
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module, module.exports, (id) => (id === 'react-dom' ? { createPortal: (node) => node } : require(id)))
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

const study = {
  id: 'study-1', title: '军队文职', used: 12, budget: 20, samples: 2, accounts: 1, platforms: ['douyin'],
}
const inbox = {
  topics: [{ id: 'i1', title: '冲刺班', source: 'idea' }],
  studies: [study],
  studyId: study.id,
  samples: [
    { id: 'e1', rank: 1, title: '公开招考', account: '央视新闻', platform: 'douyin', likes: 317025, multiple: 72, tags: ['超常'], day: '11-05' },
    { id: 'e2', rank: 2, title: '自己争气', account: '穗穗安', platform: 'douyin', likes: 97899, multiple: 5.6, tags: ['超常', '小号爆款'], day: '09-03', broken: true },
  ],
  accounts: [{ id: 'a1', name: '穗穗安', platform: 'douyin', samples: 1, hits: 1 }],
  keywords: ['军队文职 备考'],
  collect: { at: '11-17 14:04', platform: 'xiaohongshu', keyword: '军队文职 备考', count: 18, abnormal: 3, small: 0 },
  configured: true,
}

let row
const view = { mount() { return { update() {}, unmount() {} } }, version: 1 }

const apiEmpty = async (input) => {
  if (input.op === 'overview') return { ideas: [], drafts: [], studies: [], schedule: [], works: [], rules: [], sessions: {}, assistantId: 'a1' }
  if (input.op === 'inbox') return { state: inbox }
  return {}
}
const api = async (input) => {
  if (input.op === 'overview') return { ideas: [{ id: 'i1', text: '冲刺班', status: 'open' }], drafts: [], studies: [], schedule: [], works: [], rules: [], sessions: {}, assistantId: 'a1' }
  if (input.op === 'inbox') return { state: inbox }
  return {}
}

test('打包了岛：选题箱页走岛，原来的选题卡不再画（不重复两份）', async () => {
  window.__dshDeskIslandText = '/* 打包好的岛 */'
  window.__dshDeskIsland = view
  try {
    // 选题箱是顶栏单独的一页：这一页走岛。
    await act(async () => {
      row = create(h(DeskStage, { api: apiEmpty, owner: { id: 'a1', kind: 'desk', title: '选题箱' }, page: 'inbox', onPage: () => {}, suggest: async () => {}, open: async () => {}, dock: null }))
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    // 宿主环境（react-test-renderer）没有真 DOM，ref 是空的，岛本身挂不上；这里只认「选了岛这条路」。
    assert.equal(row.root.findAll((n) => n.props && n.props['data-testid'] === 'desk-island-inbox').length, 1, '给岛留了位置')
    assert.equal(row.root.findAll((n) => n.props && n.props['data-testid'] === 'topic-card').length, 0, '旧选题卡不再画')
  } finally {
    if (row) await act(async () => row.unmount())
    delete window.__dshDeskIslandText
    delete window.__dshDeskIsland
  }
})

test('没打包岛：还是原来的选题箱，不空着', async () => {
  delete window.__dshDeskIslandText
  delete window.__dshDeskIsland
  let node
  await act(async () => {
    node = create(h(DeskStage, { api, owner: { id: 'a1', kind: 'desk', title: '本周' }, page: 'inbox', onPage: () => {}, suggest: async () => {}, open: async () => {}, dock: null }))
  })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  const cards = node.root.findAll((n) => n.props && n.props['data-testid'] === 'topic-card')
  assert.ok(cards.length >= 1, '原来的选题卡还在')
  await act(async () => node.unmount())
})

test('快速切换研究，迟到的旧研究不能盖掉新选择', async () => {
  const pending = new Map()
  const host = input => input.op === 'inbox' && input.studyId
    ? new Promise(resolve => pending.set(input.studyId, resolve))
    : apiEmpty(input)
  window.__dshDeskIsland = view
  let node
  try {
    await act(async () => { node = create(h(DeskStage, { api: host, owner: {id:'a1',kind:'desk'}, page:'inbox' })) })
    const props = () => node.root.find(n => n.props?.actions?.study && n.props?.bare).props
    await act(async () => props().actions.study('first'))
    await act(async () => props().actions.study('second'))
    await act(async () => pending.get('second')({state:{ ...inbox, studyId:'second' }}))
    await act(async () => pending.get('first')({state:{ ...inbox, studyId:'first' }}))
    assert.equal(props().state.studyId, 'second')
  } finally {
    if (node) await act(async () => node.unmount())
    delete window.__dshDeskIsland
  }
})
