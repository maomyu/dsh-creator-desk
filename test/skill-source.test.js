/**
 * `/` 菜单：工作台的技能接到宿主的 inputTriggers 上——
 * 只在工作台的对话里出条目、排在原生命令前面、选中只写一句话进输入框。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createDeskSkillSource, pickText, skillCandidate, SOURCE_NAME } from '../src/shell/skill-source.js'
import { normalizeSkillItems } from '../src/shell/skill-items.js'

const items = [
  { name: 'dshdesk-draft', title: '开稿和找稿', hint: '开一篇稿…', source: 'plugin' },
  { name: 'dshdesk-video-build', title: '出片', hint: '', source: 'user' },
]

test('只在工作台的对话里列技能，别处一条都不出', async () => {
  const source = createDeskSkillSource({ load: async () => items, inDesk: (s) => s?.sessionId === 'mine' })
  assert.equal(source.trigger, '/')
  assert.equal(source.name, SOURCE_NAME)
  assert.ok(source.order < 0, '排在原生命令（order 0）前面')
  assert.equal((await source.candidates({ sessionId: 'other' })).length, 0)
  const list = await source.candidates({ sessionId: 'mine' })
  assert.deepEqual(list.map((c) => c.name), ['dshdesk-draft', 'dshdesk-video-build'])
  assert.equal(list[0].label, '开稿和找稿')
  assert.equal(list[0].hint, '本插件')
  assert.equal(list[1].hint, '你装的', '用户自己装的要标出来')
})

test('选中只把一句话写回输入框，不替用户发', () => {
  const source = createDeskSkillSource({ load: async () => items, inDesk: () => true })
  const out = source.onPick({ candidate: { name: 'dshdesk-draft', label: '开稿和找稿' }, span: { start: 0, end: 13 } })
  assert.equal(out.text, '使用「开稿和找稿」技能来做：')
  assert.equal(out.continue, false)
  assert.deepEqual(out.span, { start: 0, end: 13 })
  assert.equal(pickText({ name: 'x' }), '使用「x」技能来做：')
})

test('没有中文名就用名字；名字空的条目丢掉', () => {
  assert.equal(skillCandidate({ name: 'a' }).label, 'a')
  assert.equal(skillCandidate({ name: '  ' }), null)
})

test('菜单清单：来源标进去，用户装的不会被当成插件的', () => {
  const list = normalizeSkillItems([
    { name: 'dshdesk-draft', title: '开稿', source: 'plugin' },
    { name: 'dshdesk-x', title: 'X', source: 'user' },
  ])
  assert.deepEqual(list.map((x) => x.source), ['plugin', 'user'])
})
