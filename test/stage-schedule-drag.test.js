/**
 * 排期拖拽的落位时刻：没有热度数据时不截断，有热度数据时才对齐到最热时段；
 * 预览和真正写进去用的是同一个算法。
 */
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Schedule, h, act, render, drag, live, cleanup, text, slot } from './schedule-drag-kit.js'

afterEach(cleanup)

const snapSwitch = (row) => row.root.findAll((n) =>
  n.type === 'button' && String(n.props.className || '').includes('text-[11.5px]') && String(n.props.className || '').includes('hover:text-ink'))[0]

test('没有热度数据时，拖到别的日子仍保留原来的时刻，不截成整点', async () => {
  const moves = []
  const row = await render(h(Schedule, {
    state: { weekStart: '2026-11-16', today: '2026-11-20', slots: [slot()], backlog: [] },
    actions: { reschedule: (...args) => moves.push(args) },
  }))
  live.add(row)
  assert.deepEqual(moves, [])
  await drag(row, 's1', 0, 3)
  assert.deepEqual(moves, [['s1', 3, '14:37']], '落位和写入用的是原来的 14:37')
  assert.match(text(row), /14:37/)
  assert.doesNotMatch(text(row), /20:00/, '没有热度数据时不拿 20:00 充数')
  await act(async () => row.unmount())
})

test('没有热度数据时，「对齐最热时段」默认是关的', async () => {
  const row = await render(h(Schedule, {
    state: { weekStart: '2026-11-16', today: '2026-11-20', slots: [slot()], backlog: [] },
    actions: {},
  }))
  live.add(row)
  const toggle = snapSwitch(row)
  assert.ok(toggle, '底下有这个开关')
  const knob = toggle.findAll((n) => String(n.props.className || '').includes('h-[16px]'))[0]
  assert.match(knob.props.className, /stage-c-line-2/, '默认在关的位置')
  assert.doesNotMatch(knob.props.className, /\bbg-accent\b/)
  await act(async () => row.unmount())
})

test('有热度数据时仍然对齐到那天最热的时段', async () => {
  const moves = []
  const row = await render(h(Schedule, {
    state: { weekStart: '2026-11-16', today: '2026-11-20', slots: [slot()], backlog: [], peaks: [20, 20, 20, 19.5, 20, 20, 20] },
    actions: { reschedule: (...args) => moves.push(args) },
  }))
  live.add(row)
  const toggle = snapSwitch(row)
  const knob = toggle.findAll((n) => String(n.props.className || '').includes('h-[16px]'))[0]
  assert.match(knob.props.className, /\bbg-accent\b/, '有热度数据时默认开着')
  await drag(row, 's1', 0, 3)
  assert.deepEqual(moves, [['s1', 3, '19:30']])
  await act(async () => row.unmount())
})
