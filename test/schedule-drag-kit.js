/**
 * 排期拖拽的测试台：esbuild 把组件打出来，window 上的 pointermove / pointerup 用一张小表转发，
 * 七个日子和待排区的 ref 用 createNodeMock 给出命中矩形。
 * 只在测试里用：真正的组件还是靠宿主里的 DOM 量命中区。
 */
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
      export { default as Schedule } from './stage/magazine/Schedule'
      export { DeskStage } from './stage/DeskStage.jsx'
    `,
  },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  external: ['react', 'react-dom'], loader: { '.css': 'text' },
  jsx: 'automatic', jsxImportSource: 'react',
  alias: { 'react/jsx-runtime': fileURLToPath(new URL('../src/stage/jsx-runtime.js', import.meta.url)) },
})
const mod = { exports: {} }
const stubbed = (id) => (id === 'react-dom' ? { createPortal: (node) => node } : require(id))
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(mod, mod.exports, stubbed)

export const { Schedule, DeskStage } = mod.exports
export const h = React.createElement
export { act, create }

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

/** 拖拽靠 window 上的 pointermove / pointerup，测试环境没有 DOM 事件，用一张小表转发。 */
const listeners = new Map()
window.addEventListener = (type, fn) => {
  const set = listeners.get(type) || new Set()
  set.add(fn)
  listeners.set(type, set)
}
window.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn) }
const fire = (type, ev = {}) => {
  for (const fn of [...(listeners.get(type) || [])]) fn(ev)
}

/** 七个日子各占一条 90px 宽的竖条，待排区在下面；ref 只用来做命中测试。 */
const rectOf = (id) => {
  const day = /^schedule-day-(-?\d+)$/.exec(String(id || ''))
  if (day) {
    const d = Number(day[1])
    return { left: d * 100 + 1, right: d * 100 + 90, top: 0, bottom: 400, width: 89, height: 400 }
  }
  if (id === 'schedule-backlog') return { left: 0, right: 740, top: 420, bottom: 470, width: 740, height: 50 }
  return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }
}
const nodeMock = (element) => {
  const rect = rectOf(element.props?.['data-testid'])
  return {
    getBoundingClientRect: () => rect,
    addEventListener() {},
    removeEventListener() {},
    style: {},
    focus() {},
  }
}

const cardRect = { left: 300, right: 390, top: 10, bottom: 50, width: 90, height: 40 }

export async function render(element) {
  let row
  await act(async () => { row = create(element, { createNodeMock: nodeMock }) })
  return row
}

export const live = new Set()

export async function cleanup() {
  for (const row of live) {
    try { await act(async () => row.unmount()) } catch {}
    live.delete(row)
  }
}

export const text = (row) => JSON.stringify(row.toJSON())
export const all = (row, testid) => row.root.findAll((n) => n.props && n.props['data-testid'] === testid)
export const slot = (extra = {}) => ({ id: 's1', title: '这一篇', day: 0, time: '14:37', status: 'draft', platform: '小红书', ...extra })

/** 按住某一天的卡片，拖到目标列（-1 是待排区），松手。 */
export async function drag(row, id, from, to) {
  const card = all(row, `schedule-card-${id}`)[0]
  if (!card) throw new Error(`卡片 ${id} 不在周历上`)
  await act(async () => {
    card.props.onPointerDown({
      button: 0,
      clientX: 320,
      clientY: 20,
      currentTarget: { getBoundingClientRect: () => cardRect },
    })
  })
  await act(async () => { fire('pointermove', { clientX: to < 0 ? 350 : to * 100 + 40, clientY: to < 0 ? 440 : 100 }) })
  await act(async () => { fire('pointerup') })
}

/** 从待排区按住一张卡，拖到某一列，松手。 */
export async function dragBacklog(row, id, to) {
  const card = all(row, `schedule-backlog-${id}`)[0]
  if (!card) throw new Error(`待排里的 ${id} 不在`)
  await act(async () => {
    card.props.onPointerDown({
      button: 0,
      clientX: 350,
      clientY: 440,
      currentTarget: { getBoundingClientRect: () => cardRect },
    })
  })
  await act(async () => { fire('pointermove', { clientX: to * 100 + 40, clientY: 100 }) })
  await act(async () => { fire('pointerup') })
}
