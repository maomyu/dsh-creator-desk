import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { animationStyles } from '../src/studios/video/src/animation-styles.js'
import { readProjectQa } from '../src/studios/video/src/qa-reader.js'
import { executable, run } from '../src/studios/video/src/process.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ANIM_SKILL = path.join(ROOT, 'own-skills', 'dshdesk-video-animation')
const BUILD_SKILL = path.join(ROOT, 'own-skills', 'dshdesk-video-build')

const EXPECTED_STYLES = ['黑底科技', '立体卡通', '复古报刊', '复古剪纸', '扁平流程图', '手绘笔记', '超现实拼贴']

test('同步后的 dshdesk-video-animation 提供 7 套原生竖屏 1080×1920 风格且不含未完成风格或未授权音频', async () => {
  const { styles } = animationStyles()
  const ids = styles.map(s => s.id).sort()
  assert.deepEqual(ids, [...EXPECTED_STYLES].sort())
  assert.ok(!ids.includes('霓虹赛博'), '未完成的霓虹赛博不得出现在内置画风库')
  for (const style of styles) {
    assert.equal(style.size, '1080×1920')
    assert.equal(style.source, 'bundled')
    assert.ok(style.summary.length > 8, `${style.id} 缺少简介`)
    assert.equal(style.previews.length, 3, `${style.id} 应有 3 张竖屏静帧`)
    assert.ok((await stat(style.preview)).size > 5000, `${style.id} 静帧文件异常`)
  }
  const exFiles = await readdir(path.join(ANIM_SKILL, 'examples', 'token'))
  assert.ok(!exFiles.some(name => /\.wav$/iu.test(name)), '不得随包分发未授权示例人声 .wav')
  const buildSkillMd = await readFile(path.join(BUILD_SKILL, 'SKILL.md'), 'utf8')
  const animSkillMd = await readFile(path.join(ANIM_SKILL, 'SKILL.md'), 'utf8')
  assert.ok(!buildSkillMd.includes('vendor/wanggan'), 'dshdesk-video-build 不得残留 vendor/wanggan 引用')
  assert.ok(animSkillMd.includes('1080×1920'), 'dshdesk-video-animation SKILL.md 应标明原生竖屏规范')
})

test('新建作品.mjs 默认创建 1080×1920 竖屏工程并支持 --size 1920x1080', async t => {
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-anim-scaffold-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const vDir = path.join(work, 'vertical-demo')
  execFileSync(process.execPath, [
    path.join(ANIM_SKILL, 'pipeline', '新建作品.mjs'),
    vDir, '--style', '黑底科技', '--example', 'token',
  ], { encoding: 'utf8' })
  const vConf = JSON.parse(await readFile(path.join(vDir, '作品.json'), 'utf8'))
  assert.deepEqual(vConf.size, [1080, 1920])
  assert.ok((await stat(path.join(vDir, 'index.html'))).size > 1000)
  assert.ok((await stat(path.join(vDir, 'timeline.js'))).size > 1000)

  const hDir = path.join(work, 'landscape-demo')
  execFileSync(process.execPath, [
    path.join(ANIM_SKILL, 'pipeline', '新建作品.mjs'),
    hDir, '--style', '扁平流程图', '--example', 'token', '--size', '1920x1080',
  ], { encoding: 'utf8' })
  const hConf = JSON.parse(await readFile(path.join(hDir, '作品.json'), 'utf8'))
  assert.deepEqual(hConf.size, [1920, 1080])
})

test('review-cut.mjs 与 dashi-scan.mjs 产出统一验片产物（phone-390.jpg / richness.json / qa-summary.json）并被 qa-reader 正确读取', async t => {
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-qa-scripts-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const mp4 = path.join(work, 'portrait.mp4')
  // 生成 6 秒竖屏 540×960 动态测试视频（20fps → 120 帧）
  await run(executable('ffmpeg'), [
    '-nostdin', '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=20:duration=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', mp4,
  ], { timeout: 30000 })

  const editJson = path.join(work, 'edit.json')
  await writeFile(editJson, JSON.stringify({
    fps: 20,
    frames: 120,
    shots: [
      { id: 'S1', from: 0, until: 60, note: '开场画面', anchors: ['关键点'] },
      { id: 'S2', from: 60, until: 120, note: '结果停留' },
    ],
    cues: [
      { id: 1, text: '看这里的关键点', start: 0.4, end: 2.6 },
      { id: 2, text: '第二句展示结果', start: 3.1, end: 5.5 },
    ],
    marks: {
      关键点: { start: 1.2, end: 1.7 },
    },
  }))

  const reviewDir = path.join(work, 'qa', 'review')
  execFileSync(process.execPath, [path.join(BUILD_SKILL, 'scripts', 'review-cut.mjs'), mp4, editJson, reviewDir], { encoding: 'utf8' })
  assert.ok((await stat(path.join(reviewDir, 'phone-390.jpg'))).size > 1000)
  assert.ok((await stat(path.join(reviewDir, 'qa-summary.json'))).size > 50)
  assert.ok((await stat(path.join(reviewDir, 'review.json'))).size > 50)

  const scanDir = path.join(work, 'qa', 'scan')
  execFileSync(process.execPath, [
    path.join(BUILD_SKILL, 'scripts', 'dashi-scan.mjs'),
    path.join(ANIM_SKILL, 'pipeline'),
    mp4, scanDir, '--sub-band', '1460,1680',
  ], { encoding: 'utf8' })
  const richness = JSON.parse(await readFile(path.join(scanDir, 'richness.json'), 'utf8'))
  assert.ok(richness.rows.length >= 1)
  assert.deepEqual(richness.excludedBand, [1460, 1680])

  const qa = await readProjectQa(work)
  assert.ok(qa, 'readProjectQa 应读到统一验片结果')
  assert.ok(qa.phoneCheck && qa.phoneCheck.image.endsWith('phone-390.jpg'))
  assert.ok(qa.richness && qa.richness.rows.length >= 1)
  assert.ok(qa.shots && qa.shots.length >= 3)
})
