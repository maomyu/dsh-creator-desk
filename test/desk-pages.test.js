import test from 'node:test'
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

const overview = (ideas = []) => ({ ideas, drafts: [{ id: 'd1', title: '复习法', ready: [{ platform: 'douyin', title: '复习法' }], createdAt: '2026-11-18T00:00:00Z', hasVersion: true }],
  studies: [], schedule: [], works: [], rules: [], sessions: {}, assistantId: 'a1' })

async function mount(page) {
  const calls = [], said = [], opened = []
  let ideas = [{ id: 'i1', text: '冷萃咖啡', status: 'open', kind: 'note', link: 'https://example.com/a?x=1', createdAt: '2026-11-18T00:00:00Z' }]
  const api = async (input) => {
    calls.push(input)
    if (input.op === 'overview') return overview(ideas)
    if (input.op === 'idea-add') { ideas = [{ id: 'i2', text: input.text, status: 'open', kind: 'note', createdAt: '2026-11-18T00:00:00Z' }, ...ideas]; return ideas[0] }
    return {}
  }
  let row
  await act(async () => { row = create(h(DeskPages, { api, page, setPage: () => {}, openRadar: () => {}, open: async (id) => opened.push(id), suggest: async (t) => said.push(t) })) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  return { row, calls, said, opened }
}

test('5a 第 3 项：复盘「和赛道样本比」写进对话', async (t) => {
  globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const { row, said } = await mount('review')
  t.after(async () => {
    await act(async () => row.unmount())
    delete globalThis.window
    delete globalThis.document
  })
  const cmp = row.root.find(n => n.type === 'button' && n.children?.[0] === '和赛道样本比')
  await act(async () => { await cmp.props.onClick() })
  assert.deepEqual(said, ['和爆款雷达里的赛道样本比一比'])
})
