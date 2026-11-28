import test from 'node:test'
import assert from 'node:assert/strict'
import { canvasPartOf, findCanvasTarget, scrollCanvasPart } from '../src/stage/canvas-target.js'

/** 一张最小的查询表：选择器对上了就返回那个节点，对不上就是 null。 */
const fake = (map) => ({ querySelector: (selector) => map[selector] ?? null })

test('画布上不是这篇稿子时不给位置；没有 root / id 也不炸', () => {
  const scope = fake({ '[data-final-preview]': { node: 'body' } })
  assert.equal(findCanvasTarget(fake({}), 'd1', 'copy'), null)
  assert.equal(findCanvasTarget(fake({ '[data-wb-object="d2"]': scope }), 'd1', 'copy'), null)
  assert.equal(findCanvasTarget(null, 'd1', 'copy'), null)
  assert.equal(findCanvasTarget(fake({}), '', 'copy'), null)
})

test('id 里的引号会被转义，不会把选择器拆坏', () => {
  const scope = fake({ '[data-final-preview]': { node: 'body' } })
  const root = fake({ '[data-wb-object="d\\"1"]': scope })
  assert.ok(findCanvasTarget(root, 'd"1', 'copy'))
})
test('只有当前会话的成品提供回显位置', () => {
  const preview = { node: 'preview' }
  const root = fake({ '[data-wb-object="d1"]': fake({ '[data-final-preview]': preview }) })
  assert.equal(canvasPartOf('pictures'), 'body')
  for (const part of ['copy', 'pages', 'film']) assert.equal(findCanvasTarget(root, 'd1', part), preview)
  for (const part of ['package', 'files', 'origin', 'take', 'versions']) assert.equal(findCanvasTarget(root, 'd1', part), null)
  assert.equal(findCanvasTarget(fake({ '[data-wb-object="d1"]': fake({}) }), 'd1', 'copy'), null)
})

test('打开成片回执只滚动成稿面板，定位对应媒体', () => {
  const film = { getBoundingClientRect: () => ({ top: -125 }) }
  const pane = { ...fake({ '.stage-preview-film': film }), scrollTop: 375, getBoundingClientRect: () => ({ top: 250 }) }
  const preview = fake({ '.stage-preview-doc': pane })
  scrollCanvasPart(preview, 'film')
  assert.equal(pane.scrollTop, 0)
})
