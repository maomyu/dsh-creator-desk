import test from 'node:test'
import assert from 'node:assert/strict'
import { optionMedia, mediaUrl } from '../src/shell/pick-media.js'
import { pairAskAnswers } from '../src/shell/ask-answers.js'

test('5a 第 6 项：选项说明里的候选图、试听片段被认出来，说明文字去掉路径', () => {
  assert.deepEqual(optionMedia('照原片构图 · 图：/x/shot-3a.jpg'), { media: [{ kind: 'image', path: '/x/shot-3a.jpg' }], text: '照原片构图' })
  assert.deepEqual(optionMedia('温柔女声，适合种草 · 试听：/v/voice-a.mp3'), { media: [{ kind: 'audio', path: '/v/voice-a.mp3' }], text: '温柔女声，适合种草' })
  const both = optionMedia('/s/cover.webp 杂志感暖色 /s/demo.wav')
  assert.deepEqual(both.media.map(m => m.kind), ['image', 'audio'])
  assert.equal(both.text, '杂志感暖色')
  assert.deepEqual(optionMedia('在后台做，好了在这里说一声'), { media: [], text: '在后台做，好了在这里说一声' }, '纯文字选项不变')
  assert.deepEqual(optionMedia('约 ¥0.20 · 照原片构图出一张').media, [])
})

test('5a 第 6 项：本机路径走 api/file?path=，网址原样', () => {
  assert.equal(mediaUrl('/a b/1.jpg', 'http://127.0.0.1:8850/'), 'http://127.0.0.1:8850/api/file?path=%2Fa%20b%2F1.jpg')
  assert.equal(mediaUrl('https://x.test/a.png', 'http://h/'), 'https://x.test/a.png')
  assert.equal(mediaUrl('relative.png', 'http://h/'), '')
})

test('5a 第 6 项：答完的卡带上选中那一项的缩略图', () => {
  const calls = new Map([['c1', [{ id: 'style', question: '画风用哪套？', options: [{ label: '暖色杂志', description: '图：/s/warm.png' }, { label: '冷调极简', description: '图：/s/cold.png' }] }]]])
  const [card] = pairAskAnswers(calls, new Map([['c1', [{ id: 'style', selected: ['冷调极简'] }]]]))
  assert.equal(card.thumb, '/s/cold.png')
})
