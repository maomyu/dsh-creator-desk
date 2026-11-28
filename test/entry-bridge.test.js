import assert from 'node:assert/strict'
import test from 'node:test'
import { bindPageSignal, consumePageSignal, installBridge } from '../src/entry/bridge.js'

test('挂载前的 __dshMediaDeskPage 只读一次并清掉', () => {
  globalThis.__dshMediaDeskPage = 'inbox'
  assert.equal(consumePageSignal(), 'inbox')
  assert.equal('__dshMediaDeskPage' in globalThis, false)
  assert.equal(consumePageSignal(), '')
})

test('dsh:media-desk:page 事件把 detail 交给 showPage，卸载后不再响应', () => {
  const listeners = new Map()
  const target = {
    addEventListener(name, fn) { listeners.set(name, fn) },
    removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name) },
  }
  const pages = []
  const off = bindPageSignal((page) => pages.push(page), target)
  listeners.get('dsh:media-desk:page')({ detail: 'inbox' })
  assert.deepEqual(pages, ['inbox'])
  off()
  assert.equal(listeners.has('dsh:media-desk:page'), false)
})

test('installBridge 一个命名空间带齐五项，旧名字继续转发，卸载只清自己', () => {
  const effects = []
  const scope = { effect(fn) { effects.push(fn()) } }
  const calls = []
  const dock = { id: 'dock' }
  const owned = { id: 'owned' }
  let page = 'home'
  const setters = []
  const api = {
    scope,
    getDock: () => dock,
    getOwned: () => owned,
    open: (id) => calls.push(['open', id]),
    receive: (card) => calls.push(['receive', card]),
    show: (id) => calls.push(['show', id]),
    breakdown: (sample) => calls.push(['breakdown', sample]),
    topics: (input) => calls.push(['topics', input]),
    getPage: () => page,
    setPage: (value) => { page = value; setters.push(value) },
  }
  const older = installBridge(api)
  try {
    assert.equal(older.version, 5)
    assert.equal(globalThis.__dshMediaDesk, older)
    assert.deepEqual(Object.keys(older).sort(), ['breakdown', 'dock', 'open', 'owned', 'page', 'receive', 'show', 'topics', 'version'])
    assert.equal(globalThis.__dshMediaDeskDock, dock)
    assert.equal(globalThis.__dshMediaDeskOwned, owned)
    assert.equal(globalThis.__dshMediaDeskOpen, api.open)
    assert.equal(globalThis.__dshMediaDeskPage, 'home')
    assert.equal(older.page, 'home')
    older.open('d1')
    assert.deepEqual(calls, [['open', 'd1']])
    globalThis.__dshMediaDeskPage = 'inbox'
    assert.deepEqual(setters, ['inbox'])
    assert.equal(older.page, 'inbox')

    // A remount replaces the namespace; the older mount's teardown must not take the newer one down.
    const newer = installBridge({ ...api, getDock: () => ({ id: 'dock-2' }) })
    assert.equal(globalThis.__dshMediaDesk, newer)
    effects[0]()
    assert.equal(globalThis.__dshMediaDesk, newer)
    assert.equal(globalThis.__dshMediaDeskDock.id, 'dock-2')
    effects[1]()
    assert.equal('__dshMediaDesk' in globalThis, false)
    assert.equal('__dshMediaDeskDock' in globalThis, false)
    assert.equal('__dshMediaDeskOwned' in globalThis, false)
    assert.equal('__dshMediaDeskOpen' in globalThis, false)
    assert.equal('__dshMediaDeskPage' in globalThis, false)
  } finally {
    delete globalThis.__dshMediaDesk
    delete globalThis.__dshMediaDeskDock
    delete globalThis.__dshMediaDeskOwned
    delete globalThis.__dshMediaDeskOpen
    delete globalThis.__dshMediaDeskPage
  }
})
