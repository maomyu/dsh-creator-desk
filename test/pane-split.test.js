/**
 * 两栏之间那道分割线：点得中、拖得动、两边各留 320px、位置记得住。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import React from 'react'
import { act, create } from 'react-test-renderer'

const require = createRequire(import.meta.url)

// localStorage 只在这个测试里存在：组件读写它都要能扛住没有它的情况。
const store = new Map()
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)) },
  removeItem: (key) => { store.delete(key) },
}

const compiled = buildSync({
  stdin: {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `export { PaneDivider, usePaneSplit, clampPercent, paneLimits, dragWidth, PANE_MIN } from './shell/pane-split.jsx'`,
  },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react'],
})
const module_ = { exports: {} }
new Function('module', 'exports', 'require', compiled.outputFiles[0].text)(module_, module_.exports, require)
const { PaneDivider, usePaneSplit, clampPercent, paneLimits, dragWidth, PANE_MIN } = module_.exports

const h = React.createElement

/** 一个够用的假 frame：量得出宽度，记得住 CSS 变量。 */
function fakeFrame(width = 1000) {
  const vars = {}
  return {
    vars,
    current: {
      style: { setProperty: (name, value) => { vars[name] = value } },
      getBoundingClientRect: () => ({ width, left: 0, right: width, top: 0, bottom: 600 }),
    },
  }
}

let sequence = 0
function mount(dividerProps, splitOptions = {}) {
  let split
  const key = splitOptions.key ?? `test:width:${++sequence}`
  function Host() {
    split = usePaneSplit({ key, ...splitOptions })
    return h(PaneDivider, { ...dividerProps, split })
  }
  let tree
  act(() => { tree = create(h(Host)) })
  return {
    get split() { return split },
    divider: () => tree.root.findByProps({ role: 'separator' }),
    tree,
  }
}

/* ── 纯算术 ───────────────────────────────────────────────────── */

test('两边各留 320px：抓手落在 320 和 宽−320 之间', () => {
  assert.deepEqual(paneLimits(1000, 320), { least: 320, most: 680 })
  assert.equal(dragWidth({ startPercent: 44, startX: 0, clientX: -500, width: 1000 }), 320, '往左拉到底停在 320')
  assert.equal(dragWidth({ startPercent: 44, startX: 0, clientX: 900, width: 1000 }), 680, '往右拉到底停在 宽−320')
  assert.equal(dragWidth({ startPercent: 44, startX: 100, clientX: 180, width: 1000 }), 520, '正常跟手')
})

test('把分割条自己占的像素算进去，右手才真留得住 320px', () => {
  assert.deepEqual(paneLimits(1000, 320, 5), { least: 320, most: 675 })
  assert.equal(dragWidth({ startPercent: 44, startX: 0, clientX: 900, width: 1000, gap: 5 }), 675)
})

test('窄到放不下两边 320 时对半分，不越界', () => {
  assert.deepEqual(paneLimits(500, 320), { least: 250, most: 250 })
  assert.equal(dragWidth({ startPercent: 44, startX: 0, clientX: -400, width: 500 }), 250)
})

test('百分比换算：44% 在 1000px 上是 440', () => {
  assert.equal(clampPercent(44, 1000), 44)
  assert.equal(clampPercent(5, 1000), 32, '5% 太窄，抬到 320')
  assert.equal(clampPercent(95, 1000), 68, '95% 太宽，收到 宽−320')
  assert.equal(clampPercent('x', 1000), 44, '坏值回默认')
})

/* ── 拖动 ─────────────────────────────────────────────────────── */

const pointer = (over) => ({
  button: 0, isPrimary: true, clientX: 0, pointerId: 1, preventDefault() {},
  currentTarget: { setPointerCapture() {}, focus() {} }, ...over,
})

test('按下往右拉，宽度跟着走并写进 frame 的 --md-chat-width', () => {
  const frame = fakeFrame(1000)
  const host = mount({ frame }, { key: 'test:width' })
  assert.equal(frame.vars['--md-chat-width'], '44%', '挂上就把默认宽度写上')

  const divider = host.divider()
  act(() => divider.props.onPointerDown(pointer({ clientX: 440 })))
  assert.equal(divider.props['data-moving'], true, '按下就进拖动态')
  act(() => divider.props.onPointerMove(pointer({ clientX: 540 })))
  assert.equal(Math.round(host.split.width), 54)
  assert.equal(frame.vars['--md-chat-width'], '54%')

  act(() => divider.props.onPointerUp(pointer({ clientX: 540 })))
  assert.equal(divider.props['data-moving'], undefined, '松手退出拖动态')
  assert.equal(store.get('test:width'), '54', '松手才落盘')
})

test('拖过头停在两边的 320px，右侧不会被挤没', () => {
  const frame = fakeFrame(1000)
  const host = mount({ frame })
  const divider = host.divider()
  act(() => divider.props.onPointerDown(pointer({ clientX: 440 })))
  act(() => divider.props.onPointerMove(pointer({ clientX: 4000 })))
  assert.equal(Math.round(host.split.width), 68)
  act(() => divider.props.onPointerMove(pointer({ clientX: -4000 })))
  assert.equal(Math.round(host.split.width), 32)
})

test('二次按下从当前宽度接着拖，不跳回上次的位置', () => {
  const frame = fakeFrame(1000)
  const host = mount({ frame })
  const divider = host.divider()
  act(() => divider.props.onPointerDown(pointer({ clientX: 440 })))
  act(() => divider.props.onPointerMove(pointer({ clientX: 600 })))
  act(() => divider.props.onPointerUp(pointer({ clientX: 600 })))
  const settled = Math.round(host.split.width)
  act(() => divider.props.onPointerDown(pointer({ clientX: 600 })))
  assert.equal(Math.round(host.split.width), settled)
  act(() => divider.props.onPointerMove(pointer({ clientX: 600 })))
  assert.equal(Math.round(host.split.width), settled, '没动就不变')
})

test('右键和副指针不触发拖动', () => {
  const frame = fakeFrame(1000)
  const host = mount({ frame })
  const divider = host.divider()
  act(() => divider.props.onPointerDown(pointer({ button: 2 })))
  assert.equal(divider.props['data-moving'], undefined)
  act(() => divider.props.onPointerDown(pointer({ isPrimary: false })))
  assert.equal(divider.props['data-moving'], undefined)
})

test('方向键一格 2%，Shift 8%，Home/End 到头', () => {
  const frame = fakeFrame(1000)
  const host = mount({ frame })
  const divider = host.divider()
  const key = (name, shiftKey = false) => ({ key: name, shiftKey, preventDefault() {} })
  act(() => divider.props.onKeyDown(key('ArrowRight')))
  assert.equal(Math.round(host.split.width), 46)
  act(() => divider.props.onKeyDown(key('ArrowLeft', true)))
  assert.equal(Math.round(host.split.width), 38)
  act(() => divider.props.onKeyDown(key('Home')))
  assert.equal(Math.round(host.split.width), Math.round(320 / 1000 * 100))
  act(() => divider.props.onKeyDown(key('End')))
  assert.equal(Math.round(host.split.width), 68)
})

/* ── 记住位置 / 无障碍 ────────────────────────────────────────── */

test('下次打开接着上次的宽度', () => {
  const frame = fakeFrame(1000)
  store.set('test:resume', '31')
  const host = mount({ frame }, { key: 'test:resume' })
  assert.equal(host.split.width, 31)
  assert.equal(frame.vars['--md-chat-width'], '31%')
})

test('存的东西坏了就回默认，不崩', () => {
  store.set('test:broken', 'abc')
  const host = mount({ frame: fakeFrame(1000) }, { key: 'test:broken' })
  assert.equal(host.split.width, 44)
  store.delete('test:broken')
})

test('分割条是 separator，报得出当前宽度和上下限', () => {
  const frame = fakeFrame(1000)
  const host = mount({ frame })
  const divider = host.divider()
  assert.equal(divider.props['aria-orientation'], 'vertical')
  assert.equal(divider.props['aria-valuenow'], 44)
  assert.equal(divider.props['aria-valuemin'], Math.round(PANE_MIN / 1000 * 100))
  assert.equal(divider.props['aria-valuemax'], 68)
  assert.match(divider.props['aria-label'], /宽/)
})

test('frame 还没挂上时什么都不做，也不报错', () => {
  const frame = { current: null }
  const host = mount({ frame })
  assert.equal(host.split.width, 44)
  const divider = host.divider()
  act(() => divider.props.onPointerDown(pointer({ clientX: 100 })))
  assert.equal(divider.props['data-moving'], undefined, '量不出宽度就不进拖动')
})
