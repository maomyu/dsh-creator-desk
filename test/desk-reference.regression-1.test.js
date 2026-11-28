import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'

// Regression: ISSUE-004 — the writing draft lost the reference uploaded to its study.
// Found by /qa on 2026-11-17
// Report: .gstack/qa-reports/qa-report-creator-desk-2026-11-17.md
test('an existing draft gets independent copies of the study video and frames, once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'desk-reference-handoff-'))
  const desk = new DeskStore(root)
  const sample = { platform: 'douyin', form: 'video', url: 'https://www.douyin.com/video/7681158779891556170', title: '参考视频' }
  const study = await desk.openStudy(sample)
  const idea = await desk.saveTopic({ title: '两镜视频', outline: ['封面', '结尾'], platform: 'douyin', studyId: study.id }, [sample])
  const legacyDraft = await desk.openDraft({ ideaId: idea.id })
  assert.equal(legacyDraft.refs.douyin, undefined)

  const upload = join(root, 'upload.mp4')
  const bytes = Buffer.from('local reference video')
  const frame = Buffer.from('first frame')
  await writeFile(upload, bytes)
  const currentStudy = await desk.saveReference(study.id, 'douyin', {
    file: upload,
    name: 'reference.mp4',
    duration: 8,
    shots: [{ start: 0, end: 3, frame }, { start: 3, end: 8, frame: Buffer.from('second frame') }],
  })
  const reopened = await desk.openDraft({ ideaId: idea.id })
  assert.equal(reopened.id, legacyDraft.id)
  const inherited = reopened.refs.douyin
  assert.notEqual(inherited.video, currentStudy.refs.douyin.video)
  assert.deepEqual(await readFile(inherited.video), bytes)
  assert.deepEqual(await desk.referenceFrame(reopened.id, 'douyin', 0), frame)
  assert.equal(inherited.shots.length, 2)

  await desk.clearReference(reopened.id, 'douyin')
  assert.deepEqual(await readFile(currentStudy.refs.douyin.video), bytes)
  assert.equal((await desk.openDraft({ ideaId: idea.id })).refs.douyin, undefined)
})
