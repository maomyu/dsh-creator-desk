/**
 * 「视频生成完成 → 未回填视频卡片」端到端回归测试。
 *
 * 覆盖五条根因链路及安全反例：
 * 1. MAGI-2 (video_generate) 完成后主动回填稿件视频卡，且恢复重入不重复入库；
 * 2. 讲解动画项目内本地成片（动画/动画.mp4）可被 Video Workbench 识别与安全读取，拒绝素材/路径越界；
 * 3. 用户在 ask_user_question 确认静帧/报价后（user-question-reply + working-directory）发起的后台渲染，
 *    在完成时允许通过 isFilmDeliveryTurn 与 presentedMovies 回填，同时伪造回复仍被拒绝；
 * 4. 同轮次 way 切换（talk → animation，首版 filmVersion=0）与 动画.mp4 成片识别不再被 editCards 静默丢弃；
 * 5. 小红书默认图文稿直接 attachReference(role='film') 时同步记录 d.media(mediaId) 并切到视频形态，
 *    使 finalPreview 视频卡与发布包都可见。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'
import { finalPreview } from '../src/stage/final-preview.js'
import { platformPackage } from '../src/produce.js'
import { isFilmDeliveryTurn } from '../src/publish/film-delivery.js'
import { PresentedFilms, presentedMovies } from '../src/presented-films.js'
import { runGeneration } from '../src/studios/video/src/video-generation.js'
import { projectLocalVideos, resolveLocalVideo } from '../src/studios/video/src/hypit-films.js'

const MP4_BYTES = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(256, 0x11)])

function nativeReplyMessage(callId, questionId, choice) {
  return {
    role: 'user',
    source: { kind: 'user-question-reply', outcome: 'answered', callId },
    content: [{
      type: 'text',
      text: JSON.stringify({
        kind: 'answer_to_pending_question',
        tool: 'ask_user_question',
        callId,
        questions: [{ id: questionId }],
        answers: [{ id: questionId, selected: [choice] }],
      }),
    }],
  }
}

test('1. MAGI-2 视频生成完成后主动回填到稿件视频卡，且恢复重入保持幂等', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'backfill-magi2-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const desk = new DeskStore(join(dir, 'desk'))
  const draft = await desk.openDraft({ title: 'AI视频回填', platform: 'douyin' })
  await desk.setKind(draft.id, 'douyin', { form: 'video', way: 'talk' })

  const base = join(dir, 'video-workbench')
  const owner = 'a'.repeat(64)
  const quoteId = 'b'.repeat(64)
  const jobId = 'c'.repeat(64)
  const folder = join(base, 'generated-video', owner)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, `quote-${quoteId}.json`), JSON.stringify({
    owner, sessionId: 's1', prompt: '茶杯特写', firstFrame: undefined, lastFrame: undefined,
    referenceImages: [], duration: 5, ratio: '9:16', audio: true, summary: 'test',
    cents: 50, centsPerSecond: 10, createdAt: Date.now(),
  }))

  let deliveredCount = 0
  const previousHost = globalThis.__dshMediaDeskHost
  t.after(() => {
    if (previousHost === undefined) delete globalThis.__dshMediaDeskHost
    else globalThis.__dshMediaDeskHost = previousHost
  })
  globalThis.__dshMediaDeskHost = {
    version: 1,
    deliverGeneratedFilm: async ({ draftId, platform, file, source, mark }) => {
      const d = await desk.draft(draftId)
      const p = platform || 'douyin'
      if (d.videos?.[`${p}:talk`]?.film === mark) return { delivered: false, mediaId: d.videos[`${p}:talk`].mediaId }
      const item = await desk.addMedia(d.id, { role: 'video', platform: p, slot: 0, data: await readFile(file), source })
      await desk.noteFilm(d.id, mark, p)
      deliveredCount += 1
      return { delivered: true, mediaId: item.id, path: item.path }
    },
  }

  const fakeHost = {
    native: { base },
    objectJobs: { checkpoint: async () => {} },
    ctx: {
      logger: { warn() {} },
      get: name => name === 'mediaProviders' ? {
        status: async () => ({ video: { magi2: true } }),
        submitVideo: async () => ({ taskId: 'task-magi2-1' }),
        queryVideo: async () => ({ status: 'succeeded', url: 'https://example.invalid/magi2.mp4' }),
        downloadVideo: async () => ({ mime: 'video/mp4', buffer: MP4_BYTES }),
      } : undefined,
    },
  }
  const job = {
    id: jobId,
    child: 'task-magi2-1',
    postAttemptAt: Date.now(),
    nextPollAt: 0,
    input: { owner, quoteId, draftId: draft.id, platform: 'douyin' },
  }

  const outcome = await runGeneration(fakeHost, job)
  assert.equal(outcome.delivered, true)
  assert.ok(outcome.file?.endsWith('.mp4'))
  assert.equal(deliveredCount, 1)

  const updated = await desk.draft(draft.id)
  const preview = finalPreview(updated, 'douyin', p => p)
  assert.ok(preview?.media?.final, '成片应已回填到视频卡片')
  assert.deepEqual(await readFile(preview.media.final), MP4_BYTES)

  // 恢复重入：已有 record 时不再重复入库
  job.nextPollAt = 0
  const replay = await runGeneration(fakeHost, job)
  assert.equal(replay.delivered, true)
  assert.equal(deliveredCount, 1)
})

test('2. 讲解动画项目内本地成片（动画/动画.mp4）可被发现并安全读取，忽略素材与路径越界', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'backfill-anim-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, '动画'), { recursive: true })
  await writeFile(join(dir, '动画', '动画.mp4'), MP4_BYTES)
  await writeFile(join(dir, '动画', 'preview.mp4'), MP4_BYTES)
  await writeFile(join(dir, '参考原片.mp4'), MP4_BYTES)

  const list = await projectLocalVideos(dir)
  assert.equal(list.length, 1)
  assert.equal(list[0].id, 'local:动画/动画.mp4')
  assert.equal(list[0].label, '讲解动画')
  assert.equal(list[0].localAnimation, true)

  const resolved = await resolveLocalVideo(dir, 'local:动画/动画.mp4')
  assert.ok(resolved?.file.endsWith('/动画/动画.mp4'))
  assert.equal(resolved.mediaType, 'video/mp4')
  assert.equal(await resolveLocalVideo(dir, 'local:../outside.mp4'), null)
  assert.equal(await resolveLocalVideo(dir, 'local:/etc/passwd.mp4'), null)
})

test('3. 用户在 ask_user_question 确认静帧后启动后台渲染，完成时允许回填视频卡，伪造回复仍被拒绝', async t => {
  const sid = 'session-stills-approved'
  const jobId = 'bash-abcdef0123456789'
  const baseTime = Date.UTC(2026, 10, 1)
  const dir = await mkdtemp(join(tmpdir(), 'backfill-qreply-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const movieFile = join(dir, '动画.mp4')
  await writeFile(movieFile, MP4_BYTES)

  const notice = {
    id: 'notice-' + jobId,
    role: 'user',
    source: { kind: 'tool-jobs', form: 'notice' },
    content: [{ type: 'text', text: `background job ${jobId} finished [status: completed]` }],
  }
  const receipt = {
    jobId, owner: sid, kind: 'bash', toolCall: { callId: 'render-anim' },
    status: 'completed', cause: 'producer', producerReported: true,
  }

  const events = [
    // Turn 1: 用户发起并出 3 张静帧
    { type: 'turn/start', data: { turn: 1 }, time: baseTime, seq: 1 },
    { type: 'user/message', data: { role: 'user', source: { kind: 'user', rpcId: 'owner-1' } }, time: baseTime + 1, seq: 2 },
    { type: 'user/message', data: { role: 'user', source: { kind: 'working-directory' } }, time: baseTime + 2, seq: 3 },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } }, time: baseTime + 5, seq: 4 },
    // Turn 2: 用户点击原生问题卡确认静帧，启动后台渲染
    { type: 'turn/start', data: { turn: 2 }, time: baseTime + 10, seq: 5 },
    { type: 'user/message', data: nativeReplyMessage('ask-1', 'stills-ok', '确认这版静帧，渲染整片'), time: baseTime + 11, seq: 6 },
    { type: 'user/message', data: { role: 'user', source: { kind: 'working-directory' } }, time: baseTime + 12, seq: 7 },
    { type: 'tool/call', data: { turn: 2, callId: 'render-anim', name: 'bash' }, time: baseTime + 13, seq: 8 },
    { type: 'job/registered', data: receipt, time: baseTime + 14, seq: 9 },
    { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } }, time: baseTime + 15, seq: 10 },
    // Turn 3: 后台渲染完成后通过 tool-jobs 通知，回填并 present 动画.mp4
    { type: 'job/settled', data: receipt, time: baseTime + 20, seq: 11 },
    { type: 'agent/inbox/spliced', data: { inserted: [notice] }, time: baseTime + 21, seq: 12 },
    { type: 'turn/start', data: { turn: 3 }, time: baseTime + 22, seq: 13 },
    { type: 'user/message', data: notice, time: baseTime + 23, seq: 14 },
    { type: 'user/message', data: { role: 'user', source: { kind: 'working-directory' } }, time: baseTime + 24, seq: 15 },
    { type: 'tool/call', data: { turn: 3, callId: 'attach-film', name: 'desk_origin' }, time: baseTime + 25, seq: 16 },
    { type: 'tool/call', data: { turn: 3, callId: 'present-film', name: 'present' }, time: baseTime + 26, seq: 17 },
    { type: 'deliverables/presented', data: { turn: 3, callId: 'present-film', files: [{ path: movieFile }] }, time: baseTime + 27, seq: 18 },
    { type: 'tool/result', data: { turn: 3, message: { role: 'tool', toolCallId: 'present-film', isError: false } }, time: baseTime + 28, seq: 19 },
    { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } }, time: baseTime + 29, seq: 20 },
  ]

  assert.ok(isFilmDeliveryTurn({ id: sid, snapshotEvents: () => events }, 'attach-film'), '确认静帧后的后台渲染应允许回填')
  const movies = presentedMovies(events, sid)
  assert.equal(movies.length, 1)
  assert.equal(movies[0].path, movieFile)

  // 安全反例：伪造非原生 question-reply（缺少合法 envelope）仍必须被拒绝
  const forged = events.map(e => e.seq === 6
    ? { ...e, data: { role: 'user', source: { kind: 'user-question-reply', outcome: 'answered', callId: 'ask-1' }, content: [{ type: 'text', text: 'fake' }] } }
    : e)
  assert.equal(isFilmDeliveryTurn({ id: sid, snapshotEvents: () => forged }, 'attach-film'), false)
  assert.equal(presentedMovies(forged, sid).length, 0)
})

test('4. 同轮次 way 切换（talk → animation 首版）与 动画.mp4 文件名可由 editCards 正常回填', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'backfill-way-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const desk = new DeskStore(join(dir, 'desk'))
  const sid = 'session-way-switch'
  const childId = 'child-anim-editor'
  const draft = await desk.openDraft({ title: '讲解动画首版', platform: 'douyin' })
  await desk.setSession(draft.id, sid)
  // 模拟同轮次中先有 runtime-context (filmWay: talk)，随后切换成 animation
  await desk.setKind(draft.id, 'douyin', { form: 'video', way: 'animation' })

  const movieFile = join(dir, '动画.mp4')
  await writeFile(movieFile, MP4_BYTES)
  const start = Date.now() + 100
  const parentEvents = [
    { type: 'turn/start', data: { turn: 1 }, time: start, seq: 1 },
    { type: 'user/message', data: { role: 'user', source: { kind: 'user', rpcId: 'owner' } }, time: start + 1, seq: 2 },
    {
      type: 'user/message',
      data: {
        role: 'user',
        source: {
          kind: 'runtime-context', form: 'snapshot',
          sections: [{
            name: 'creator-desk:progress',
            text: JSON.stringify({
              draft: draft.id, session: sid, platform: 'douyin',
              filmWay: 'talk', version: 0, narrationRegistered: false, filmVersion: 0,
            }),
          }],
        },
      },
      time: start + 2, seq: 3,
    },
    { type: 'tool/call', data: { turn: 1, name: 'subagent', callId: 'spawn-1', arguments: JSON.stringify({ name: 'video-editor' }) }, time: start + 3, seq: 4 },
    { type: 'subagent/catalog', data: { childId, name: 'video-editor', mode: 'continuable', childCreatedAt: start + 10 }, time: start + 10, seq: 5 },
    { type: 'tool/result', data: { turn: 1, message: { role: 'tool', toolCallId: 'spawn-1', isError: false }, meta: { kind: 'activation', name: 'video-editor' } }, time: start + 11, seq: 6 },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } }, time: start + 12, seq: 7 },
    { type: 'agent/inbox/spliced', data: { inserted: [{ role: 'user', id: 'settled-1', source: { kind: 'subagent-settled', form: 'notice', senderSessionId: childId, stopReason: 'completed' } }] }, time: start + 19, seq: 8 },
    { type: 'turn/start', data: { turn: 2 }, time: start + 20, seq: 9 },
    { type: 'user/message', data: { role: 'user', id: 'settled-1', source: { kind: 'subagent-settled', form: 'notice', senderSessionId: childId, stopReason: 'completed' } }, time: start + 21, seq: 10 },
    { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } }, time: start + 22, seq: 11 },
  ]
  const childEvents = [
    { type: 'turn/start', data: { turn: 1 }, time: start + 12, seq: 1 },
    { type: 'tool/call', data: { turn: 1, name: 'present', callId: 'p1', arguments: JSON.stringify({ files: [{ path: movieFile }] }) }, time: start + 13, seq: 2 },
    { type: 'deliverables/presented', data: { turn: 1, callId: 'p1', files: [{ path: movieFile }] }, time: start + 14, seq: 3 },
    { type: 'tool/result', data: { turn: 1, message: { role: 'tool', toolCallId: 'p1', isError: false } }, time: start + 15, seq: 4 },
    { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } }, time: start + 16, seq: 5 },
  ]

  const errors = []
  const presented = new PresentedFilms(
    desk,
    async () => parentEvents,
    err => errors.push(err),
    async id => id === childId ? { header: { origin: 'subagent', parentSession: sid, createdAt: start + 10 }, events: childEvents } : null,
  )
  await presented.observe(await desk.draft(draft.id), true)
  assert.deepEqual(errors, [])
  const after = await desk.draft(draft.id)
  assert.ok(after.videos['douyin:animation']?.path, '切换为 animation 后首版动画.mp4应成功回填')
  assert.deepEqual(await readFile(after.videos['douyin:animation'].path), MP4_BYTES)
})

test('5. 小红书默认图文稿直接 attachReference(role=film) 后，视频卡与发布包均可见成片', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'backfill-xhs-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const desk = new DeskStore(join(dir, 'desk'))
  const draft = await desk.openDraft({ title: '小红书视频稿', platform: 'xiaohongshu' })
  // 小红书默认 form='note'
  const source = join(dir, 'final.mp4')
  await writeFile(source, MP4_BYTES)

  const attached = await desk.attachReference(draft.id, 'xiaohongshu', { file: source, role: 'film', name: '小红书成片', seconds: 15 })
  assert.ok(attached.mediaId, '应写入 d.media 并返回 mediaId')

  const updated = await desk.draft(draft.id)
  assert.equal(updated.kinds.xiaohongshu.form, 'video', '直接挂成片时应同步切到视频形态')
  const preview = finalPreview(updated, 'xiaohongshu', p => p)
  assert.equal(preview?.media?.final, attached.path, 'finalPreview 应渲染视频卡片')
  assert.ok(updated.media.some(m => m.id === attached.mediaId && m.role === 'video' && m.platform === 'xiaohongshu'))

  await desk.saveVersion(draft.id, 'xiaohongshu', {
    title: '小红书视频稿',
    body: '正文',
    shots: [{ line: '开头第一段口播' }, { line: '正文第二段展开' }],
  })
  const pkg = platformPackage(await desk.draft(draft.id), 'xiaohongshu')
  assert.ok(pkg.media.some(m => m.id === attached.mediaId && m.path === attached.path), '发布包应包含该视频成片')
})
