import test from 'node:test'
import assert from 'node:assert/strict'
import { watchVisible } from '../src/stage/visible-refresh.js'

test('隐藏页面停止刷新，连续回执合并但在途期间的最后一次写回仍会读取', async t => {
  const win = new EventTarget(), doc = new EventTarget()
  const timers = new Set()
  win.setTimeout = fn => { timers.add(fn); return fn }
  win.clearTimeout = fn => timers.delete(fn)
  doc.visibilityState = 'hidden'
  const prevWin = globalThis.window, prevDoc = globalThis.document
  globalThis.window = win; globalThis.document = doc
  t.after(() => { globalThis.window = prevWin; globalThis.document = prevDoc })
  const reads = []
  const stop = watchVisible(() => new Promise(resolve => reads.push(resolve)))
  const change = () => win.dispatchEvent(new Event('dsh:media-desk:changed'))
  change()
  assert.equal(reads.length, 0)
  doc.visibilityState = 'visible'
  doc.dispatchEvent(new Event('visibilitychange'))
  change(); change(); change()
  assert.equal(reads.length, 1)
  reads[0]()
  await Promise.resolve()
  assert.equal(reads.length, 2)
  reads[1]()
  await Promise.resolve()
  assert.equal(timers.size, 1)
  doc.visibilityState = 'hidden'; doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(timers.size, 0)
  stop()
  doc.visibilityState = 'visible'
  change(); doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(reads.length, 2)
})
