/**
 * 选题箱（并进爆款雷达）：
 * - 数据：选题来自工作台，样本按热度排、第 N 条和对话一致；对标没存过时从样本里数。
 * - 分享口令标题只留中间那句话。
 * - 页面的选择：打包了 HeroUI 岛就用岛，没打包（旧包、测试）继续用原来的选题箱。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../../src/desk.js'
import { DeskRadar } from '../../src/radar/desk-radar.js'
import { inboxState, shareTitle } from '../../src/radar/inbox-state.js'

const aweme = (id, likes, nickname = '作者' + id, followers = 50000) => ({
  aweme_id: String(id), desc: `作品 ${id} #话题`, create_time: 1794000000,
  author: { sec_uid: 'u' + id, nickname, follower_count: followers },
  statistics: { digg_count: likes, comment_count: 1, collect_count: 1, share_count: 0, play_count: likes * 20 },
})
const page = (rows) => ({ code: 200, data: { business_data: rows.map((aweme_info) => ({ data: { aweme_info } })), business_config: { has_more: 0 } } })
const ROWS = [aweme(1000000001, 100), aweme(1000000002, 120), aweme(1000000003, 90), aweme(1000000004, 110), aweme(1000000005, 900, '穗穗安', 1455)]

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'desk-inbox-'))
  const radarDir = join(root, 'viral-radar')
  await mkdir(radarDir, { recursive: true })
  const desk = new DeskStore(join(root, 'creator-desk'))
  const idea = await desk.addIdea({ text: '军队文职冲刺班' })
  await desk.openDraft({ ideaId: idea.id })
  const hub = { status: async () => ({ services: { tikhub: true } }), dataRequest: async () => ({ status: 200, requestId: 'r1', payload: page(ROWS) }) }
  const radar = new DeskRadar({ directory: radarDir, deskDir: join(root, 'creator-desk'), hub: () => hub, desk, ownerOf: () => '', kindOf: () => '' })
  await radar.ready
  const study = await radar.store.createStudy({ title: '军队文职', budget: 20 })
  await radar.store.collect({ studyId: study.id, platform: 'douyin', keyword: '军队文职 备考' })
  return { desk, radar, study }
}

test('选题箱数据：选题 + 按热度排的样本 + 额度 + 从样本数出来的对标', async () => {
  const { desk, radar, study } = await setup()
  const s = await desk.load()
  const state = await inboxState({ overview: { ideas: s.ideas, studies: [] }, radar, studyId: study.id })
  assert.equal(state.topics.length, 1, '选题来自工作台')
  assert.equal(state.samples.length, 5)
  assert.equal(state.samples[0].rank, 1)
  assert.equal(state.samples[0].account, '穗穗安', '第 1 名是最热那条')
  assert.equal(state.samples[0].tags.includes('小号爆款'), true)
  assert.deepEqual(state.keywords, ['军队文职 备考'])
  assert.equal(state.studies[0].used, 1)
  assert.equal(state.collect.keyword, '军队文职 备考')
  assert.ok(state.accounts.some((a) => a.name === '穗穗安'), '对标从样本里数出来')
})

test('分享口令的标题只留中间那句话', () => {
  assert.equal(
    shareTitle('3.00 复制打开抖音，看看【易立竞的图文作品】《言外之易》第4期，下周更新。# 易立竞 # 言外... https://v.douyin.com/yMx5NSItK9I/ 07/09 Z@z.tE BgB:/ :9pm'),
    '《言外之易》第4期，下周更新。',
  )
  assert.equal(shareTitle('在职备考公基怎么安排时间'), '在职备考公基怎么安排时间')
})

test('没有配平台接口：照常给已有样本，界面说清取不了新的', async () => {
  const { desk, radar, study } = await setup()
  const s = await desk.load()
  const state = await inboxState({ overview: { ideas: s.ideas, studies: [] }, radar, studyId: study.id, configured: false })
  assert.equal(state.configured, false)
  assert.equal(state.samples.length, 5)
})

test('没有研究：只给选题，不编样本和对标', async () => {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-inbox-empty-')))
  const idea = await desk.addIdea({ text: '一条' })
  await desk.openDraft({ ideaId: idea.id })
  const s = await desk.load()
  const state = await inboxState({ overview: { ideas: s.ideas, studies: [] }, radar: null })
  assert.equal(state.topics.length, 1)
  assert.deepEqual(state.samples, [])
  assert.deepEqual(state.accounts, [])
})
