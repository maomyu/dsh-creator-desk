import test from 'node:test'
import assert from 'node:assert/strict'
import { bgDoneLabel, doneRow } from '../src/shell/done-labels.js'

test('配旁白完成行用原型文案', () => {
  assert.equal(doneRow({ name: 'voice_narrate', input: { op: 'start' } }, { ok: true, projectId: 'p' }), '配旁白（我的声音）')
  assert.equal(bgDoneLabel('video_shot', { shot: 3 }), 'AI 生成第 3 镜')
})

test('工具报错时不出「· 完成」行', () => {
  assert.equal(doneRow({ name: 'voice_narrate', input: { op: 'start' } }, { error: { code: 'NO_OWN_VOICE' } }), '')
  assert.equal(doneRow({ name: 'voice_narrate', input: { op: 'start' }, isError: true }, {}), '')
  assert.equal(doneRow(null, {}), '')
})
