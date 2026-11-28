/**
 * 排期卡的三档状态：已发布 / 已定稿 / 待检查（还没写过就是还没定稿）。
 * 「已定稿」认的是当前这一版，不是稿子上曾经定过稿——定完又改了，就得回来检查。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stageSchedule } from '../src/stage/desk-model.js'
import { DeskStore } from '../src/desk.js'

const now = new Date('2026-11-18T10:00:00')

test('排期卡状态：当前版本定过稿是已定稿，只是曾经定过是待检查，发过的已发布', () => {
  const state = stageSchedule({
    schedule: [
      { id: 'final', draftId: 'd1', platform: 'douyin', at: '2026-11-19T20:00:00', title: '定稿了' },
      { id: 'stale', draftId: 'd2', platform: 'douyin', at: '2026-11-19T21:00:00', title: '定完又改了' },
      { id: 'sent', draftId: 'd3', platform: 'douyin', at: '2026-11-19T22:00:00', title: '发过了', status: 'published' },
      { id: 'empty', draftId: 'd4', platform: 'douyin', at: '2026-11-19T23:00:00', title: '还没写' },
    ],
    drafts: [
      { id: 'd1', title: '定稿了', hasVersion: true, finalKeys: ['douyin'] },
      { id: 'd2', title: '定完又改了', hasVersion: true, finalKeys: [], finals: { douyin: { version: '2026-11-17T00:00:00.000Z#420', at: '2026-11-17T00:00:00.000Z' } } },
      { id: 'd3', title: '发过了', hasVersion: true, finalKeys: [] },
      { id: 'd4', title: '还没写', hasVersion: false },
    ],
  }, now)
  const byId = Object.fromEntries(state.slots.map((row) => [row.id, row]))
  assert.equal(byId.final.status, 'ready', '当前这一版定过稿')
  assert.equal(byId.stale.status, 'check', '只认当前版本，不认定稿记录还在就算数')
  assert.equal(byId.sent.status, 'published', '发布记录优先')
  assert.equal(byId.empty.status, 'draft', '还没写过')
})

test('总览带上 finalKeys：定过稿的当前版本才算，改出新版就不再算', async () => {
  const s = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-final-')))
  const d = await s.openDraft({ title: '标题', platform: 'douyin' })
  await s.saveVersion(d.id, 'douyin', { title: '标题', shots: [{ line: '第一句' }, { line: '第二句' }] }, '初稿')
  const find = async () => (await s.overview()).drafts.find((row) => row.id === d.id)
  assert.deepEqual((await find()).finalKeys, [], '还没定稿')
  await s.setFinal(d.id, 'douyin', true)
  assert.deepEqual((await find()).finalKeys, ['douyin'], '这一版定了')
  await s.saveVersion(d.id, 'douyin', { title: '标题', shots: [{ line: '第一句' }, { line: '第三句' }] }, '又改了')
  assert.deepEqual((await find()).finalKeys, [], '改出新版之后要重新定稿')
})
