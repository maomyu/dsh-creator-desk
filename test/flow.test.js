/**
 * 成稿流程（插件规划/39b）：形式和做法、定稿这道闸、画风三选、复刻方案的画面来源、
 * 对稿，以及交给生图工作台 / 视频工作台时带过去的东西。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { DeskStore } from '../src/desk.js'
import { ALWAYS_SWAP, bodyKey, cleanPlan, compareTalk, filmOf, hypitBrief, isVersionFinal, jobOf, kindOf, packageState, pictureGate, planNeeds, stepsOf, talkStats } from '../src/flow.js'
import { Making } from '../src/making.js'
import { makePictures, platformPackage } from '../src/produce.js'

const png = (seed = 1) => { const h = Buffer.alloc(25); h.writeUInt32BE(13, 0); h.write('IHDR', 4); h.writeUInt32BE(10 + seed, 8); h.writeUInt32BE(10, 12); h[16] = 8; h[17] = 2; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), h, deflateSync(Buffer.alloc(8 + seed))]) }
const mp4 = () => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(64)])
const card = (source = {}) => ({
  schema: 1, id: 't1', title: '冷萃', headlines: ['a', 'b', 'c'], hook: '钩子', outline: ['一', '二', '三', '四'], materials: [], platform: 'douyin', reason: '事实',
  sources: [{ platform: 'douyin', url: 'https://www.douyin.com/video/7400000000000000001', title: '一杯不苦的冷萃', author: '豆子实验室', tags: [], form: 'video', spoken: true, sampledAt: '2026-11-15T03:00:00Z', ...source }],
  research: { id: 's', title: '冷萃' }, createdAt: '2026-11-15T03:00:00Z',
})
const SHOTS = [{ line: '你做的冷萃发苦，九成是这一步做错了。' }, { line: '不是豆子的问题，是你磨得太细。' }, { line: '冷萃要磨到粗砂糖那么粗。' }, { line: '比例我写在评论区，今晚就试试。' }]
async function setup(source) {
  const dir = await mkdtemp(join(tmpdir(), 'desk-flow-'))
  const desk = new DeskStore(dir)
  const idea = await desk.receiveTopic(card(source))
  const d = await desk.openDraft({ ideaId: idea.id })
  return { dir, desk, d }
}
const states = (draft, p) => Object.fromEntries(stepsOf(draft, p).map((s) => [s.id, s.state]))

test('形式和做法：按原作自动选；图文和视频各存各的版本；旧稿子照常能读', async () => {
  const { desk, d, dir } = await setup()
  // The original is a spoken Douyin video: 抖音 starts as 网感口播, 小红书 stays 图文.
  assert.deepEqual(kindOf(d, 'douyin'), { form: 'video', way: 'talk', key: 'douyin' })
  assert.equal(kindOf(d, 'xiaohongshu').form, 'note')
  await desk.saveVersion(d.id, 'douyin', { title: '口播', shots: SHOTS })
  await desk.setKind(d.id, 'douyin', { form: 'note' })
  await desk.saveVersion(d.id, 'douyin', { title: '图文', body: '正文', pages: [{ heading: '封面' }, { heading: '第二页' }] })
  let cur = await desk.draft(d.id)
  assert.equal(cur.versions.douyin.length, 1, 'the video version is untouched')
  assert.equal(cur.versions[bodyKey('douyin', 'note')].length, 1)
  assert.equal(cur.versions['douyin:note'][0].body.pages.length, 2)
  // desk_write can say which form a version is; it switches the platform to that form.
  await desk.saveVersion(d.id, 'xiaohongshu', { title: '小红书视频', shots: SHOTS, form: 'video', way: 'clone' })
  cur = await desk.draft(d.id)
  assert.deepEqual(kindOf(cur, 'xiaohongshu'), { form: 'video', way: 'clone', key: 'xiaohongshu:video' })
  // 不出镜成片 is no longer a new choice (0.5): neither the page nor desk_write can pick it.
  await assert.rejects(desk.setKind(d.id, 'xiaohongshu', { way: 'free' }), { code: 'BAD_WAY' })
  cur = await desk.saveVersion(d.id, 'xiaohongshu', { title: '小红书视频', shots: SHOTS, form: 'video', way: 'free' })
  assert.equal(kindOf(cur, 'xiaohongshu').way, 'clone', 'a free way from the assistant is ignored')
  await assert.rejects(desk.setKind(d.id, 'wechat', { form: 'video' }), { code: 'BAD_FORM' })
  // A file written before forms existed.
  const raw = JSON.parse(await readFile(join(dir, 'desk.json'), 'utf8'))
  const old = raw.drafts[0]
  for (const k of ['kinds', 'finals', 'looks', 'plans', 'packs', 'jobs', 'videos']) delete old[k]
  delete old.versions['douyin:note']; delete old.versions['xiaohongshu:video']; delete old.current['douyin:note']; delete old.current['xiaohongshu:video']
  old.videoJob = { studio: 'hypit', project: '/p', at: 'x' }
  await writeFile(join(dir, 'desk.json'), JSON.stringify(raw))
  const again = await new DeskStore(dir).draft(d.id)
  assert.equal(again.versions.douyin[0].body.shots.length, 4)
  assert.deepEqual(again.versions['douyin:note'], [])
  assert.equal(again.jobs.douyin.project, '/p')
  // An old job (no way recorded) still shows for the way that uses its studio.
  await desk.setKind(d.id, 'douyin', { form: 'video', way: 'clone' })
  assert.equal(jobOf(await new DeskStore(dir).draft(d.id), 'douyin').project, '/p')
  // An older draft made as 不出镜成片 keeps it and stays readable.
  const raw2 = JSON.parse(await readFile(join(dir, 'desk.json'), 'utf8'))
  raw2.drafts[0].kinds.douyin = { form: 'video', way: 'free' }
  await writeFile(join(dir, 'desk.json'), JSON.stringify(raw2))
  assert.equal(kindOf(await new DeskStore(dir).draft(d.id), 'douyin').way, 'free')
  await desk.setKind(d.id, 'douyin', { way: 'free' })
  await desk.setKind(d.id, 'douyin', { way: 'talk' })
  assert.equal(jobOf(await new DeskStore(dir).draft(d.id), 'douyin'), null)
})

test('定稿是一道闸：没定稿后面都锁着；改了稿子要重新定；没定稿不能做图', async () => {
  const { desk, d } = await setup()
  await desk.saveVersion(d.id, 'douyin', { title: '口播', shots: SHOTS })
  let cur = await desk.draft(d.id)
  assert.deepEqual(states(cur, 'douyin'), { copy: 'now', record: 'locked', cut: 'locked', cover: 'locked', ship: 'locked' })
  assert.match(talkStats(cur.versions.douyin[0].body), /^\d+ 字 · 约 \d+ 秒 · 钩子 \d+ 字/)
  assert.throws(() => pictureGate(cur, 'douyin', 'cover', [0]), { code: 'NOT_FINAL' })
  cur = await desk.setFinal(d.id, 'douyin')
  assert.equal(isVersionFinal(cur, 'douyin'), true)
  assert.equal(states(cur, 'douyin').copy, 'done')
  assert.equal(states(cur, 'douyin').record, 'now')
  assert.doesNotThrow(() => pictureGate(cur, 'douyin', 'cover', [0]))
  // The user types into the page: a new version by the user, and the gate closes again.
  const making = new Making({ desk, directory: '/tmp', video: () => null, image: () => null, radar: () => null })
  cur = await making.edit({ id: d.id, platform: 'douyin', body: { shots: [...SHOTS.slice(0, 3), { line: '今晚就泡一瓶。' }] }, note: '改了结尾' })
  assert.equal(cur.versions.douyin.at(-1).by, 'user')
  assert.equal(cur.versions.douyin.at(-1).body.title, '口播', 'fields not edited are kept')
  assert.equal(states(cur, 'douyin').copy, 'now')
  assert.equal(states(cur, 'douyin').record, 'locked')
  assert.equal(isVersionFinal(cur, 'douyin'), false, '展示与制作门槛必须一致：新版本不能沿用旧定稿标记')
  cur = await desk.step(d.id, 'douyin', -1)
  assert.equal(isVersionFinal(cur, 'douyin'), true, '回到真正定稿的版本才恢复定稿状态')
  assert.equal(isVersionFinal(cur, 'wechat'), false)
})

test('图文画风：风格库先出封面，跟对标只用稿件的本机素材', async () => {
  const { desk, d } = await setup({ platform: 'xiaohongshu', form: 'image', spoken: false, url: 'https://www.xiaohongshu.com/explore/6aa421eb000000002502fbd1' })
  await desk.saveVersion(d.id, 'xiaohongshu', { title: '图文', body: '正文', pages: [{ heading: '封面' }, { heading: '二' }, { heading: '三' }] })
  await desk.setFinal(d.id, 'xiaohongshu')
  const calls = []
  const studio = { version: 2, generate: async (r) => { calls.push(r); return { images: [{ buffer: png(calls.length), mime: 'image/png' }], product: 'Seedream' } } }
  const fetched = []
  const radar = { version: 3, source: async ({ url }) => ({ images: ['https://sns-i1.rednotecdn.com/a.jpg', 'https://sns-i1.rednotecdn.com/b.jpg'], cover: '', url }), image: async ({ url }) => { fetched.push(url); return { buffer: png(9), mime: 'image/png' } } }
  await assert.rejects(desk.setLook(d.id, 'xiaohongshu', { from: 'library' }), { code: 'NO_STYLE' })
  await desk.setLook(d.id, 'xiaohongshu', { from: 'library', style: 'style-magazine', title: '杂志大字' })
  let cur = await desk.draft(d.id)
  assert.throws(() => pictureGate(cur, 'xiaohongshu', 'page', [1, 2]), { code: 'LOOK_FIRST' })
  assert.doesNotThrow(() => pictureGate(cur, 'xiaohongshu', 'page', [0]), 'one sample first')
  await makePictures({ desk, studio, radar, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [0] })
  assert.equal(calls[0].style, 'style-magazine')
  assert.equal(calls[0].referenceImages, undefined, 'nothing to match yet')
  await desk.setLook(d.id, 'xiaohongshu', { from: 'library', style: 'style-magazine', title: '杂志大字', confirmed: true })
  cur = await desk.draft(d.id)
  assert.equal(states(cur, 'xiaohongshu').look, 'done')
  await makePictures({ desk, studio, radar, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [1] })
  assert.equal(calls[1].style, 'style-magazine')
  assert.equal(calls[1].referenceImages.length, 1, 'the confirmed cover keeps the set together')
  assert.match(calls[1].referenceImages[0], /^data:image\/png;base64,/)
  // The supplied link is provenance; only the pictures saved in the draft feed generation.
  await desk.setLook(d.id, 'xiaohongshu', { from: 'source', confirmed: false })
  await assert.rejects(makePictures({ desk, studio, radar, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [0] }), { code: 'NO_SOURCE_PICTURES' })
  assert.equal(calls.length, 2, 'nothing was generated before originals were uploaded')
  await desk.saveReferenceImages(d.id, 'xiaohongshu', { images: [png(7), png(8)] })
  await makePictures({ desk, studio, radar, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [0] })
  assert.equal(calls[2].style, undefined)
  assert.equal(calls[2].referenceImages.length, 2)
  assert.deepEqual(fetched, [])
  assert.match(calls[2].prompt, /只学风格，不复制/)
  cur = await desk.draft(d.id)
  assert.equal(cur.media.filter((m) => m.role === 'page').length, 2, 'only the made pictures are kept; references are not')
  assert.equal(platformPackage(cur, 'xiaohongshu').media.length, 2)
  // The user's own reference pictures come first: the radar is not asked, and they never go into the package.
  await desk.addMedia(d.id, { role: 'lookref', platform: 'xiaohongshu', slot: 0, data: png(20), source: '上传' })
  fetched.length = 0
  await makePictures({ desk, studio, radar, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [0] })
  assert.equal(calls.at(-1).referenceImages.length, 1)
  assert.deepEqual(fetched, [], 'no download when the user gave their own')
  cur = await desk.draft(d.id)
  assert.equal(platformPackage(cur, 'xiaohongshu').media.length, 2)
  assert.equal(packageState(cur, 'xiaohongshu').stale, false, 'a reference picture does not make the package stale')
})

test('跟对标不需要雷达：没有对标卡也能选，靠用户自己上传的图', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-flow-'))
  const desk = new DeskStore(dir)
  const d = await desk.openDraft({ title: '自己的选题' })
  await desk.setKind(d.id, 'xiaohongshu', { form: 'note' })
  await desk.saveVersion(d.id, 'xiaohongshu', { title: '图文', body: '正文', pages: [{ heading: '封面' }, { heading: '二' }] })
  await desk.setFinal(d.id, 'xiaohongshu')
  await desk.setLook(d.id, 'xiaohongshu', { from: 'source' })
  const calls = []
  const studio = { version: 2, generate: async (r) => { calls.push(r); return { images: [{ buffer: png(calls.length), mime: 'image/png' }] } } }
  await assert.rejects(makePictures({ desk, studio, radar: null, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [0] }), { code: 'NO_SOURCE_PICTURES', message: /把原图发到当前对话/ })
  await desk.addMedia(d.id, { role: 'lookref', platform: 'xiaohongshu', slot: 0, data: png(3), source: '上传' })
  await desk.addMedia(d.id, { role: 'lookref', platform: 'xiaohongshu', slot: 1, data: png(4), source: '上传' })
  await makePictures({ desk, studio, radar: null, draftId: d.id, platform: 'xiaohongshu', role: 'page', slots: [0] })
  assert.equal(calls[0].referenceImages.length, 2)
})

test('复刻方案：每一镜标明画面怎么来；台词和画面一定重做；本地素材没传齐不能开始；交给 Hypit 的方案带着来源', async () => {
  const { desk, d, dir } = await setup()
  await desk.setKind(d.id, 'douyin', { way: 'clone' })
  const plan = { seconds: 30, keep: ['钩子类型：先说结果'], swap: ['案例：办公室保温杯版', ALWAYS_SWAP[0]], shots: [
    { time: '0–3s', theirs: '冷萃倒进冰杯', mine: '保温杯倒出冷萃', line: '早上到工位，倒出来就能喝。', source: 'upload', asset: '保温杯实拍' },
    { time: '3–9s', mine: '两杯并排', line: '左边这杯苦。', source: 'image' },
    { time: '9–15s', mine: '三张数字卡', line: '记三个数。', source: 'code' },
    { time: '15–20s', mine: '冷萃滴落', line: '滤两遍。', source: 'video' },
    { time: '20–24s', mine: '结尾卡', line: '今晚就泡。', source: 'nonsense' },
  ] }
  const clean = cleanPlan(plan)
  assert.deepEqual(clean.swap.slice(0, 2), ALWAYS_SWAP, 'the two fixed items are always there, once')
  assert.equal(clean.swap.length, 3)
  assert.equal(clean.shots[4].source, 'image', 'an unknown source falls back to a picture')
  let cur = await desk.savePlan(d.id, 'douyin', plan)
  assert.deepEqual(planNeeds(cur.plans.douyin).count, { code: 1, image: 2, video: 1, upload: 1 })
  assert.equal(planNeeds(cur.plans.douyin).paid, 3)
  assert.equal(states(cur, 'douyin').plan, 'now')
  assert.equal(states(cur, 'douyin').make, 'locked')
  // The user changes one shot from generated video to code: cheaper, and the plan is a draft again.
  cur = await desk.savePlan(d.id, 'douyin', { shots: cur.plans.douyin.shots.map((s, i) => (i === 3 ? { ...s, source: 'code' } : s)) })
  assert.equal(planNeeds(cur.plans.douyin).count.video, 0)
  cur = await desk.savePlan(d.id, 'douyin', {}, { final: true })
  assert.equal(states(cur, 'douyin').make, 'now')

  const made = []
  const video = { version: 4, createHypit: async (r) => { made.push(r); return { project: '/Users/x/Hypit/p', name: 'p' } }, hypitState: async () => ({ stage: 'check', counts: {}, film: false, executable: { found: true }, runtime: { ready: false, note: '' } }), latestFilm: async () => null }
  const making = new Making({ desk, directory: dir, video: () => video, image: () => null, radar: () => null })
  await assert.rejects(making.startHypit({ draftId: d.id, platform: 'douyin' }), { code: 'ASSETS_MISSING' })
  await desk.addMedia(d.id, { role: 'asset', platform: 'douyin', slot: 0, data: mp4() })
  const out = await making.startHypit({ draftId: d.id, platform: 'douyin' })
  assert.equal(out.project, '/Users/x/Hypit/p')
  const brief = made[0].brief
  assert.match(brief, /来源：本地素材（素材：.*asset-.*\.mp4）/)
  assert.match(brief, /来源：代码绘制/)
  assert.match(brief, /代码绘制 2 镜、AI 生成图片 2 镜、AI 生成视频 0 镜、本地素材 1 镜/)
  assert.match(brief, /不使用原片的任何画面或声音/)
  assert.match(made[0].task, /先报范围和花费，等我确认/)
  cur = await desk.draft(d.id)
  assert.deepEqual([jobOf(cur, 'douyin').studio, jobOf(cur, 'douyin').project], ['hypit', '/Users/x/Hypit/p'])
  // Switching the way shows that way's own job: the remake's project is not the talking head's.
  cur = await desk.setKind(d.id, 'douyin', { way: 'talk' })
  assert.equal(jobOf(cur, 'douyin'), null)
  assert.equal(Object.fromEntries(stepsOf(cur, 'douyin').map((s) => [s.id, s.done])).record, false)
  cur = await desk.setKind(d.id, 'douyin', { way: 'clone' })
  assert.equal(jobOf(cur, 'douyin').project, '/Users/x/Hypit/p')
  const state = await making.jobState({ draftId: d.id, platform: 'douyin' })
  assert.equal(state.hypit.stage, 'check')
  assert.equal(hypitBrief({ title: 't', platform: '抖音', seconds: 20, body: { shots: SHOTS } }).includes('## 分镜'), true)
})

test('网感口播：定稿后才能交给视频工作台；整片包装把母画风带过去；录音和稿子逐句对', async () => {
  const { desk, d, dir } = await setup()
  await desk.saveVersion(d.id, 'douyin', { title: '口播', shots: SHOTS })
  const got = []
  const video = {
    version: 4,
    importTalk: async (r) => { got.push(r); return { project: 'clip-1', title: r.title } },
    setTalkVisual: async (r) => { got.push(r); return r },
    talkState: async () => ({ status: 'ready', progress: 1, title: '口播', versions: 0, error: '', sentences: [
      { start: 0, end: 3, text: SHOTS[0].line, deleted: false }, { start: 3, end: 5, text: '呃这句我重新说一下', deleted: false },
      { start: 5, end: 8, text: '冷萃要磨得粗一点才行。', deleted: false }, { start: 8, end: 11, text: SHOTS[3].line, deleted: false }, { start: 11, end: 12, text: '删掉的一句废话', deleted: true },
    ] }),
    latestFilm: async () => null,
    artStyles: async () => ({ styles: [{ id: 'F03', name: '编辑出版', familyName: '出版', definition: '', previewFile: '', branches: [{ id: 'b1', name: '暖调' }] }], orchestrations: [{ id: 'G04', name: '并行对照' }] }),
  }
  const making = new Making({ desk, directory: dir, video: () => video, image: () => ({ version: 2, styles: async () => ({ styles: [{ name: 'style-a', title: 'A' }] }) }), radar: () => null })
  await desk.addMedia(d.id, { role: 'take', platform: 'douyin', slot: 0, data: mp4() })
  await assert.rejects(making.startTalk({ draftId: d.id, platform: 'douyin' }), { code: 'NOT_FINAL' })
  await desk.setFinal(d.id, 'douyin')
  await assert.rejects(desk.setPack(d.id, 'douyin', { kind: 'full' }), { code: 'NO_STYLE' })
  await desk.setPack(d.id, 'douyin', { kind: 'full', styleId: 'F03', styleName: '编辑出版', branchId: 'b1', branchName: '暖调' })
  await making.startTalk({ draftId: d.id, platform: 'douyin' })
  assert.deepEqual(got[0].lines, SHOTS.map((s) => s.line))
  assert.deepEqual(got[0].visual, { styleId: 'F03', branchId: 'b1' })
  assert.match(got[0].file, /take-.*\.mp4$/)
  assert.match(got[0].task, /母画风「编辑出版」.*先报范围和花费/)
  // Changing the dressing afterwards follows the recording that was already handed over.
  await making.setPack({ id: d.id, platform: 'douyin', pack: { kind: 'plain' } })
  assert.deepEqual(got[1], { project: 'clip-1', visual: null })
  const state = await making.jobState({ draftId: d.id, platform: 'douyin' })
  assert.deepEqual(state.compare.missed.map((m) => m.index), [1], 'the second line was never said')
  assert.equal(state.compare.slips[0].index, 2)
  assert.deepEqual(state.compare.extra.map((e) => e.said), ['呃这句我重新说一下'], 'deleted sentences are not counted')
  assert.equal(state.talk.sentences, 5)
  // The two libraries come from the other workbenches, not from the desk.
  assert.equal((await making.styles()).styles[0].name, 'style-a')
  assert.equal((await making.artStyles()).styles[0].branches[0].name, '暖调')
  const none = new Making({ desk, directory: dir, video: () => ({}), image: () => ({}), radar: () => null })
  assert.equal((await none.styles()).available, false)
  assert.match((await none.artStyles()).reason, /视频工作台/)
  assert.deepEqual(compareTalk(['一句完整的话'], [{ text: '一句完整的话。', start: 0 }]), { missed: [], slips: [], extra: [], matched: 1 })
  // What a real recogniser returns: one script line cut into several sentences, a false start in between.
  const real = compareTalk(
    ['你做的冷萃发苦，九成是因为这一步做错了。', '不是豆子的问题，是你磨得太细。', '记住三个数：粉水比一比十二，冷藏十二小时。', '比例我写在评论区，今晚就试试。'],
    ['你做的冷萃发苦,', '九成是因为这一步做错了,', '不是豆子的问题,', '是你磨的太细。', '呃,这句我重新说一下,', '冷萃要磨得粗一点,', '细了泡一晚上就会发苦,', '比例我写在评论区,', '今晚就试试。'].map((text, i) => ({ text, start: i * 2 })),
  )
  assert.equal(real.matched, 3)
  assert.deepEqual(real.missed.map((m) => m.index), [2], 'only the line that was never said')
  assert.deepEqual(real.slips, [], '「磨的太细」 is the same line')
  assert.deepEqual(real.extra.map((e) => e.said), ['呃,这句我重新说一下,', '冷萃要磨得粗一点,', '细了泡一晚上就会发苦,'])
  // A real 43-second recording, as the recogniser returned it (21 sentences), against a 7-line script.
  const script = ['为什么越努力上班，越存不下钱？今天就给普通人讲一讲当下最接地气的财富真相。', '很多人习惯跟风消费、盲目打理资产，要么透支负债前行，要么跟风盲目炒股。最后本金受损，生活压力越来越大。', '给大家三个普通人的财经提醒。', '第一，砍掉无效消费，戒掉冲动购物，分清楚想要和需要。', '第二，守住本金永远优先。市面上夸大收益的理财都暗藏风险，普通人要远离投机和炒作。', '第三，减少负债，不为面子消费，不超前透支，先把手里的债还清。', '财富从来不是靠蛮力争取的，而是靠认知筛选。不跟风、不浮躁，才是普通人该走的路。']
  const heard = ['为什么越努力上班,', '越存不早钱,今天就给普通人讲一讲当下最接', '地气的财富真相。', '很多人习惯跟风消费,', '盲目打理资产,', '要么透支负债钱行,', '要么跟风盲目炒股。', '最后,本金受损,', '生活压力越来越大。', '给大家三个普通人的财经体现,', '第一,砍掉无效消费,', '借掉冲动的购物,', '分清楚想要和需要。', '第二,守住本金,', '永远优先,市面上夸大说一理财的都暗藏风险,', '普通人要远离投机跟炒作。', '第三,减少负债。', '财富从来不是靠蛮力争取的,', '而是靠认知筛选,', '不跟风,不符造,', '才是普通人该走的路。'].map((text, i) => ({ text, start: i * 2 }))
  const take = compareTalk(script, heard)
  assert.equal(take.matched, 7, 'every line was at least started')
  assert.deepEqual(take.extra, [], 'nothing is left over: every sentence belongs to a line')
  assert.deepEqual(take.missed.map((m) => [m.index, Boolean(m.part)]), [[5, true]], 'only the second half of line 6 was left out')
  assert.match(take.missed[0].line, /不为面子消费，不超前透支，先把手里的债还清/)
  assert.equal(take.missed[0].line.includes('第三'), false, 'the part that was said is not listed')
  assert.deepEqual(take.slips.map((m) => m.index), [2], 'only the line where a word really differs (提醒 → 体现)')
})

test('读原作的原话：来自雷达的资料库；逐句对照用原作全文', async () => {
  const { desk, d, dir } = await setup()
  await desk.saveVersion(d.id, 'douyin', { title: '口播', shots: [{ line: '睡前花五分钟，明天早上就有一整瓶冷萃。' }, { line: '我自己的一句全新的话在这里。' }] })
  const radar = { version: 3, source: async ({ url }) => ({ platform: 'douyin', title: '一杯不苦的冷萃', author: '豆子实验室', form: 'video', spoken: true, text: '【逐字稿 · 本机识别，可能有错字】\n0:00 睡前花五分钟，明天早上就有一整瓶冷萃。\n0:04 很多人做冷萃发苦。', images: [], cover: 'https://p3.douyinpic.com/x.jpg', url }) }
  const making = new Making({ desk, directory: dir, video: () => null, image: () => null, radar: () => radar })
  const o = await making.origin(d.id)
  assert.equal(o.available, true)
  assert.equal(o.spoken, true)
  assert.equal(o.pictures, 1)
  assert.match(o.text, /睡前花五分钟/)
  const card = await desk.similarity(d.id)
  assert.equal(card.against, 'card')
  assert.equal(card.hits.length, 0, 'the topic card alone does not show the copied line')
  const full = await desk.similarity(d.id, o.text)
  assert.equal(full.against, 'full')
  assert.equal(full.hits.length, 1)
  assert.match(full.hits[0].line, /睡前花五分钟/)
  const none = new Making({ desk, directory: dir, video: () => null, image: () => null, radar: () => null })
  assert.match((await none.origin(d.id)).reason, /爆款雷达/)
})

test('上传录好的视频：分块写入，顺序不对或没传完都不收', async () => {
  const { desk, d, dir } = await setup()
  const making = new Making({ desk, directory: dir, video: () => null, image: () => null, radar: () => null })
  const data = mp4()
  const b = await making.takeUpload({ step: 'begin', draftId: d.id, platform: 'douyin', size: data.length })
  await assert.rejects(making.takeUpload({ step: 'chunk', draftId: d.id, uploadId: b.uploadId, offset: 5, data: data.subarray(0, 10).toString('base64') }), { code: 'BAD_CHUNK' })
  await making.takeUpload({ step: 'chunk', draftId: d.id, uploadId: b.uploadId, offset: 0, data: data.subarray(0, 40).toString('base64') })
  await assert.rejects(making.takeUpload({ step: 'end', draftId: d.id, uploadId: b.uploadId }), { code: 'INCOMPLETE' })
  await making.takeUpload({ step: 'chunk', draftId: d.id, uploadId: b.uploadId, offset: 40, data: data.subarray(40).toString('base64') })
  const out = await making.takeUpload({ step: 'end', draftId: d.id, uploadId: b.uploadId })
  assert.equal(out.media.role, 'take')
  assert.equal(out.media.bytes, data.length)
  await assert.rejects(making.takeUpload({ step: 'begin', draftId: d.id, size: 600 * 1024 * 1024 }), { code: 'TOO_LARGE' })
})

test('发布包：缺什么就说缺什么；成片回来之后旧包标成过期', async () => {
  const { desk, d } = await setup()
  await desk.saveVersion(d.id, 'douyin', { title: '口播', shots: SHOTS })
  let cur = await desk.setFinal(d.id, 'douyin')
  let st = packageState(cur, 'douyin')
  assert.deepEqual(st.missing, ['成片（录好的口播还没剪出来）', '封面'], 'no 发布前检查 any more (0.5)')
  assert.equal(st.complete, false)
  // Exported half-done: it is recorded as such, and the step is not done.
  await desk.notePackage(d.id, { id: 'p1', platform: 'douyin', directory: '/x', status: 'prepared', files: 0, missing: st.missing })
  cur = await desk.draft(d.id)
  assert.equal(stepsOf(cur, 'douyin').find((s) => s.id === 'ship').done, false, 'a package without the film is not 已备好')
  // The film and a cover arrive afterwards: the package on disk is now behind.
  await new Promise((r) => setTimeout(r, 5))
  await desk.noteVideo(d.id, { platform: 'douyin', way: 'talk', studio: 'talking-head', project: 'c1' })
  await desk.addMedia(d.id, { role: 'video', platform: 'douyin', slot: 0, data: mp4() })
  await desk.addMedia(d.id, { role: 'cover', platform: 'douyin', slot: 0, data: png(4) })
  await desk.saveCheck(d.id, { ok: true })
  cur = await desk.draft(d.id)
  st = packageState(cur, 'douyin')
  assert.deepEqual(st.missing, [])
  assert.equal(st.stale, true)
  assert.equal(stepsOf(cur, 'douyin').find((s) => s.id === 'ship').done, false)
  await new Promise((r) => setTimeout(r, 5))
  await desk.notePackage(d.id, { id: 'p2', platform: 'douyin', directory: '/x', status: 'prepared', files: 2, missing: [] })
  cur = await desk.draft(d.id)
  assert.equal(packageState(cur, 'douyin').stale, false)
  assert.equal(stepsOf(cur, 'douyin').find((s) => s.id === 'ship').done, true)
})

test('同平台图文与视频各自保留发布包，撤回文案后旧包标为过期', async () => {
  const { desk, d } = await setup()
  await desk.saveVersion(d.id, 'xiaohongshu', { title: '图文', body: '正文', pages: [{ heading: '封面' }] })
  await desk.notePackage(d.id, { id: 'note-package', platform: 'xiaohongshu', directory: '/note' })
  await desk.saveVersion(d.id, 'xiaohongshu', { title: '视频第一版', shots: SHOTS, form: 'video' })
  let cur = await desk.draft(d.id)
  assert.equal(packageState(cur, 'xiaohongshu').pkg, null)
  let summary = await desk.summary(d.id)
  assert.equal(summary.versions.find((v) => v.key === 'xiaohongshu').exported, true)
  assert.equal(summary.versions.find((v) => v.key === 'xiaohongshu:video').exported, false)
  await desk.saveVersion(d.id, 'xiaohongshu', { title: '视频第二版', shots: SHOTS, form: 'video' })
  await desk.notePackage(d.id, { id: 'video-package', platform: 'xiaohongshu', directory: '/video' })
  cur = await desk.draft(d.id)
  assert.equal(cur.packages.length, 2)
  assert.equal(packageState(cur, 'xiaohongshu').pkg.id, 'video-package')
  assert.equal(packageState(cur, 'xiaohongshu').stale, false)
  await desk.step(d.id, 'xiaohongshu', -1)
  assert.equal(packageState(await desk.draft(d.id), 'xiaohongshu').stale, true)
  await desk.setKind(d.id, 'xiaohongshu', { form: 'note' })
  assert.equal(packageState(await desk.draft(d.id), 'xiaohongshu').pkg.id, 'note-package')
  // A pre-form package remains attached to the original default, never both forms.
  await desk.update((s) => { s.drafts.find((x) => x.id === d.id).packages = [{ id: 'legacy', platform: 'xiaohongshu', directory: '/legacy' }] })
  assert.equal(packageState(await desk.draft(d.id), 'xiaohongshu').pkg.id, 'legacy')
  await desk.setKind(d.id, 'xiaohongshu', { form: 'video' })
  assert.equal(packageState(await desk.draft(d.id), 'xiaohongshu').pkg, null)
})

test('排期：每个平台的卡片用那个平台版本的标题；同一篇的两个平台都能排', async () => {
  const { desk, d } = await setup()
  await desk.saveVersion(d.id, 'douyin', { title: 'QA 早餐测试', shots: SHOTS })
  await desk.saveVersion(d.id, 'wechat', { title: 'QA 早餐清单', markdown: '早上先喝水，再准备一份早餐，出门前检查钥匙。早上先喝水。' })
  await desk.schedule({ draftId: d.id, platform: 'douyin', at: '2026-11-15T12:00:00Z' })
  await desk.schedule({ draftId: d.id, platform: 'wechat', at: '2026-11-15T12:30:00Z' })
  const o = await desk.overview()
  const byPlatform = Object.fromEntries(o.schedule.map((x) => [x.platform, x.title]))
  assert.deepEqual(byPlatform, { douyin: 'QA 早餐测试', wechat: 'QA 早餐清单' })
  // Renaming a version later shows the new title on its slot.
  await desk.saveVersion(d.id, 'douyin', { title: 'QA 早餐测试 · 改', shots: SHOTS })
  assert.equal((await desk.overview()).schedule.find((x) => x.platform === 'douyin').title, 'QA 早餐测试 · 改')
  const draft = (await desk.overview()).drafts.find((x) => x.id === d.id)
  assert.deepEqual(draft.ready.map((r) => r.platform).sort(), ['douyin', 'wechat'])
})

test('参考视频：用户自己上传，本机切镜取画面；原片留在本机给 Hypit 当证据；画面作为图片交给对话模型', async (t) => {
  const { execFileSync } = await import('node:child_process')
  const { existsSync, readdirSync } = await import('node:fs')
  const { analyzeReady } = await import('../src/analyze/index.js')
  if (!(await analyzeReady()).ready) return t.skip('本机没有 ffmpeg')
  const { desk, d, dir } = await setup()
  await desk.setKind(d.id, 'douyin', { form: 'video', way: 'clone' })
  const file = join(dir, 'in.mp4')
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x1d3557:s=180x320:d=2', '-f', 'lavfi', '-i', 'color=c=0xe63946:s=180x320:d=2', '-filter_complex', '[0][1]concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', file])
  const data = await readFile(file)
  const making = new Making({ desk, directory: dir, video: () => null, image: () => null, radar: () => null })
  const b = await making.takeUpload({ step: 'begin', draftId: d.id, platform: 'douyin', size: data.length, role: 'reference', name: '我存的参考.mp4' })
  await making.takeUpload({ step: 'chunk', draftId: d.id, uploadId: b.uploadId, offset: 0, data: data.toString('base64') })
  assert.deepEqual(await making.takeUpload({ step: 'end', draftId: d.id, uploadId: b.uploadId }), { analysing: true })
  for (let i = 0; i < 300 && making.referenceState({ draftId: d.id, platform: 'douyin' }); i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(making.referenceState({ draftId: d.id, platform: 'douyin' }), null)
  const draft = await desk.draft(d.id)
  const ref = draft.refs.douyin
  assert.equal(ref.name, '我存的参考.mp4')
  assert.equal(ref.shots.length, 2)
  assert.equal(ref.narrationStatus, 'no-audio')
  assert.ok(Math.abs(ref.shots[0].end - 2) < 0.2)
  assert.equal(states(draft, 'douyin').origin, 'done')
  // The upload's temp file is gone; the original is kept next to its frames, in the draft's own folder.
  assert.equal(readdirSync(join(dir, 'incoming')).filter((x) => !x.startsWith('.')).length, 0)
  assert.ok(ref.video && existsSync(ref.video) && ref.video.endsWith('source.mp4'))
  assert.equal((await readFile(ref.video)).length, data.length)
  assert.ok(existsSync(ref.shots[0].path))
  assert.equal((await desk.referenceFrame(d.id, 'douyin', 1))[0], 0xff)
  // To the model: one caption, then a caption and a picture per shot.
  const parts = await making.referenceParts(d.id, 'douyin')
  assert.equal(parts.filter((p) => p.type === 'image').length, 2)
  assert.match(parts[0].text, /用户自己上传的参考视频（我存的参考\.mp4/)
  assert.match(parts[0].text, /原片没有音轨/)
  assert.match(parts[1].text, /第 1 镜 0:00\.00–0:0\d\.\d{2} · 这一镜没有识别到口播/)
  assert.equal(parts[2].mediaType, 'image/jpeg')
  // The picture parts go through the host's attachments, as images the model reads itself.
  const { sendTurn } = await import('../src/panel.js').catch(() => ({}))
  if (sendTurn) {
    let saved = null, sent = null
    const attachments = { saveImages: async (imgs) => { saved = imgs; return imgs.map((_, i) => ({ id: 'att-' + i })) } }
    const chat = { agent: { runMaintenance: async (fn) => fn({ throwIfAborted() {} }), followup: (m) => { sent = m } } }
    await sendTurn(chat, '看画面出方案', { flush: async () => {} }, parts, attachments).catch(() => {})
    if (saved) {
      assert.equal(saved.length, 2)
      assert.equal(saved[0].mediaType, 'image/jpeg')
    }
    if (sent) assert.deepEqual(sent.content.filter((c) => c.type === 'image').map((c) => c.attachment.id), ['att-0', 'att-1'])
  }
  // 1:1 plan: one shot for each shot of the original, each with a preset prompt.
  await desk.savePlan(d.id, 'douyin', { keep: ['节奏'], seconds: 4, shots: [
    { time: '0–2s', ref: 0, theirs: '深蓝底', mine: '我的保温杯特写', line: '一', source: 'upload', asset: '保温杯实拍', prompt: '保温杯特写，深蓝背景，竖版 9:16，不要文字' },
    { time: '2–4s', ref: 1, theirs: '红底', mine: '数字卡', line: '二', source: 'code' },
  ] })
  let plan = (await desk.draft(d.id)).plans.douyin
  assert.equal(plan.shots[0].ref, 0)
  assert.match(plan.shots[0].prompt, /保温杯特写/)
  // No photo of their own: the 本地素材 shot is drawn from its prompt and counts as that shot's material.
  const asked = []
  const image = { version: 2, generate: async (r) => { asked.push(r); return { images: [{ buffer: png(7), mime: 'image/png' }], product: 'Seedream' } } }
  const created = []
  const root = join(dir, 'Hypit')
  const video = { version: 4, createHypit: async ({ title, brief, task }) => { const { mkdir } = await import('node:fs/promises'); const p = join(root, 'p1'); await mkdir(join(p, 'notes'), { recursive: true }); created.push({ title, brief, task }); return { project: p, name: 'p1' } } }
  const m2 = new Making({ desk, directory: dir, video: () => video, image: () => image, radar: () => null })
  await desk.savePlan(d.id, 'douyin', {}, { final: true })
  await assert.rejects(m2.startHypit({ draftId: d.id, platform: 'douyin' }), { code: 'ASSETS_MISSING' })
  const made = await m2.shotPicture({ draftId: d.id, platform: 'douyin', slot: 0 })
  assert.equal(asked[0].prompt, '保温杯特写，深蓝背景，竖版 9:16，不要文字')
  assert.equal(asked[0].ratio, '9:16')
  assert.equal(made.media.role, 'asset')
  assert.match(made.media.source, /^AI 生图/)
  // Hypit gets the 1:1 brief, the original and one frame per shot as evidence.
  await m2.startHypit({ draftId: d.id, platform: 'douyin' })
  assert.match(created[0].brief, /1:1 复刻/)
  assert.match(created[0].brief, /对应原片第 1 镜（references\/frames\/00\.jpg）/)
  assert.match(created[0].brief, /生成提示词：保温杯特写/)
  assert.match(created[0].task, /克隆流程/)
  assert.equal((await readFile(join(root, 'p1', 'notes', 'brief.md'), 'utf8')).trim(), created[0].brief.trim(), 'the whole plan, not the first 2000 characters')
  assert.ok(existsSync(join(root, 'p1', 'references', '原片.mp4')))
  assert.ok(existsSync(join(root, 'p1', 'references', 'frames', '01.jpg')))
  assert.match(await readFile(join(root, 'p1', 'references', '分镜.md'), 'utf8'), /\| 2 \| 0:02\.00–0:04\.00 \| frames\/01\.jpg/)
  // Material handed over with the original, before any shot is known: each waits in its own place
  // (never one over another), does not count as a shot's material, and the plan's assistant is told.
  const { writeFile: put } = await import('node:fs/promises')
  const one = join(dir, '沙发.png'); const two = join(dir, '杯子.png')
  await put(one, png(11)); await put(two, png(12))
  const s1 = await m2.takeFile({ draftId: d.id, platform: 'douyin', role: 'spare', file: one })
  const s2 = await m2.takeFile({ draftId: d.id, platform: 'douyin', role: 'spare', file: two })
  assert.deepEqual([s1.media.slot, s2.media.slot], [0, 1])
  assert.ok(existsSync(s1.media.path))
  const kept = (await desk.draft(d.id)).media.filter((m) => m.role === 'spare')
  assert.deepEqual(kept.map((m) => m.source), ['沙发.png', '杯子.png'])
  assert.equal((await desk.draft(d.id)).media.filter((m) => m.role === 'asset').length, 1, 'spare material is no shot\'s material')
  // Put into a shot by its kept path, it is that shot's material like any upload.
  const used = await m2.takeFile({ draftId: d.id, platform: 'douyin', role: 'asset', file: s2.media.path, slot: 0, name: '杯子.png' })
  assert.equal(used.media.slot, 0)
  assert.equal((await desk.draft(d.id)).media.find((m) => m.role === 'asset' && m.slot === 0).source, '杯子.png')
  await assert.rejects(m2.takeFile({ draftId: d.id, platform: 'douyin', role: 'cover', file: one }), { code: 'BAD_ROLE' })
  await assert.rejects(m2.takeFile({ draftId: d.id, platform: 'douyin', role: 'spare', file: '沙发.png' }), { code: 'BAD_PATH' })
  await desk.clearReference(d.id, 'douyin')
  assert.equal((await desk.draft(d.id)).refs.douyin, undefined)
  assert.equal(existsSync(ref.shots[0].path), false)
  assert.equal(existsSync(ref.video), false)
})

test('切镜：太短的镜并进上一镜，太多时合掉最短的；口播按时间分到镜', async () => {
  const { shotsFrom, linesByShot } = await import('../src/analyze/index.js')
  assert.deepEqual(shotsFrom([2, 2.3, 5], 8), [{ start: 0, end: 2.3 }, { start: 2.3, end: 5 }, { start: 5, end: 8 }])
  assert.equal(shotsFrom(Array.from({ length: 99 }, (_, i) => i + 1), 100, { maxShots: 10 }).length, 10)
  assert.deepEqual(linesByShot([{ start: 0, end: 3 }, { start: 3, end: 6 }], [{ start: 0, end: 2, text: '一' }, { start: 2.5, end: 4, text: '二' }, { start: 4, end: 5, text: '三' }]), ['一', '二三'])
})

test('拆解在工作台：同一条样本只开一次；四段写全才保存；选题卡来自这条拆解或一批样本，依据只能是带来的样本', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-study-'))
  const desk = new DeskStore(dir)
  const sample = { evidenceId: 'batch-1:7400', platform: 'douyin', itemId: '7400', url: 'https://www.douyin.com/video/7400000000000000001', title: '打工人 5 分钟冷萃', author: '晚九点的厨房', form: 'video',
    metrics: { likes: 53000, comments: 900, collects: 22000, shares: 40 }, tags: ['超常 3.3×', '干货型'], text: '前一晚 5 分钟…', spoken: false, research: { id: 'study-r', title: '冷萃' }, url2: 'ignored' }
  const st = await desk.openStudy(sample)
  assert.equal(st.kind, 'study')
  assert.equal((await desk.openStudy({ ...sample, text: '' })).id, st.id, 'the same sample opens the same breakdown')
  assert.equal((await desk.draft(st.id)).sample.text, '前一晚 5 分钟…', 'reopening without text keeps what was there')
  let o = await desk.overview()
  assert.equal(o.studies.length, 1)
  assert.equal(o.drafts.length, 0, 'a breakdown is not a draft under 成稿')
  await assert.rejects(desk.saveBreakdown(st.id, { hook: 'a', rhythm: 'b', proof: 'c' }), { code: 'BAD_BREAKDOWN' })
  await desk.saveBreakdown(st.id, { hook: '先给结果', rhythm: '3 个数', proof: '实拍读数', ending: '收藏', basis: 'frames' })
  const done = await desk.draft(st.id)
  assert.equal(done.breakdown.basis, 'frames')
  assert.equal(done.source.sources[0].breakdown.hook, '先给结果', 'a draft written from it carries the breakdown')
  // 拆解后出选题
  const idea = await desk.saveTopic({ studyId: st.id, title: '冷萃不苦的 3 个数', headlines: ['a', 'b', 'c'], outline: ['先说结果', '3 个数'], reason: '事实：超常 3.3×' }, [{ ...done.sample, breakdown: done.source.sources[0].breakdown }])
  assert.equal(idea.topic.from, 'breakdown')
  assert.equal(idea.topic.sources[0].url, sample.url)
  assert.equal(idea.topic.sources[0].breakdown.proof, '实拍读数')
  assert.deepEqual((await desk.draft(st.id)).topics, [idea.id])
  // 根据样本推荐
  const batch = await desk.batchFor([sample, { ...sample, evidenceId: 'b2', itemId: '7401', title: '冷萃壶测评' }], '冷萃研究')
  assert.equal(batch.count, 2)
  const two = await desk.saveTopic({ title: '冷萃壶怎么选', outline: ['一', '二'] }, (await desk.draft(batch.id)).batch.slice(1))
  assert.equal(two.topic.from, 'samples')
  assert.equal(two.topic.sources[0].title, '冷萃壶测评')
  await assert.rejects(desk.saveTopic({ title: '没依据', outline: ['一', '二'] }, []), { code: 'BAD_TOPIC' })
  // A topic card written into a draft keeps the original and its breakdown.
  const d = await desk.openDraft({ ideaId: idea.id })
  assert.equal(d.source.sources[0].breakdown.hook, '先给结果')
  o = await desk.overview()
  assert.equal(o.drafts.length, 1)
  assert.equal(o.studies[0].status, 'done')
})

test('图文原图：一次传多张，按顺序存成「张」，以图片交给对话模型，最多 18 张，非图片不收', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-pics-'))
  const desk = new DeskStore(dir)
  const st = await desk.openStudy({ platform: 'xiaohongshu', itemId: 'a'.repeat(24), url: 'https://www.xiaohongshu.com/explore/' + 'a'.repeat(24), title: '冷萃壶测评', form: 'image' })
  await assert.rejects(desk.saveReferenceImages(st.id, 'xiaohongshu', { images: [] }), { code: 'EMPTY' })
  await assert.rejects(desk.saveReferenceImages(st.id, 'xiaohongshu', { images: [png(1), Buffer.from('not a picture at all')] }), { code: 'BAD_MEDIA' })
  const pics = Array.from({ length: 20 }, (_, i) => png(i + 1))
  const d = await desk.saveReferenceImages(st.id, 'xiaohongshu', { name: '原图', images: pics })
  const ref = d.refs.xiaohongshu
  assert.equal(ref.kind, 'images')
  assert.equal(ref.shots.length, 18, 'at most 18')
  assert.equal(ref.shots[0].mime, 'image/png')
  const making = new Making({ desk, directory: dir, video: () => null, image: () => null, radar: () => null })
  const parts = await making.referenceParts(st.id, 'xiaohongshu')
  assert.match(parts[0].text, /用户自己上传的原图（18 张/)
  assert.equal(parts[1].text, '第 1 张（封面）')
  assert.equal(parts.filter((p) => p.type === 'image').length, 18, 'every stored still is sent to the model')
  assert.equal(parts[2].mediaType, 'image/png')
})

test('图片张数（0.5）：每篇可改，也能设成平台默认；出图、助手说明都按这个数', async () => {
  const { desk, d } = await setup({ platform: 'xiaohongshu', form: 'image', spoken: false, url: 'https://www.xiaohongshu.com/explore/6aa421eb000000002502fbd1' })
  const { pictureCount, PICTURE_DEFAULT } = await import('../src/flow.js')
  const { deskGuide } = await import('../src/tools.js')
  let view = await desk.draftView(d.id)
  assert.deepEqual(view.pictures, { xiaohongshu: PICTURE_DEFAULT.xiaohongshu, douyin: PICTURE_DEFAULT.douyin })
  assert.equal(PICTURE_DEFAULT.xiaohongshu, 5)
  assert.equal(PICTURE_DEFAULT.douyin, 4)
  // This draft only.
  await desk.setPictures(d.id, 'xiaohongshu', 3)
  view = await desk.draftView(d.id)
  assert.equal(view.pictures.xiaohongshu, 3)
  assert.equal(view.prefs.pictures.xiaohongshu, 5, 'the default is untouched')
  // As the default: a new draft picks it up.
  await desk.setPictures(d.id, 'xiaohongshu', 7, { asDefault: true })
  const other = await desk.openDraft({ title: '另一篇', platform: 'xiaohongshu' })
  assert.equal((await desk.draftView(other.id)).pictures.xiaohongshu, 7)
  await assert.rejects(desk.setPictures(d.id, 'xiaohongshu', 0), { code: 'BAD_COUNT' })
  await assert.rejects(desk.setPictures(d.id, 'xiaohongshu', 19), { code: 'BAD_COUNT' })
  await assert.rejects(desk.setPictures(d.id, 'wechat', 3), { code: 'BAD_PLATFORM' })
  // The assistant is told the number.
  const cur = await desk.draft(d.id)
  assert.match(deskGuide(cur, (await desk.load()).prefs), /小红书图文这篇做 \*\*7 张\*\*/)
  assert.equal(pictureCount(cur, 'xiaohongshu', {}), 7)
})

test('画风方向（0.5）：助手给 2–3 个，默认第 1 个；换方向整段换提示词；改过的字跟着各自的方向', async () => {
  const { desk, d } = await setup({ platform: 'xiaohongshu', form: 'image', spoken: false, url: 'https://www.xiaohongshu.com/explore/6aa421eb000000002502fbd1' })
  const dirs = [
    { name: '暖色杂志', why: '收藏型', colors: ['#f2e4d3', '#b4532a', 'red'], prompt: '米色纸张底纹，宋体大标题' },
    { name: '黑白编辑', why: '抢停留', colors: ['#111111'], prompt: '纯白底，黑色粗黑体大数字' },
    { name: '便签笔记', why: '亲近', colors: [], prompt: '黄色便签纸，蓝色手写体' },
    { name: '多余的', prompt: '第四个不收' },
  ]
  let cur = await desk.setLook(d.id, 'xiaohongshu', { from: 'auto', directions: dirs, pick: 0 })
  let look = cur.looks.xiaohongshu
  assert.equal(look.directions.length, 3)
  assert.deepEqual(look.directions[0].colors, ['#f2e4d3', '#b4532a'], 'only real colors are kept')
  assert.equal(look.pick, 0)
  assert.equal(look.note, '米色纸张底纹，宋体大标题', 'the first direction is in use')
  // Pick the second: its prompt replaces the note whole.
  cur = await desk.setLook(d.id, 'xiaohongshu', { from: 'auto', pick: 1 })
  assert.equal(cur.looks.xiaohongshu.note, '纯白底，黑色粗黑体大数字')
  // Edit it, go to the third and back: the edit is still there.
  await desk.setLook(d.id, 'xiaohongshu', { from: 'auto', pick: 1, note: '纯白底，红色大数字', edit: true })
  await desk.setLook(d.id, 'xiaohongshu', { from: 'auto', pick: 2 })
  cur = await desk.setLook(d.id, 'xiaohongshu', { from: 'auto', pick: 1 })
  assert.equal(cur.looks.xiaohongshu.note, '纯白底，红色大数字')
  // A confirmed look is unconfirmed by switching direction.
  await desk.setLook(d.id, 'xiaohongshu', { from: 'auto', pick: 1, confirmed: true })
  cur = await desk.setLook(d.id, 'xiaohongshu', { from: 'auto', pick: 0 })
  assert.equal(cur.looks.xiaohongshu.confirmed, false)
  // The conversation tool shows the card and uses the first.
  const { createSkillTools } = await import('../src/skill-tools.js')
  const tools = createSkillTools({ defineTool: (t) => t, desk, draftIdFor: () => d.id, produce: {} })
  const out = JSON.parse(await tools.find((t) => t.name === 'desk_look').execute({ op: 'directions', platform: 'xiaohongshu', directions: dirs.slice(0, 2) }, {}))
  assert.equal(out.shown, true)
  assert.equal(out.using, '暖色杂志')
  const bad = JSON.parse(await tools.find((t) => t.name === 'desk_look').execute({ op: 'directions', directions: [{ name: '' }] }, {}))
  assert.equal(bad.error.code, 'NO_DIRECTIONS')
})

test('换新链接（0.5）：只认同一篇小红书笔记；旧链接留在历史；助手知道哪条缺参数', async () => {
  const NOTE = '6aa421eb000000002502fbd1'
  const bare = 'https://www.xiaohongshu.com/explore/' + NOTE
  const { desk, d } = await setup({ platform: 'xiaohongshu', form: 'image', spoken: false, url: bare })
  const { deskGuide } = await import('../src/tools.js')
  assert.match(deskGuide(await desk.draft(d.id)), /缺访问参数/)
  const fresh = bare + '?xsec_token=ABnew_tok%3D&xsec_source=pc_search'
  await assert.rejects(desk.swapLink(d.id, { from: bare, to: 'https://www.xiaohongshu.com/explore/ffffffffffffffffffffffff?xsec_token=x' }), { code: 'NOT_SAME_NOTE' })
  await assert.rejects(desk.swapLink(d.id, { from: bare, to: 'https://www.douyin.com/video/7690933779347359963' }), { code: 'NOT_SAME_NOTE' })
  const cur = await desk.swapLink(d.id, { from: bare, to: fresh, note: '重新搜到' })
  const src = cur.source.sources.find((x) => x.url.includes(NOTE))
  assert.equal(src.url, fresh, 'the whole link with its parameters')
  assert.equal(src.history[0].url, bare)
  assert.equal(src.history[0].note, '重新搜到')
  assert.ok(src.linkAt)
  assert.doesNotMatch(deskGuide(cur), /缺访问参数/)
  // The same link again changes nothing.
  const again = await desk.swapLink(d.id, { from: fresh, to: fresh })
  assert.equal(again.source.sources.find((x) => x.url.includes(NOTE)).history.length, 1)
})

test('面板改字时平台形式已经切换：拒绝把旧视频修改写进图文', async () => {
  const { desk, d } = await setup();
  await desk.saveVersion(d.id, 'douyin', { title: '口播', shots: SHOTS });
  await desk.setKind(d.id, 'douyin', { form: 'note' });
  await desk.saveVersion(d.id, 'douyin', { title: '图文', body: '保持这篇图文', pages: [{ heading: '封面' }] });
  const making = new Making({ desk, directory: '/tmp', video: () => null, image: () => null, radar: () => null });
  await assert.rejects(making.edit({ id: d.id, platform: 'douyin', form: 'video', body: { title: '不应覆盖图文' } }), { code: 'VERSION_CHANGED' });
  const current = await desk.draft(d.id);
  assert.equal(current.versions['douyin:note'].at(-1).body.title, '图文');
  assert.equal(current.versions.douyin.at(-1).body.title, '口播');
});

test('还没生成的生图镜既计入 AI 生图，也算缺', () => {
  const plan = { shots: [
    { mine: 'a', source: 'upload' }, { mine: 'b', source: 'upload' }, { mine: 'c', source: 'upload' }, { mine: 'd', source: 'upload' },
    { mine: 'e', source: 'image' }, { mine: 'f', source: 'image' }, { mine: '手倒冷萃特写', source: 'image', gap: true },
    { mine: 'h', source: 'code' }, { mine: 'i', source: 'code' },
  ] }
  const needs = planNeeds(plan, [0, 1, 2, 3].map(slot => ({ slot })))
  assert.equal(needs.count.image, 3)
  assert.equal(needs.count.upload, 4)
  assert.deepEqual(needs.missing.map(shot => shot.i), [6])
  assert.equal(cleanPlan(plan).shots[6].gap, true)
});
