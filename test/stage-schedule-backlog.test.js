/**
 * 拖回待排不是只改本地：要撤掉宿主里的这条排期，然后再读一遍总览。
 */
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Schedule, DeskStage, h, act, render, drag, all, live, cleanup, slot } from './schedule-drag-kit.js'

afterEach(cleanup)

test('拖回待排：撤掉这条排期，卡片回到待排区', async () => {
  const removed = []
  const row = await render(h(Schedule, {
    state: { weekStart: '2026-11-16', today: '2026-11-20', slots: [slot()], backlog: [] },
    actions: { unschedule: (id) => removed.push(id) },
  }))
  live.add(row)
  await drag(row, 's1', 0, -1)
  assert.deepEqual(removed, ['s1'], '调了 unschedule')
  assert.equal(all(row, 'schedule-backlog-s1').length, 1, '待排区里有了')
  await act(async () => row.unmount())
})

test('画布：拖回待排走宿主的 unschedule，成功后重读总览', async () => {
  const at = new Date()
  at.setHours(20, 30, 0, 0)
  const overview = {
    ideas: [], drafts: [], studies: [], works: [], rules: [], sessions: {}, assistantId: 'a1',
    schedule: [{ id: 's1', draftId: 'd1', platform: 'xiaohongshu', at: at.toISOString(), status: 'planned', title: '这一篇' }],
  }
  const calls = []
  const api = async (input) => {
    calls.push(input)
    if (input.op === 'overview') return overview
    if (input.op === 'draft') return null
    return {}
  }
  const row = await render(h(DeskStage, {
    api, owner: { id: 'home', kind: 'desk', title: '本周' }, page: 'cal',
    onPage: () => {}, open: async () => {}, suggest: async () => {}, dock: null,
  }))
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  live.add(row)
  assert.deepEqual(row.root.findAll((n) => n.props && n.props['data-stage-tab'] !== undefined).map((n) => n.props['data-stage-tab']), ['schedule'], '画布停在排期')
  assert.equal(all(row, 'schedule-card-s1').length, 1, '这一条先在周历上')

  const overviews = calls.filter((c) => c.op === 'overview').length
  await drag(row, 's1', 0, -1)
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })

  const un = calls.findIndex((c) => c.op === 'unschedule' && c.id === 's1')
  assert.ok(un >= 0, '调了宿主的 unschedule')
  assert.ok(calls.filter((c) => c.op === 'overview').length > overviews, '撤掉后重读了总览')
  assert.ok(calls.slice(un).some((c) => c.op === 'overview'), '重读发生在 unschedule 之后')
  await act(async () => row.unmount())
})

test('撤排失败时保留已排纸片', async () => {
  const row = await render(h(Schedule, {
    state: { weekStart: '2026-11-16', today: '2026-11-18', slots: [slot()], backlog: [] },
    actions: { unschedule: async () => false },
  }))
  live.add(row)
  await drag(row, 's1', 0, -1)
  assert.equal(all(row, 'schedule-card-s1').length, 1)
  assert.equal(all(row, 'schedule-backlog-s1').length, 0)
})
