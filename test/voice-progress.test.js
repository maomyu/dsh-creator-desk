import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DeskStore } from '../src/desk.js'
import { thisWeek } from '../src/week.js'

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'wb5b-voice-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const desk = new DeskStore(directory)
  const { id } = await desk.openDraft({ platform: 'douyin', title: '下班后 30 秒复习法' })
  return { desk, id }
}

test('配音进行中的稿子在本周显示「配音中…」，配完或失败就清掉', async t => {
  const { desk, id } = await fixture(t)
  const wed = new Date(2026, 10, 18, 12)
  assert.deepEqual(thisWeek(await desk.load(), wed).running, [])

  assert.deepEqual(await desk.noteVoiceProgress({ draftId: id, platform: 'douyin', state: 'running', label: '1 / 3 段' }), { ok: true, state: 'running' })
  const week = thisWeek(await desk.load(), wed)
  assert.deepEqual(week.running.map((r) => r.type), ['voice'])
  assert.equal(week.running[0].text, '《下班后 30 秒复习法》配音中…')
  assert.equal(week.running[0].note, '视频 · 1 / 3 段 · 声音工作台')
  assert.deepEqual(week.waiting, [], '进行中的配音不算等你处理')

  assert.deepEqual(await desk.noteVoiceProgress({ draftId: id, platform: 'douyin', state: 'done' }), { ok: true, state: 'done' })
  assert.equal((await desk.draft(id)).voice, undefined)
  assert.deepEqual(thisWeek(await desk.load(), wed).running, [])

  await desk.noteVoiceProgress({ draftId: id, platform: 'douyin', state: 'running', label: '0 / 2 段' })
  assert.equal(thisWeek(await desk.load(), wed).running.length, 1)
  await desk.noteVoiceProgress({ draftId: id, platform: 'douyin', state: 'failed' })
  assert.deepEqual(thisWeek(await desk.load(), wed).running, [])
})

test('标记只认 running|done|failed，稿子不在或没给 draftId 时不报错', async t => {
  const { desk, id } = await fixture(t)
  assert.deepEqual(await desk.noteVoiceProgress({ draftId: 'draft-没有这篇', state: 'running' }), { ok: false })
  assert.deepEqual(await desk.noteVoiceProgress({ state: 'running' }), { ok: false })
  assert.deepEqual(await desk.noteVoiceProgress(), { ok: false })

  await desk.noteVoiceProgress({ draftId: id, state: 'running' })
  assert.equal((await desk.draft(id)).voice.state, 'running')
  assert.equal((await desk.draft(id)).voice.label, '')

  await desk.noteVoiceProgress({ draftId: id, state: '看不懂' })
  assert.equal((await desk.draft(id)).voice, undefined, '其他状态按结束处理')
})
