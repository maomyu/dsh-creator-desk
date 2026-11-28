/**
 * 5d 工具合并：拆解和出选题并成一个 desk_study（op 区分），本周的选题箱 / 排期 / 复盘并成一个
 * desk_week。测的是「合并后功能一样」：参数照旧、返回的意思照旧、该报的错照旧报。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { createDeskTools, deskGuide, TOOL_NAMES } from '../src/tools.js'
import { withResponseCard } from '../src/response-card.js'

const SAMPLE = {
  evidenceId: 'ev-1', platform: 'douyin', itemId: '7300000000000000001', title: '前一晚 5 分钟，第二天一整瓶不苦的冷萃',
  author: '晚九点的厨房', url: 'https://www.douyin.com/video/7300000000000000001', form: 'video',
  metrics: { likes: 12000, collects: 3000, comments: 400 },
}

async function setup(produceOverrides = {}) {
  const desk = new DeskStore(await mkdtemp(join(tmpdir(), 'desk-merge-')))
  const marked = []
  const produce = {
    markBroken: (n) => { marked.push(n); return Promise.resolve() },
    transcript: async () => assert.fail('样本拆解不能从链接下载视频转写'),
    ...produceOverrides,
  }
  const tools = createDeskTools({ defineTool: (t) => t, desk, draftIdFor: () => '', produce })
  const run = async (name, args) => JSON.parse(await tools.find((t) => t.name === name).execute(args, {}))
  const study = await desk.openStudy(SAMPLE)
  const batch = await desk.batchFor([{ ...SAMPLE, evidenceId: 'ev-batch', itemId: '7300000000000000002', url: 'https://www.douyin.com/video/7300000000000000002' }])
  return { desk, run, tools, marked, study: study.id, batch: batch.id }
}

test('合并后的工具名单：拆解和出选题是 desk_study，本周三件事是 desk_week', () => {
  assert.deepEqual(TOOL_NAMES, ['desk_write', 'desk_check', 'desk_week', 'desk_study'])
})

test('desk_study：继续保留拆解与已上传原片的逐字稿', async () => {
  const { run, marked, study } = await setup({ originalEvidence: async () => ({ kind: 'video', transcript: [{ text: '第一句' }, { text: '第二句' }] }) })
  const saved = await run('desk_study', { op: 'save', draftId: study, hook: '前一晚 5 分钟', rhythm: '六步', proof: '实拍', ending: '收藏', basis: 'frames' })
  assert.equal(saved.saved, true)
  assert.equal(saved.basis, 'frames')
  assert.equal(marked.length, 1, '拆完仍然通知雷达这条已经拆过')
  const read = await run('desk_study', { op: 'read', draftId: study })
  assert.equal(read.breakdown.hook, '前一晚 5 分钟')
  assert.equal(read.sample.evidenceId, 'ev-1')
  const lines = await run('desk_study', { op: 'transcript', draftId: study })
  assert.equal(lines.lines, 2)
  assert.equal(lines.cached, true)
  assert.equal(lines.text, '第一句\n第二句')
})

test('desk_study：保留已存的样本逐字稿，缺失时引导用户发送到对话', async () => {
  let indexed = { spoken: true, text: '以前存下的逐字稿' }
  const { run, study } = await setup({ origin: async () => indexed })
  assert.equal((await run('desk_study', { op: 'transcript', draftId: study })).text, indexed.text)
  indexed = { spoken: false, text: '这是样本简介' }
  const missing = await run('desk_study', { op: 'transcript', draftId: study })
  assert.equal(missing.error.code, 'NO_TRANSCRIPT')
  assert.match(missing.error.message, /原视频或已有的旁白文字发到当前对话/)
})

test('稿件、拆解和工作台对话都引导用当前对话发送原素材', async () => {
  const { desk, study } = await setup()
  const draft = await desk.openDraft({ title: '按原片写一条', platform: 'douyin' })
  for (const item of [draft, await desk.draft(study), { kind: 'desk' }]) {
    const guide = deskGuide(item, {})
    if (item.kind === 'desk') assert.match(guide, /仅发送附件或链接时，保留在当前对话/)
    else assert.match(guide, /文件发到当前对话/)
    assert.doesNotMatch(guide, /右侧[^。]*上传|op="obtain"|从平台取逐字稿/)
  }
  for (const item of [draft, { kind: 'desk' }]) {
    const guide = deskGuide(item, {})
    assert.match(guide, /这次想做图文、视频，还是长文？/)
    assert.match(guide, /用户已说清形式就直接继续/)
  }
})

test('desk_study：op=from_breakdown / from_samples 就是原来的出选题，title 仍必填', async () => {
  const { run, desk, study, batch } = await setup()
  await run('desk_study', { op: 'save', draftId: study, hook: '前一晚 5 分钟', rhythm: '六步', proof: '实拍', ending: '收藏', basis: 'text' })
  const one = await run('desk_study', { op: 'from_breakdown', draftId: study, title: '睡前 5 分钟冷萃', headlines: ['睡前 5 分钟', '明早一整瓶', '打工人的捷径'], hook: '睡前花 5 分钟', outline: ['一整瓶成品', '称粉倒水', '放进冰箱', '倒杯加冰'], reason: '事实：超常 4.3×' })
  assert.equal(one.saved, true)
  assert.equal(one.title, '睡前 5 分钟冷萃')
  const missing = await run('desk_study', { op: 'from_breakdown', draftId: study })
  assert.equal(missing.error.code, 'NO_TITLE')
  const many = await run('desk_study', { op: 'from_samples', draftId: batch, samples: [1], title: '冷萃第二张', reason: '事实：赞 1.2 万', outline: ['成品', '称粉'], headlines: ['x', 'y', 'z'], hook: 'h' })
  assert.equal(many.saved, true)
  const none = await run('desk_study', { op: 'from_samples', draftId: batch, title: 'x' })
  assert.equal(none.error.code, 'NO_SAMPLES')
  assert.equal((await desk.overview()).ideas.length, 2)
})

test('desk_study：不在拆解对话里时，拆解那几个 op 仍然拒绝', async () => {
  const { run, desk } = await setup()
  const draft = await desk.openDraft({ title: '普通稿子', platform: 'douyin' })
  const r = await run('desk_study', { op: 'save', draftId: draft.id, hook: 'x' })
  assert.equal(r.error.code, 'NOT_STUDY')
})

test('desk_week：list / add 是选题箱，schedule 是排期，works / add_work / rule 是复盘', async () => {
  const { run, desk } = await setup()
  const added = await run('desk_week', { op: 'add', text: '冷萃的三个误区' })
  assert.equal(added.id !== undefined || added.text !== undefined, true)
  const list = await run('desk_week', { op: 'list' })
  assert.ok(Array.isArray(list))
  assert.equal(list[0].text, '冷萃的三个误区')
  assert.equal(list[0].from, '灵感')

  const draft = await desk.openDraft({ title: '在职备考公基', platform: 'douyin' })
  const noTime = await run('desk_week', { op: 'schedule', draftId: draft.id, platform: 'douyin' })
  assert.equal(noTime.error.code, 'NEED_TIME')
  const slot = await run('desk_week', { op: 'schedule', draftId: draft.id, platform: 'douyin', at: '2026-11-21T20:00:00+08:00' })
  assert.equal(Date.parse(slot.at), Date.parse('2026-11-21T20:00:00+08:00'))
  const off = await run('desk_week', { op: 'unschedule', id: slot.id })
  assert.equal(off.removed, slot.id, '助手也能取消排期')
  assert.equal((await desk.overview()).schedule.some((row) => row.id === slot.id), false)

  const again = await run('desk_week', { op: 'schedule', draftId: draft.id, platform: 'douyin', at: '2026-11-22T20:00:00+08:00' })
  const published = await run('desk_week', { op: 'published', id: again.id })
  assert.equal(published.status, 'published', '助手也能把到点的排期标成已发布')
  assert.equal((await desk.overview()).schedule.find((row) => row.id === again.id).status, 'published')

  const work = await run('desk_week', { op: 'add_work', title: '冷萃第一条', platform: 'douyin', views: 12000, likes: 900 })
  assert.equal(work.title, '冷萃第一条')
  assert.equal((await run('desk_week', { op: 'works' })).length, 1)
  const rule = await run('desk_week', { op: 'rule', text: '前三秒先给结果', basis: '8 条里 5 条' })
  assert.equal(rule.text, '前三秒先给结果')
})

test('合并后的回执：desk_study 按 op 说人话，desk_week 按 op 说人话', () => {
  const saved = withResponseCard('desk_study', { op: 'save' }, { saved: true, draftId: 'd', basis: 'frames' })
  assert.equal(saved.card.title, '拆解已保存')
  const topic = withResponseCard('desk_study', { op: 'from_samples' }, { saved: true, ideaId: 'i', title: '冷萃第二张' })
  assert.equal(topic.card.title, '选题卡已保存')
  assert.equal(topic.card.summary, '冷萃第二张')
  const read = withResponseCard('desk_study', { op: 'read' }, { sample: {}, breakdown: {} })
  assert.equal(read.card, undefined, '只读不出卡')
  assert.equal(withResponseCard('desk_week', { op: 'schedule' }, { at: '2026-11-21T20:00:00+08:00' }).card.title, '排期已添加')
  assert.equal(withResponseCard('desk_week', { op: 'published' }, { id: 'slot-1', status: 'published' }).card.title, '已记成发布')
  assert.equal(withResponseCard('desk_week', { op: 'add' }, { id: 'i1', text: '冷萃' }).card.title, '选题已记下')
})
