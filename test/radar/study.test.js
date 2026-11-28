/**
 * 0.2.0: studies group a subject's samples and work; each study has a request
 * budget only the user can raise; samples carry heat tags. Since 0.4.0
 * breakdowns and topic cards are made in the media desk (see host-api.test.js).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RadarStore } from '../../src/radar/store.js'
import { heat, median } from '../../src/radar/heat.js'

const aweme = (id, likes, { comments = 1, collects = 1, followers = 50000, desc } = {}) => ({
  aweme_id: String(id), desc: desc || `作品 ${id}`, create_time: 1794000000,
  author: { sec_uid: 'u' + id, nickname: '作者' + id, follower_count: followers },
  statistics: { digg_count: likes, comment_count: comments, collect_count: collects, share_count: 0, play_count: likes * 20 },
})
const page = (rows) => ({ code: 200, data: { business_data: rows.map((aweme_info) => ({ data: { aweme_info } })), business_config: { has_more: 0 } } })

async function setup(rows) {
  const directory = await mkdtemp(join(tmpdir(), 'radar-study-'))
  const calls = []
  const hub = {
    status: async () => ({ services: { tikhub: true } }),
    dataRequest: async (r) => { calls.push(r); return { status: 200, requestId: 'r' + calls.length, payload: page(rows(calls.length, r)) } },
  }
  return { store: new RadarStore(directory, { hub: () => hub }), calls }
}
const sample = [
  aweme(1000000001, 100), aweme(1000000002, 120), aweme(1000000003, 90), aweme(1000000004, 110),
  aweme(1000000005, 600, { collects: 300 }), // 超常 + 干货型
  aweme(1000000006, 500, { comments: 40, followers: 3200 }), // 超常 + 争议型 + 小号爆款
]

test('heat: median, multiples and tags; nothing inferred from missing numbers', () => {
  assert.equal(median([1, 3, 2]), 2)
  assert.equal(median([1, 2, 3, 4]), 2.5)
  const rows = sample.map((a) => ({ metrics: { likes: a.statistics.digg_count, comments: a.statistics.comment_count, collects: a.statistics.collect_count }, author: { followers: a.author.follower_count } }))
  const h = heat(rows)
  assert.equal(h.median, 115)
  assert.deepEqual(h.rows[4].tags, ['超常', '干货型'])
  assert.deepEqual(h.rows[5].tags, ['超常', '争议型', '小号爆款'])
  assert.deepEqual(h.rows[0].tags, [])
  // Too few rows: no median, no multiples.
  assert.equal(heat(rows.slice(0, 3)).median, null)
  assert.equal(heat(rows.slice(0, 3)).rows[0].multiple, null)
  // Unknown followers never make a 小号爆款.
  const unknown = heat([...rows.slice(0, 5), { metrics: { likes: 900 }, author: { followers: null } }])
  assert.equal(unknown.rows[5].tags.includes('小号爆款'), false)
})

test('a study collects within its budget, reuses snapshots for free, and stops at the cap', async () => {
  const { store, calls } = await setup(() => sample)
  const study = await store.createStudy({ title: '冷萃咖啡', budget: 2 })
  assert.equal(study.used, 0)
  const a = await store.collect({ studyId: study.id, platform: 'douyin', keyword: '冷萃咖啡做法' })
  assert.equal(a.items[4].heat.tags.includes('超常'), true)
  assert.equal(a.median, 115)
  // The same conditions again: reused, not charged, still linked.
  const again = await store.collect({ studyId: study.id, platform: 'douyin', keyword: '冷萃咖啡做法' })
  assert.equal(again.cached, true)
  await store.collect({ studyId: study.id, platform: 'douyin', keyword: '冷萃壶推荐' })
  assert.equal(calls.length, 2)
  await assert.rejects(store.collect({ studyId: study.id, platform: 'douyin', keyword: '五分钟冷萃' }), { code: 'BUDGET_REACHED' })
  assert.equal(calls.length, 2, 'nothing is sent past the cap')
  // Only the user raises it, and never below what was spent.
  await assert.rejects(store.setBudget({ id: study.id, budget: 1 }), { code: 'INVALID_BUDGET' })
  await store.setBudget({ id: study.id, budget: 5 })
  await store.collect({ studyId: study.id, platform: 'douyin', keyword: '五分钟冷萃' })
  const view = await store.studyView(study.id)
  assert.equal(view.study.used, 3)
  assert.equal(view.batches.length, 3)
  // Same works across three searches are one sample each.
  assert.equal(view.samples.length, sample.length)
  const list = await store.studies()
  assert.equal(list[0].counts.samples, sample.length, 'the list counts unique samples, like the board')
})

test('5c 第 5 项：没发出去、被服务拒绝的请求不扣额度；结果不确定的仍记一次', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radar-refund-'))
  let mode = 'ok'
  const hub = {
    status: async () => ({ services: { tikhub: true } }),
    dataRequest: async () => {
      if (mode === 'unconfigured') throw Object.assign(new Error('TikHub 没有配置'), { code: 'service-unconfigured' })
      if (mode === 'rejected') throw Object.assign(new Error('密钥无效'), { status: 401, requestState: 'rejected' })
      if (mode === 'uncertain') throw new Error('socket hang up')
      return { status: 200, requestId: 'r', payload: page([aweme(1000000001, 10), aweme(1000000002, 20), aweme(1000000003, 30), aweme(1000000004, 40)]) }
    },
  }
  const store = new RadarStore(directory, { hub: () => hub })
  store.retryDelays = []
  const used = async () => (await store.studyView(study.id)).study.used
  const study = await store.createStudy({ title: '额度', budget: 2 })
  mode = 'unconfigured'
  await assert.rejects(store.collect({ studyId: study.id, platform: 'douyin', keyword: 'a' }), { code: 'service-unconfigured' })
  assert.equal(await used(), 0, '接口没配好就发不出去，不占额度')
  mode = 'rejected'
  await assert.rejects(store.collect({ studyId: study.id, platform: 'douyin', keyword: 'b' }))
  assert.equal(await used(), 0, '服务在计费前拒绝了，不占额度')
  mode = 'uncertain'
  await assert.rejects(store.collect({ studyId: study.id, platform: 'douyin', keyword: 'c' }))
  assert.equal(await used(), 1, '结果不确定的请求可能已经计费，照记一次')
  mode = 'ok'
  await store.collect({ studyId: study.id, platform: 'douyin', keyword: 'd' })
  assert.equal(await used(), 2, '退回的额度还能用')
  assert.equal((await store.studyView(study.id)).batches.length, 4)
})

test('libraries from 0.1.x open with no studies and keep working', async () => {
  const { store } = await setup(() => sample)
  await store.collect({ platform: 'douyin', keyword: '旧版采集' })
  const raw = JSON.parse(await (await import('node:fs/promises')).readFile(join(store.directory, 'library.json'), 'utf8'))
  delete raw.studies
  await (await import('node:fs/promises')).writeFile(join(store.directory, 'library.json'), JSON.stringify(raw))
  assert.deepEqual(await store.studies(), [])
  const study = await store.createStudy({ title: '新研究' })
  assert.equal((await store.studies())[0].id, study.id)
  assert.equal((await store.status()).counts.batches, 1)
})
