import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { Making } from '../src/making.js'

// Regression: ISSUE-005 — Hypit returned ten shots for a two-shot reference.
// Found by /qa on 2026-11-17
// Report: .gstack/qa-reports/qa-report-creator-desk-2026-11-17.md
test('wrong reference order and count cannot be imported or finalized', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'desk-remake-shots-'))
  const desk = new DeskStore(folder)
  const draft = await desk.openDraft({ platform: 'douyin' })
  await desk.saveReference(draft.id, 'douyin', {
    name: 'source.mp4',
    shots: [0, 1].map((i) => ({ start: i, end: i + 1, frame: Buffer.from('frame') })),
  })
  const notes = join(folder, 'project', 'notes')
  await mkdir(notes, { recursive: true })
  await desk.update((state) => {
    state.drafts[0].remake = { douyin: { project: join(folder, 'project') } }
  })
  const making = new Making({ desk, directory: folder, video: () => null })
  const broken = { shots: [0, 1, 2].map((ref) => ({ ref, mine: '镜头画面', source: 'code' })) }
  await writeFile(join(notes, 'remake-plan.json'), JSON.stringify(broken))
  const notice = await making.remakeState({ draftId: draft.id, platform: 'douyin' })
  assert.equal(notice.remake.imported, false)
  assert.match(notice.remake.error, /原片 2 镜，方案 3 镜/)
  assert.equal((await desk.draft(draft.id)).plans.douyin, undefined)
  const plan = (refs) => ({ shots: refs.map((ref) => ({ ref, mine: '镜头画面', source: 'code' })) })
  await assert.rejects(desk.savePlan(draft.id, 'douyin', plan([0, 0]), { final: true }), { code: 'REFERENCE_SHOT_MISMATCH' })
  await writeFile(join(notes, 'remake-plan.json'), JSON.stringify(plan([0, 1])))
  assert.equal((await making.remakeState({ draftId: draft.id, platform: 'douyin' })).remake.imported, true)
  assert.deepEqual((await desk.savePlan(draft.id, 'douyin', {}, { final: true })).plans.douyin.shots.map((shot) => shot.ref), [0, 1])
})

test('restarting original-video analysis keeps the current narration, its history and the backing track', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'desk-remake-audio-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const desk = new DeskStore(folder)
  const platform = 'xiaohongshu'
  const { id: draftId } = await desk.openDraft({ platform })
  const file = join(folder, 'reference.mp4')
  await writeFile(file, Buffer.from('    ftypmp42 test video'))
  await desk.saveReference(draftId, platform, { file, duration: 2, shots: [{ start: 0, end: 2, frame: Buffer.from('frame') }] })
  await desk.setKind(draftId, platform, { form: 'video' })
  await desk.saveVersion(draftId, platform, { title: '视频文案', shots: [{ line: '确认好的旁白。' }, { line: '第二段旁白。' }] })
  await desk.noteRemakeAudio(draftId, platform, 'narration', { file: join(folder, 'older.wav') })
  await desk.noteRemakeAudio(draftId, platform, 'narration', { file: join(folder, 'selected.wav') })
  await desk.noteRemakeAudio(draftId, platform, 'bgm', { file: join(folder, 'music.wav') })
  const project = join(folder, 'project')
  const audio = (await desk.draft(draftId)).remake[platform].audio
  const video = {
    version: 5,
    productionFor: () => ({
      supported: true, pending: new Map(), exclusive: (_id, _platform, analyze) => analyze(),
      state: () => ({ stage: 'idle' }),
    }),
    async createHypit() { return { project } },
    async hypitChatState() { return { running: false, messages: [] } },
    async hypitChat({ message }) {
      assert.match(message, /请沿用我的录屏/)
      assert.deepEqual((await desk.draft(draftId)).remake[platform].audio, audio)
      return { sessionId: 'video-session' }
    },
  }
  const making = new Making({ desk, directory: folder, video: () => video })
  await making.startRemake({ draftId, platform, brief: '请沿用我的录屏' })
  const remake = (await desk.draft(draftId)).remake[platform]
  assert.equal(remake.hypitSessionId, 'video-session')
  assert.deepEqual(remake.audio, audio)

  await writeFile(join(project, remake.manifest), JSON.stringify({
    requestId: remake.requestId, seconds: 1.5, analysis: '原片分析', treatment: '新片方案',
    timeline: [{ ref: 0, visual: '演示画面', purpose: '展示用法' }],
    shots: [{ ref: 0, time: '0–1.5s', mine: '新演示', source: 'code' }],
  }))
  const { remake: progress } = await making.remakeState({ draftId, platform })
  assert.equal(progress.analysis.ready, true)
  assert.match(progress.analysis.timeline, /0\.00–2\.00 秒/)
  const { plans } = await desk.draft(draftId)
  assert.equal(plans[platform].seconds, 1.5)
  assert.equal(plans[platform].shots[0].time, '0–1.5s')
})
