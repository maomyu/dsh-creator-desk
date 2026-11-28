import test from 'node:test'
import assert from 'node:assert/strict'
import { pairAskAnswers } from '../src/shell/ask-answers.js'

test('两次提问按 callId 各配各的答案，结果顺序反过来也不串', () => {
  const calls = new Map([
    ['call-a', [{ id: 'missing-shot', question: '第 3 镜你有素材吗？', header: '' }]],
    ['call-b', [{ id: 'start-make', question: '开始制作？', header: '价格：约 ¥6.40｜用时：4 分钟左右' }]],
  ])
  const results = new Map([
    ['call-b', [{ id: 'start-make', selected: ['开始'] }]],
    ['call-a', [{ id: 'missing-shot', selected: ['AI 生成这一镜'] }]],
  ])
  const cards = pairAskAnswers(calls, results)
  assert.equal(cards.length, 2)
  const byId = Object.fromEntries(cards.map(card => [card.callId, card]))
  assert.equal(byId['call-a'].answer, 'AI 生成这一镜')
  assert.equal(byId['call-b'].answer, '开始')
  assert.equal(byId['call-b'].question, '开始制作？')
})

test('没有结果的调用不出卡', () => {
  const calls = new Map([['call-c', [{ id: 'q', question: '还没回答？' }]]])
  assert.deepEqual(pairAskAnswers(calls, new Map()), [])
})

test('两次提问、结果顺序倒过来，各自配对正确（receipt.jsx 实际在用的 pairAskAnswers）', () => {
  const calls = new Map([
    ['call-1', [{ id: 'missing-shot', question: '第 3 镜「手倒冷萃特写」你有素材吗？' }]],
    ['call-2', [{ id: 'start-make', question: '开始制作？', header: '价格：约 ¥6.40｜用时：4 分钟左右' }]],
  ])
  const results = new Map([
    ['call-2', [{ id: 'start-make', selected: ['开始'] }]],
    ['call-1', [{ id: 'missing-shot', selected: ['AI 生成这一镜'] }]],
  ])
  const cards = pairAskAnswers(calls, results)
  assert.deepEqual(cards.map(c => [c.callId, c.question, c.answer]), [
    ['call-1', '第 3 镜「手倒冷萃特写」你有素材吗？', 'AI 生成这一镜'],
    ['call-2', '开始制作？', '开始'],
  ])
})
