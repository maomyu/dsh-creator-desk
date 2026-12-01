import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { FootageStore, keepRanges, validateTranscript } from '../src/studios/video/src/footage/store.js'
import { existingCutReceipt } from '../src/studios/video/src/clip-production.js'
import { clipVersions } from '../src/studios/video/src/native-objects.js'
import { animationStyles, parseStyleCard } from '../src/studios/video/src/animation-styles.js'
import { readProjectQa, scanFootageQa } from '../src/studios/video/src/qa-reader.js'
import { executable, run } from '../src/studios/video/src/process.js'

async function makeTempVideo(dir, name = 'sample.mp4', seconds = 3.2) {
  const file = path.join(dir, name)
  await run(executable('ffmpeg'), [
    '-nostdin', '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=360x640:rate=15:duration=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-shortest', file,
  ], { timeout: 30000 })
  return file
}

test('validateTranscript 保留字级时间戳 words[] 并拒绝非法字级时间', () => {
  const rows = validateTranscript([
    {
      start: 0,
      end: 1.5,
      text: '第一句测试。',
      words: [
        { start: 0, end: 0.5, text: '第一' },
        { start: 0.5, end: 1.0, text: '句' },
        { start: 1.0, end: 1.5, text: '测试。' },
      ],
    },
    { start: 1.5, end: 3.0, text: '第二句无逐字。' },
  ], 3.2)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].words.length, 3)
  assert.deepEqual(rows[0].words[1], { start: 0.5, end: 1.0, text: '句' })
  assert.equal(rows[1].words, undefined)

  assert.throws(() => validateTranscript([
    { start: 0, end: 1.0, text: '坏数据', words: [{ start: 0.8, end: 0.4, text: '倒退' }] },
  ], 2.0), /字幕逐字时间无效/u)
})

test('FootageStore 实录粗剪、删句/恢复、FFmpeg 渲染与 existingCutReceipt revision 校验', async t => {
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-footage-test-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const source = await makeTempVideo(work, 'talk.mp4', 3.2)
  const store = new FootageStore(path.join(work, 'store'))
  await store.init()

  const transcript = [
    { start: 0, end: 1.0, text: '开场第一句。', words: [{ start: 0, end: 1.0, text: '开场第一句。' }] },
    { start: 1.0, end: 2.0, text: '口误这一句删掉。', words: [{ start: 1.0, end: 2.0, text: '口误这一句删掉。' }] },
    { start: 2.0, end: 3.1, text: '结尾保留句。', words: [{ start: 2.0, end: 3.1, text: '结尾保留句。' }] },
  ]
  const { project: imported } = await store.import({ source, owned: true, name: '口播测试', transcript }, undefined, { subTag: '口播' })
  assert.equal(imported.subTag, '口播')
  assert.equal(imported.transcript[0].words.length, 1)

  // 删除第 2 句（index 1）
  const { project: edited } = await store.edit({
    projectId: imported.id,
    revision: imported.revision,
    operationId: 'cut-1',
    action: 'cut',
    indices: [1],
  })
  assert.deepEqual(edited.deleted, [1])
  assert.deepEqual(keepRanges(edited), [[0, 1.0], [2.0, edited.duration]])
  assert.equal(existingCutReceipt(edited, [2], 'cut'), null, '尚未渲染时不可复用')

  // 真 FFmpeg 渲染粗剪版
  await store.render(edited)
  const afterRender = await store.get(imported.id)
  assert.equal(afterRender.versions.length, 1)
  assert.equal(afterRender.versions[0].revision, afterRender.revision)
  assert.deepEqual(afterRender.versions[0].deleted, [1])
  const receipt = existingCutReceipt(afterRender, [2], 'cut')
  assert.ok(receipt, '同一 revision 且删句一致时可直接复用粗剪回执')
  assert.match(receipt.summary, /删了 1 句/u)

  // 继续删第 1 句后，revision 变化，旧粗剪版不再被错误复用
  const { project: editedAgain } = await store.edit({
    projectId: imported.id,
    revision: afterRender.revision,
    operationId: 'cut-2',
    action: 'cut',
    indices: [0],
  })
  assert.equal(existingCutReceipt(editedAgain, [1], 'cut'), null, '修改删句后 revision 改变，必须重新渲染')

  // 恢复第 1 句
  const { project: restored } = await store.edit({
    projectId: imported.id,
    revision: editedAgain.revision,
    operationId: 'restore-1',
    action: 'restore',
    indices: [0],
  })
  assert.deepEqual(restored.deleted, [1])
})

test('历史网感成片版本（含 creativeDirectory）在 clipVersions 中保持只读可播放兼容', () => {
  const legacyProject = {
    id: '11111111-1111-1111-1111-111111111111',
    duration: 42.5,
    versions: [
      { id: 'v-cut-1', label: '剪辑版本 1', duration: 38.2, createdAt: '2026-10-01T00:00:00Z' },
      { id: 'v-legacy-full', label: '网感包装 v1', duration: 38.2, creativeDirectory: '/tmp/legacy/creative', createdAt: '2026-10-02T00:00:00Z' },
    ],
  }
  const versions = clipVersions(legacyProject, '/tmp/store/projects/11111111-1111-1111-1111-111111111111')
  assert.equal(versions.length, 3)
  assert.equal(versions[0].id, 'original')
  assert.equal(versions[1].full, false)
  assert.equal(versions[2].full, true)
  assert.match(versions[2].file, /outputs\/v-legacy-full\.mp4$/u)
})

test('qa-reader 读取 richness.json、手机检查图与静帧，并支持按需 FFmpeg scanFootageQa', async t => {
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-qa-test-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const qaDir = path.join(work, '检查')
  const stillsDir = path.join(work, '静帧')
  await mkdir(qaDir, { recursive: true })
  await mkdir(stillsDir, { recursive: true })

  await writeFile(path.join(qaDir, 'phone-390.jpg'), Buffer.from('fake-jpeg-data'))
  await writeFile(path.join(stillsDir, '黑底科技_7.60s.jpg'), Buffer.from('fake-still-1'))
  await writeFile(path.join(qaDir, 'richness.json'), JSON.stringify({
    window: 2.5,
    mean: 16.4,
    max: 24.8,
    flatCount: 0,
    totalPairs: 2,
    movingRatio: 0.91,
    longestStaticSec: 0.6,
    passed: true,
    rows: [
      { start: 0, end: 2.5, change: 14.2, flat: false },
      { start: 2.5, end: 5.0, change: 18.6, flat: false },
    ],
  }))

  const qa = await readProjectQa(work)
  assert.ok(qa)
  assert.equal(qa.status, 'pass')
  assert.equal(qa.richness.mean, 16.4)
  assert.equal(qa.richness.rows.length, 2)
  assert.equal(qa.richness.rows[1].change, 18.6)
  assert.equal(qa.phoneCheck.width, 390)
  assert.match(qa.phoneCheck.image, /phone-390\.jpg$/u)
  assert.equal(qa.stills.length, 1)
  assert.match(qa.stills[0].image, /黑底科技_7\.60s\.jpg$/u)

  // 真 FFmpeg 按需扫描
  const video = await makeTempVideo(work, 'scan-target.mp4', 3.0)
  const scanned = await scanFootageQa(video, path.join(work, 'qa'))
  assert.ok(scanned.richness.rows.length >= 1)
  assert.ok((await stat(path.join(work, 'qa', 'phone-390.jpg'))).size > 0)
  assert.ok((await stat(path.join(work, 'qa', 'qa-summary.json'))).size > 0)
})

test('animationStyles 读取内置与用户自定义竖屏风格，自定义同名覆盖内置', async t => {
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-styles-test-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const bundled = path.join(work, 'bundled')
  const custom = path.join(work, 'custom')
  await mkdir(path.join(bundled, '黑底科技', '静帧'), { recursive: true })
  await mkdir(path.join(custom, '黑底科技', '静帧'), { recursive: true })
  await mkdir(path.join(custom, '自定义蓝图', '静帧'), { recursive: true })

  await writeFile(path.join(bundled, '黑底科技', '风格卡.md'), '# 黑底科技\n\n深黑底色搭配电青线框，适合讲 AI、工具与技术原理。\n')
  await writeFile(path.join(bundled, '黑底科技', '静帧', '01.jpg'), Buffer.from('img1'))
  await writeFile(path.join(custom, '黑底科技', '风格卡.md'), '# 黑底科技\n\n自定义高对比黑底科技版，适合技术拆解。\n')
  await writeFile(path.join(custom, '黑底科技', '静帧', '01.jpg'), Buffer.from('img2'))
  await writeFile(path.join(custom, '自定义蓝图', '风格卡.md'), '# 自定义蓝图\n\n工程蓝图网格风，适合架构讲解。\n')
  await writeFile(path.join(custom, '自定义蓝图', '静帧', '01.jpg'), Buffer.from('img3'))

  const { styles } = animationStyles({ bundledDir: bundled, customDir: custom })
  assert.equal(styles.length, 2)
  const tech = styles.find(s => s.id === '黑底科技')
  assert.equal(tech.source, 'custom')
  assert.match(tech.summary, /自定义高对比/u)
  assert.equal(tech.size, '1080×1920')
  assert.equal(parseStyleCard('# 手绘笔记\n\n暖白纸面圆珠笔速写，适合讲学习方法。\n', '手绘笔记').suitableFor, '适合讲学习方法')
})
