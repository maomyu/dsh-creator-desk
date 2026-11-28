/**
 * 排期「标为已发布」的入口：到点的卡有「已发了」，点一次写宿主；发过的写「已发布」、不再给按钮。
 */
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Schedule, h, act, render, live, cleanup, text, slot } from './schedule-drag-kit.js'

afterEach(cleanup)

const plain = (node) => node == null ? ''
  : Array.isArray(node) ? node.map(plain).join('')
    : typeof node === 'string' || typeof node === 'number' ? String(node)
      : plain(node.children)

test('到点的卡给「已发了」，还没到点和发过的不给', async () => {
  const published = []
  const row = await render(h(Schedule, {
    state: {
      weekStart: '2026-11-16', today: '2026-11-20',
      slots: [
        slot({ id: 'due', title: '到点了', day: 0, status: 'draft', due: true }),
        slot({ id: 'later', title: '还没到', day: 5, status: 'ready' }),
        slot({ id: 'done', title: '发过了', day: 1, status: 'published' }),
      ],
      backlog: [],
    },
    actions: { markPublished: (id) => published.push(id) },
  }))
  live.add(row)
  const buttons = (id) => row.root.findAll((n) => n.type === 'button' && n.props['data-testid'] === `schedule-published-${id}`)
  assert.equal(buttons('due').length, 1)
  assert.equal(buttons('later').length, 0, '还没到发布时刻')
  assert.equal(buttons('done').length, 0, '已经发过的不再问')
  assert.match(text(row), /已发布/)
  await act(async () => buttons('due')[0].props.onClick({ stopPropagation() {} }))
  assert.deepEqual(published, ['due'], '写回宿主的排期 ID')
  await act(async () => row.unmount())
})

test('定稿的条数按真实状态算：已定稿和已发布分开写', async () => {
  const row = await render(h(Schedule, {
    state: {
      weekStart: '2026-11-16', today: '2026-11-20',
      slots: [
        slot({ id: 'a', title: '定稿了', day: 0, status: 'ready' }),
        slot({ id: 'b', title: '发过了', day: 1, status: 'published' }),
        slot({ id: 'c', title: '还没定稿', day: 2, status: 'draft' }),
      ],
      backlog: [],
    },
    actions: {},
  }))
  live.add(row)
  const line = plain(row.toJSON())
  assert.match(line, /3 条要发，\s*其中 1 条已经定稿/, '发过的不算「已经定稿」，也不重复计数')
  assert.equal(row.root.findAll((n) => n.props?.['data-testid']?.startsWith?.('schedule-published-')).length, 0, '没有 due 标记时不出按钮')
  await act(async () => row.unmount())
})
