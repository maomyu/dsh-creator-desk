import assert from 'node:assert/strict'
import test from 'node:test'
import { paneMode } from '../src/pane-mode.js'

test('画布就是页面条选的那一页：新对话不再有单独占位', () => {
  const freshDesk = { kind: 'desk', fresh: true }
  for (const page of ['home', 'inbox', 'write', 'cal', 'review']) {
    assert.equal(paneMode(freshDesk, page), 'stage', `「${page}」照常画`)
  }
  assert.equal(paneMode(freshDesk, undefined), 'stage', '没给页面时按本周算')
})

test('拆解默认翻自己那一页；顶栏点别的页照样能翻走', () => {
  assert.equal(paneMode({ kind: 'study' }, 'study'), 'study', '拆解会话默认是拆解页')
  assert.equal(paneMode({ kind: 'study', fresh: true }, 'study'), 'study')
  assert.equal(paneMode({ kind: 'study' }, 'inbox'), 'stage', '拆解对话里也能去选题箱')
  assert.equal(paneMode({ kind: 'draft' }, 'write'), 'stage')
  assert.equal(paneMode(null, 'inbox'), 'stage', '没有会话对象时不崩')
})
