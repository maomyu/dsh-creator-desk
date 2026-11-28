import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore, cleanTopic, longestShared } from '../src/desk.js'
import { thisWeek } from '../src/week.js'

const card = {
  schema: 1, id: 'topic-abc', title: '前一晚 5 分钟，第二天一整瓶不苦的冷萃',
  headlines: ['睡前 5 分钟，明早一整瓶', '别再周末才喝冷萃', '打工人的冷萃捷径'],
  hook: '睡前花 5 分钟，明天早上就有一整瓶冷萃。',
  outline: ['冰箱里一整瓶成品', '称粉倒水', '放进冰箱', '倒杯加冰'],
  materials: ['冷萃壶'], platform: 'douyin', reason: '事实：超常 4.3×。',
  sources: [{ platform: 'xiaohongshu', url: 'https://www.xiaohongshu.com/explore/abc', title: '打工人 5 分钟冷萃，前一晚泡好就行', author: '晚九点的厨房', tags: ['超常 4.3×'],
    breakdown: { hook: '前一晚 5 分钟，第二天早上就有一整瓶', rhythm: '六步', proof: '实拍', ending: '收藏' }, sampledAt: '2026-11-15T00:00:00Z' },
  { platform: 'douyin', url: 'javascript:alert(1)', title: 'x', breakdown: { hook: '只有一项' } }],
  research: { id: 'study-1', title: '冷萃咖啡' }, createdAt: '2026-11-15T00:00:00Z',
}
const store = async () => new DeskStore(await mkdtemp(join(tmpdir(), 'desk-')))

test('标成已发布：总览里的排期变 published，本周的今日待发消失、日历打勾', async () => {
  const s = await store()
  const now = new Date()
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20, 0)
  const d = await s.openDraft({ title: '今天要发的一篇', platform: 'wechat' })
  const slot = await s.schedule({ draftId: d.id, platform: 'wechat', at: at.toISOString() })
  let o = await s.overview()
  assert.equal(o.schedule[0].status, 'planned')
  const before = thisWeek(o, now)
  assert.ok(before.waiting.some((row) => row.type === 'calendar'), '今天要发，首页等你处理')

  await s.markPublished(slot.id)
  o = await s.overview()
  assert.equal(o.schedule[0].status, 'published')
  assert.ok(o.schedule[0].publishedAt, '记下发布时刻')
  const after = thisWeek(o, now)
  assert.equal(after.waiting.some((row) => row.type === 'calendar'), false, '发过了就不再提醒今天要发')
  assert.equal(after.days.find((day) => day.today).slots[0].published, true, '日历里打勾')
})

test('a topic card is copied in as plain text and safe links; the same card twice is one idea', async () => {
  const t = cleanTopic(card)
  assert.equal(t.sources[1].url, '', 'unsafe links are dropped')
  assert.equal(t.sources[1].breakdown, null, 'a partial breakdown is not a breakdown')
  assert.throws(() => cleanTopic({ ...card, schema: 2 }), { code: 'BAD_TOPIC' })
  const s = await store()
  const a = await s.receiveTopic(card)
  const b = await s.receiveTopic(card)
  assert.equal(b.duplicate, true)
  assert.equal(b.id, a.id)
  assert.equal((await s.overview()).ideas.length, 1)
})

test('a draft keeps every version per platform; undo, redo, and editing after undo drop the future', async () => {
  const s = await store()
  const idea = await s.receiveTopic(card)
  const d = await s.openDraft({ ideaId: idea.id })
  assert.equal(d.platform, 'douyin')
  assert.equal((await s.openDraft({ ideaId: idea.id })).id, d.id, 'one draft per idea')
  await assert.rejects(s.setMode(d.id, 'nonsense'), { code: 'BAD_MODE' })
  await s.setMode(d.id, 'replicate')
  const v1 = { title: '第一版', shots: [{ time: '0–3s', line: '睡前花 5 分钟。' }, { time: '3–9s', line: '用的就是这个壶。' }] }
  await s.saveVersion(d.id, 'douyin', v1, '初稿')
  await s.saveVersion(d.id, 'douyin', { ...v1, title: '第二版' }, '开头更短')
  await s.step(d.id, 'douyin', -1)
  assert.equal((await s.draft(d.id)).title, '第一版')
  await assert.rejects(s.step(d.id, 'douyin', -1), { code: 'NO_STEP' })
  const repeated = await s.saveVersion(d.id, 'douyin', v1, '重复保存')
  assert.deepEqual(repeated.versions.douyin.map((v) => v.body.title), ['第一版', '第二版'])
  assert.equal(repeated.current.douyin, 0, 'an identical write leaves the current version and redo intact')
  assert.equal((await s.step(d.id, 'douyin', 1)).title, '第二版')
  await s.step(d.id, 'douyin', -1)
  await s.saveVersion(d.id, 'douyin', { ...v1, title: '第三版' })
  const after = await s.draft(d.id)
  assert.deepEqual(after.versions.douyin.map((v) => v.body.title), ['第一版', '第三版'])
  await assert.rejects(s.step(d.id, 'douyin', 1), { code: 'NO_STEP' })
  await assert.rejects(s.saveVersion(d.id, 'douyin', { title: 'x', shots: [{ line: '只有一段' }] }), { code: 'EMPTY' })
  await s.saveVersion(d.id, 'xiaohongshu', { title: '小红书版', body: '正文', pages: [{ heading: '封面', text: '睡前 5 分钟' }] })
  const both = await s.draft(d.id)
  assert.equal(both.platform, 'xiaohongshu')
  assert.equal(both.current.douyin, 1, 'each platform keeps its own position')
})

test('similarity flags long shared runs with the source and nothing else', async () => {
  assert.equal(longestShared('睡前花五分钟就有冷萃', '前一晚五分钟就有冷萃'), '五分钟就有冷萃')
  const s = await store()
  const d = await s.openDraft({ ideaId: (await s.receiveTopic(card)).id })
  await s.setMode(d.id, 'replicate')
  await s.saveVersion(d.id, 'douyin', { title: '睡前的冷萃', shots: [
    { line: '前一晚 5 分钟，第二天早上就有一整瓶。' }, // copied from the source hook
    { line: '粉和水一比十二，放冰箱十二小时。' },
  ] })
  const r = await s.similarity(d.id)
  assert.equal(r.hits.length, 1)
  assert.match(r.hits[0].line, /第二天早上就有一整瓶/)
  assert.equal(r.borrowed, 4)
})

test('schedule, published works and rules', async () => {
  const s = await store()
  const d = await s.openDraft({ title: '原创一篇', platform: 'wechat' })
  await assert.rejects(s.setMode(d.id, 'replicate'), { code: 'NO_SOURCE' })
  const slot = await s.schedule({ draftId: d.id, platform: 'wechat', at: '2026-11-20T12:00:00Z' })
  const again = await s.schedule({ draftId: d.id, platform: 'wechat', at: '2026-11-21T12:00:00Z' })
  assert.equal(again.id, slot.id, 'rescheduling moves the slot')
  await s.markPublished(slot.id)
  await s.saveWork({ title: '百元磨豆机实测', platform: 'douyin', views: '41000', likes: 2310, collects: 'x' })
  const w = (await s.overview()).works[0]
  assert.deepEqual([w.views, w.likes, w.collects], [41000, 2310, null], 'unknown numbers stay unknown')
  const rule = await s.saveRule({ text: '标题里带具体数字', basis: '8 条里 5 条' })
  await s.adoptRule(rule.id)
  assert.equal((await s.overview()).rules[0].adopted, true)
  await s.removeDraft(d.id)
  assert.equal((await s.overview()).schedule.length, 0)
})
