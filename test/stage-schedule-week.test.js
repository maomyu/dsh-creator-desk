/**
 * 排期翻周是真的翻周：下一周的稿子只在下一周出现，跨周的槽不塞进待排；
 * 翻到哪一周，拖进去存的就是那一周的日期。没接好时不留假的翻页按钮。
 * 「排进日历」只把一句话写进输入框，不说已经排好、不承诺提醒。
 * 一周空着的时候，说的也是「还没有排期」，不是「都排满了」。
 */
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Schedule, DeskStage, h, act, render, drag, dragBacklog, all, live, cleanup, text, slot } from './schedule-drag-kit.js'

afterEach(cleanup)

const plain = (node) => node == null ? ''
  : Array.isArray(node) ? node.map(plain).join('')
    : typeof node === 'string' || typeof node === 'number' ? String(node)
      : plain(node.children)

/** 本周周一（本地时间），和 desk-model 的 weekStartOf 一个口径。 */
const thisMonday = () => {
  const now = new Date()
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7))
  return mon
}
const dayAt = (weekOffset, day, hours = 20, minutes = 0) => {
  const d = thisMonday()
  d.setDate(d.getDate() + weekOffset * 7 + day)
  d.setHours(hours, minutes, 0, 0)
  return d
}
const sameLocalDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

const overviewOf = (extra = {}) => ({
  ideas: [], drafts: [], studies: [], works: [], rules: [], sessions: {}, assistantId: 'a1',
  schedule: [], ...extra,
})

async function mountStage(overview) {
  const calls = []
  const api = async (input) => {
    calls.push(input)
    if (input.op === 'overview') return overview
    if (input.op === 'draft') return null
    return {}
  }
  const row = await render(h(DeskStage, {
    api, owner: { id: 'home-week', kind: 'desk', title: '本周' }, page: 'cal',
    onPage: () => {}, open: async () => {}, suggest: async () => {}, dock: null,
  }))
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  live.add(row)
  return { row, calls }
}

const nextWeek = (row) => act(async () => { row.root.find((n) => n.props?.['aria-label'] === '下一周').props.onClick() })

test('排在下周的稿子：本周看不到，也不塞进待排；翻到下一周才出现在那一天', async () => {
  const at = dayAt(1, 2)
  const overview = overviewOf({
    schedule: [{ id: 's1', draftId: 'd1', platform: 'douyin', at: at.toISOString(), status: 'planned', title: '下周这篇' }],
    drafts: [{ id: 'd1', title: '下周这篇', hasVersion: true, finalKeys: ['douyin'], ready: [] }],
  })
  const { row } = await mountStage(overview)
  assert.equal(all(row, 'schedule-card-s1').length, 0, '本周周历上没有')
  assert.equal(all(row, 'schedule-backlog-s1').length, 0, '跨周的槽不塞进待排')

  await nextWeek(row)
  assert.equal(all(row, 'schedule-card-s1').length, 1, '翻到下一周就出现了')
  const day = row.root.findByProps({ 'data-testid': 'schedule-day-2' })
  assert.equal(day.findAll((n) => n.props?.['data-testid'] === 'schedule-card-s1').length, 1, '落在周三')
  assert.match(text(row), /下周这篇/)
})

test('同一张排期卡不会在每一周都冒出来', async () => {
  const at = dayAt(1, 0)
  const overview = overviewOf({
    schedule: [{ id: 's1', draftId: 'd1', platform: 'douyin', at: at.toISOString(), status: 'planned', title: '只属于下周' }],
    drafts: [{ id: 'd1', title: '只属于下周', hasVersion: true, ready: [{ platform: 'douyin', title: '只属于下周' }] }],
  })
  const { row } = await mountStage(overview)
  const count = () => all(row, 'schedule-card-s1').length + all(row, 'schedule-backlog-s1').length
  assert.equal(count(), 0, '本周：既不在周历，也不在待排')
  await nextWeek(row)
  assert.equal(count(), 1, '下一周：只出现一次')
})

test('翻到下一周，从待排拖进去存的是下一周的日期', async () => {
  const overview = overviewOf({
    drafts: [{ id: 'd1', title: '待排这篇', platform: 'xiaohongshu', hasVersion: true, finalKeys: [], ready: [{ platform: 'xiaohongshu', title: '待排这篇' }] }],
  })
  const { row, calls } = await mountStage(overview)
  await nextWeek(row)
  await dragBacklog(row, 'd1:xiaohongshu', 2)
  const call = calls.find((c) => c.op === 'schedule')
  assert.ok(call, '拖进去写了宿主的排期')
  const at = new Date(call.at)
  assert.ok(sameLocalDay(at, dayAt(1, 2)), `存的是下一周周三，实际 ${at.toString()}`)
  assert.equal(at.getHours(), 20, '默认 20:00')
})

test('翻到下一周，把下周的卡改到周五存的还是下周的日期', async () => {
  const at = dayAt(1, 1)
  const overview = overviewOf({
    schedule: [{ id: 's1', draftId: 'd1', platform: 'douyin', at: at.toISOString(), status: 'planned', title: '下周搬家' }],
    drafts: [{ id: 'd1', title: '下周搬家', hasVersion: true, ready: [] }],
  })
  const { row, calls } = await mountStage(overview)
  await nextWeek(row)
  await drag(row, 's1', 1, 4)
  const call = calls.find((c) => c.op === 'schedule')
  assert.ok(call, '写了宿主的排期')
  const when = new Date(call.at)
  assert.ok(sameLocalDay(when, dayAt(1, 4)), `存的是下一周周五，实际 ${when.toString()}`)
})

test('没排期时说「还没有排期」，不说「都排满了」；空列不再留点了没反应的＋', async () => {
  const row = await render(h(Schedule, {
    state: { weekStart: '2026-11-16', today: '2026-11-20', slots: [], backlog: [] },
    actions: {},
  }))
  live.add(row)
  const copy = text(row)
  assert.match(copy, /还没有排期，先在对话里说一句把稿子排进来/)
  assert.doesNotMatch(copy, /都排满了/)
  const day = row.root.findByProps({ 'data-testid': 'schedule-day-0' })
  assert.equal(day.findAll((n) => n.children?.includes?.('＋')).length, 0, '空列没有那个假按钮')
})

test('排进日历只说写进了输入框，不假装已排好、不承诺到点提醒', async () => {
  const added = []
  const row = await render(h(Schedule, {
    state: { weekStart: '2026-11-16', today: '2026-11-20', slots: [slot()], backlog: [] },
    actions: { addToCalendar: () => added.push(1) },
  }))
  live.add(row)
  const pin = row.root.find((n) => n.props?.['data-testid'] === 'schedule-pin')
  assert.match(plain(pin), /让助手把这周写进日历/)
  await act(async () => { pin.props.onClick() })
  assert.deepEqual(added, [1], '点一次写一句进对话')
  const copy = text(row)
  assert.doesNotMatch(copy, /已排进日历|已经排进日历/)
  assert.doesNotMatch(copy, /到点提醒|到点前 ?30 分钟/)
  assert.match(copy, /按回车发送/)
})

test('翻周按钮没接上 shiftWeek 时不可点，不留假翻页', async () => {
  const row = await render(h(Schedule, {
    state: { weekStart: '2026-11-16', today: '2026-11-20', slots: [slot()], backlog: [] },
    actions: {},
  }))
  live.add(row)
  const next = row.root.find((n) => n.props?.['aria-label'] === '下一周')
  assert.equal(next.props.disabled, true, '没有翻周动作就禁用')
  const pin = row.root.find((n) => n.props?.['data-testid'] === 'schedule-pin')
  assert.equal(pin.props.disabled, true, '没有写对话的动作就禁用')
})
