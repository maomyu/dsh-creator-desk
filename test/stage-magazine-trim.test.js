import test from 'node:test'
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
      export { default as Topics } from './stage/magazine/Topics'
      export { default as Schedule } from './stage/magazine/Schedule'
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
const { Topics, Schedule } = module.exports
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
window.addEventListener ??= () => {}
window.removeEventListener ??= () => {}
globalThis.navigator ??= { clipboard: { writeText: async () => {} } }

const text = (node) => JSON.stringify(node.toJSON())

const render = async (element) => {
  let row
  await act(async () => { row = create(element) })
  return row
}

const all = (row, testid) => row.root.findAll((n) => n.props && n.props['data-testid'] === testid)

test('选题页：说明文字去重，记下只有一个入口', async () => {
  const row = await render(h(Topics, {}))
  const body = text(row)

  assert.doesNotMatch(body, /想到的、拆过的、从雷达里捞出来的/)
  assert.doesNotMatch(body, /不经过模型，原话就进来了/)
  assert.doesNotMatch(body, /点开一张，它会进到对话里/)
  assert.doesNotMatch(body, /这一栏还空着/)
  assert.equal(all(row, 'topic-capture').length, 1)
  assert.equal(all(row, 'topic-write').length > 0, true, '写这篇还在')

  await act(async () => row.unmount())
})

test('排期页：只提醒不代发只说一遍，待排不再解释', async () => {
  const row = await render(h(Schedule, {}))
  const body = text(row)

  assert.match(body, /只提醒你，不会替你发出去/, '这句话还留着一处')
  assert.doesNotMatch(body, /只提醒，不代发/)
  assert.doesNotMatch(body, /写好了、还没定在哪天/)
  assert.doesNotMatch(body, /发不发、几点发/)
  assert.equal(all(row, 'schedule-pin').length, 1, '排进日历的入口还在')

  await act(async () => row.unmount())
})
