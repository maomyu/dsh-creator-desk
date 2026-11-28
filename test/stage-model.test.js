import test from 'node:test'
import assert from 'node:assert/strict'
import { currentVersion, dayIndexOf, stageSchedule, stageTopics, weekStartOf } from '../src/stage/desk-model.js'

const draft = {
  id: 'd1',
  title: '下班后 30 秒复习法',
  platform: 'xiaohongshu',
  author: '茂宇',
  createdAt: '2026-11-18T03:00:00.000Z',
  kinds: { xiaohongshu: { form: 'note' } },
  versions: {
    xiaohongshu: [
      { at: '2026-11-18T03:10:00.000Z', note: '先把五页立住', words: 640, by: 'user', body: { title: '下班后 30 秒复习法', body: '正文第一段', pages: [{ heading: '第一页', text: 'A' }, { text: 'B' }] } },
      { at: '2026-11-19T02:20:00.000Z', note: '第 2 页写短了', words: 612, by: 'assistant', body: { title: '下班后 30 秒复习法', body: '正文第一段', pages: [{ heading: '第一页', text: 'A' }, { heading: '第二页', text: 'B' }] } },
    ],
  },
  current: { xiaohongshu: 1 },
  media: [{ id: 'm1', platform: 'xiaohongshu', role: 'cover', path: '/tmp/封面.png' }],
  plans: {},
  refs: {},
  finals: {},
}

test('当前那一版：版本下标和条目对得上，越界就取最后一版', () => {
  const first = currentVersion(draft, 'xiaohongshu')
  assert.equal(first.index, 1)
  assert.equal(first.entry.words, 612)
  const odd = currentVersion({ ...draft, current: { xiaohongshu: 99 } }, 'xiaohongshu')
  assert.equal(odd.entry.words, 612, '越界时回到最后一版')
})

test('选题：灵感、雷达、拆解从哪来写清楚，链接原样留着', () => {
  const topics = stageTopics({
    ideas: [
      { id: 'i1', text: '冷萃咖啡', status: 'open', kind: 'note', link: 'https://example.com/a?x=1', createdAt: '2026-11-18T00:00:00.000Z' },
      { id: 'i2', text: '通勤四十分钟', status: 'open', kind: 'radar', topic: { hook: '一段被刷掉的时间', sources: [{ title: '样本一', metrics: { likes: 12000 } }] } },
      { id: 'i3', text: '正在写的那篇', status: 'writing' },
    ],
  })
  assert.equal(topics.length, 3)
  assert.equal(topics[0].source, 'idea')
  assert.equal(topics[0]._link, 'https://example.com/a?x=1')
  assert.equal(topics[1].source, 'radar')
  assert.deepEqual(topics[1].samples, [{ rank: 1, title: '样本一', stat: '12000 赞' }])
  assert.equal(topics[1].note, '一段被刷掉的时间')
  assert.equal(topics[2].written, true)
})

test('选题：一条都没有时是一张空桌子', () => {
  assert.deepEqual(stageTopics({}), [])
  assert.deepEqual(stageTopics(null), [])
})

test('排期：周一到周日对得上，跨周的不进这一周', () => {
  const monday = new Date('2026-11-16T09:00:00')
  assert.equal(weekStartOf(monday), '2026-11-16')
  assert.equal(dayIndexOf('2026-11-16T20:00:00'), 0)
  assert.equal(dayIndexOf('2026-11-22T20:00:00'), 6)
  const state = stageSchedule({
    schedule: [
      { id: 's1', draftId: 'd1', platform: 'xiaohongshu', at: '2026-11-18T20:30:00', status: 'planned', title: '复习法' },
      { id: 's2', draftId: 'd1', platform: 'douyin', at: '2026-12-01T08:00:00', status: 'published', title: '别的周' },
    ],
  }, monday)
  assert.equal(state.weekStart, '2026-11-16')
  assert.equal(state.slots.length, 1)
  assert.deepEqual(state.slots[0], { id: 's1', title: '复习法', time: '20:30', platform: '小红书', status: 'draft', day: 2 })
  assert.equal(state.backlog.length, 1)
  assert.equal(state.backlog[0].status, 'published', '发过的是已发布')
})

test('排期：定过稿的算已定稿，动过笔的待检查，发过的带 published，到点没标的带 due', () => {
  const now = new Date('2026-11-18T10:00:00')
  const state = stageSchedule({
    schedule: [
      { id: 'final', draftId: 'd1', platform: 'douyin', at: '2026-11-18T20:00:00', status: 'planned', title: '定稿了' },
      { id: 'drafted', draftId: 'd2', platform: 'douyin', at: '2026-11-19T20:00:00', status: 'planned', title: '写过' },
      { id: 'sent', draftId: 'd1', platform: 'xiaohongshu', at: '2026-11-17T20:00:00', status: 'published', title: '发过了', publishedAt: '2026-11-17T20:00:00' },
      { id: 'late', draftId: 'd2', platform: 'douyin', at: '2026-11-17T08:00:00', status: 'planned', title: '到点没标' },
    ],
    drafts: [
      { id: 'd1', title: '定稿了', hasVersion: true, finals: { douyin: true } },
      { id: 'd2', title: '写过', hasVersion: true },
    ],
  }, now)
  const byId = Object.fromEntries([...state.slots, ...state.backlog].map((row) => [row.id, row]))
  assert.equal(byId.final.status, 'ready', '抖音这一版定过稿')
  assert.equal(byId.final.due, undefined, '还没到 20:00')
  assert.equal(byId.drafted.status, 'check', '写过但没定稿')
  assert.equal(byId.sent.status, 'published', '发过的那一条认发布记录')
  assert.equal(byId.sent.due, undefined, '发过的不用再标')
  assert.equal(byId.late.due, true, '到点了还没标发布')
})

test('排期：写好了还没排进周历的稿子落在待排区', () => {
  const state = stageSchedule({ schedule: [], drafts: [{ id: 'd1', title: '复习法', hasVersion: true, ready: [{ platform: 'douyin', title: '复习法（抖音）' }] }] }, new Date('2026-11-16T09:00:00'))
  assert.equal(state.slots.length, 0)
  assert.equal(state.backlog.length, 1)
  assert.equal(state.backlog[0].title, '复习法（抖音）')
  assert.equal(state.backlog[0].platform, '抖音')
})

test('排期：已经排过的那一篇不会在待排区再来一次', () => {
  const state = stageSchedule({
    schedule: [{ id: 's1', draftId: 'd1', platform: 'douyin', at: '2026-11-18T20:30:00', status: 'planned', title: '复习法' }],
    drafts: [{ id: 'd1', title: '复习法', hasVersion: true, ready: [{ platform: 'douyin', title: '复习法' }] }],
  }, new Date('2026-11-16T09:00:00'))
  assert.equal(state.slots.length, 1)
  assert.equal(state.backlog.length, 0)
})

test('选题：从拆解派生出来的卡归到「拆解」，不按雷达算', () => {
  const topics = stageTopics({
    ideas: [
      { id: 'idea-a', kind: 'radar', status: 'open', text: '拆出来的选题', studyId: 'study-1' },
      { id: 'idea-b', kind: 'radar', status: 'open', text: '雷达直接给的' },
    ],
  })
  assert.equal(topics[0].source, 'breakdown')
  assert.equal(topics[0].broken, true)
  assert.equal(topics[1].source, 'radar')
  assert.equal(topics.filter((item) => item.source === 'breakdown').length, 1)
})

test('选题：拆解本身还没落成选题时，也摆进「拆解」里', () => {
  const topics = stageTopics({
    ideas: [],
    studies: [{ id: 'study-1', title: '一条 43 万赞的独居 vlog', breakdown: { hook: '前三秒把结论说完' }, createdAt: '2026-11-20T03:00:00.000Z', status: 'done' }],
  })
  assert.equal(topics.length, 1)
  assert.equal(topics[0].source, 'breakdown')
  assert.equal(topics[0].title, '一条 43 万赞的独居 vlog')
  assert.equal(topics[0].note, '前三秒把结论说完')
  assert.equal(topics[0].study, true, '标出这是拆解本身，不算待写的灵感')
  assert.equal(topics[0].broken, true)
})
