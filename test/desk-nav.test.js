/**
 * 顶栏页面条：「对话跟着具体的东西走」——稿子归成稿、拆解归选题箱、首页跟着页面走；
 * 离开稿子前把它放回「最近的对象」；窄屏点了页面条就切到画布。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { PAGE_VIEW, pageOf, recentAfter, STAGE_TABS, stageTabLabel } from '../src/desk-nav.js'

const desk = { id: 'home', kind: 'desk', title: '本周' }
const draft = { id: 'd1', kind: 'draft', title: '下班后 30 秒复习法' }
const study = { id: 's1', kind: 'study', title: '一条样本' }

test('页面条停在哪一页：只翻画布，不随对象变', () => {
  assert.equal(pageOf(draft, 'write'), 'write')
  assert.equal(pageOf(study, 'inbox'), 'inbox', '拆解对话里也能停在选题箱')
  assert.equal(pageOf(desk, 'cal'), 'cal')
  assert.equal(pageOf(desk, ''), 'home')
  assert.equal(pageOf(null, 'cal'), '', '没有对象时不显示页面条')
})

test('回到首页前，刚才那篇稿子留在最近的对象里，点得回去；重复的挪到最前', () => {
  const recent = [{ id: 'a', title: '另一篇' }, { id: 'd1', title: '旧标题' }]
  const next = recentAfter(recent, draft)
  assert.deepEqual(next.map((item) => item.id), ['d1', 'a'])
  assert.equal(next[0].title, '下班后 30 秒复习法', '用现在的标题')
  assert.equal(next[0].kind, 'draft')
  assert.equal(recent[1].title, '旧标题', '不改原来那一份')
  assert.equal(recentAfter(recent, null), recent, '没有对象时不动')
  assert.equal(recentAfter([], { id: 'd1', title: 't' }).length, 1)
})

test('画布页签：本周在最前，中文名和窄屏按钮共用一份', () => {
  assert.deepEqual(STAGE_TABS.map((tab) => tab.key), ['week', 'doc', 'topics', 'schedule', 'review'])
  assert.equal(stageTabLabel('week'), '本周')
  assert.equal(stageTabLabel('schedule'), '排期')
  assert.equal(stageTabLabel('nope'), '')
  assert.deepEqual(PAGE_VIEW, { page: 'body', mobile: 'pages' }, '窄屏点了页面条看画布')
})
