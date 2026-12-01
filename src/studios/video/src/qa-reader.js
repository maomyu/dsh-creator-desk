import { mkdir, readdir, readFile, realpath, stat, rm } from 'node:fs/promises'
import path from 'node:path'
import { atomic } from './atomic.js'
import { executable, run } from './process.js'

const IMAGE_RE = /\.(?:png|jpe?g|webp)$/iu
const naturalCompare = (a, b) => a.localeCompare(b, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
const QA_CACHE_MAX = 64
const qaCache = new Map()

function putQaCache(key, entry) {
  if (qaCache.has(key)) qaCache.delete(key)
  qaCache.set(key, entry)
  while (qaCache.size > QA_CACHE_MAX) {
    qaCache.delete(qaCache.keys().next().value)
  }
}

async function safeStat(file) {
  try { return await stat(file) } catch { return null }
}

async function safeJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return null }
}

async function safeText(file) {
  try { return await readFile(file, 'utf8') } catch { return '' }
}

function formatMaxRange(rows) {
  if (!rows.length) return ''
  let best = rows[0]
  for (const row of rows) {
    if (row.change > best.change) best = row
  }
  return `${best.start}–${best.end} 秒`
}

function stillLabel(file, idx) {
  const base = path.basename(file, path.extname(file))
  const secMatch = /_([\d.]+s)$/iu.exec(base)
  if (secMatch) return `静帧 ${idx + 1}（${secMatch[1]}）`
  return base || `静帧 ${idx + 1}`
}

function parseRichnessText(text, dir) {
  if (!text) return null
  const avgMatch = /相邻格变化：平均\s*([\d.]+)/u.exec(text)
  const flatMatch = /几乎没变\s*(\d+)\s*\/\s*(\d+)/u.exec(text)
  const movingMatch = /在动的帧：(\d+)%/u.exec(text)
  const stillMatch = /最长静止：([\d.]+)\s*秒/u.exec(text)
  const everyMatch = /每\s*([\d.]+)\s*秒一格/u.exec(text)
  const verdictPass = /判定：过/u.test(text)
  const verdictFail = /判定：不过/u.test(text)
  if (!avgMatch && !flatMatch && !verdictPass && !verdictFail) return null
  const rows = []
  for (const match of text.matchAll(/第\s*\d+\s*→\s*\d+\s*格（([\d.]+)\s*→\s*([\d.]+)\s*秒）：([\d.]+)(.*)/gu)) {
    const start = Number(match[1])
    const end = Number(match[2])
    const change = Number(match[3])
    const stagnant = match[4].includes('几乎没变')
    rows.push({ start, end, change, score: change, stagnant, flat: stagnant })
  }
  const passed = verdictPass ? true : verdictFail ? false : null
  const mean = avgMatch ? Number(avgMatch[1]) : (rows.length ? Number((rows.reduce((s, r) => s + r.change, 0) / rows.length).toFixed(2)) : null)
  const max = rows.length ? Number(Math.max(...rows.map(r => r.change)).toFixed(2)) : null
  const stagnantCount = flatMatch ? Number(flatMatch[1]) : rows.filter(w => w.stagnant).length
  const totalWindows = flatMatch ? Number(flatMatch[2]) : rows.length
  const movingPercent = movingMatch ? Number(movingMatch[1]) : null
  const longestStillSeconds = stillMatch ? Number(stillMatch[1]) : null
  const windowSeconds = everyMatch ? Number(everyMatch[1]) : 2.5
  return {
    passed,
    window: windowSeconds,
    windowSeconds,
    mean,
    max,
    maxRange: formatMaxRange(rows),
    avgScore: mean,
    flatCount: stagnantCount,
    stagnantCount,
    totalWindows,
    movingPercent,
    longestStillSeconds,
    rows,
    windows: rows,
    contactSheet: '',
    detail: [
      mean != null && `平均变化 ${mean}`,
      totalWindows > 0 && `停滞 ${stagnantCount}/${totalWindows} 格`,
      movingPercent != null && `动帧 ${movingPercent}%`,
      longestStillSeconds != null && `最长静止 ${longestStillSeconds}s`,
    ].filter(Boolean).join(' · '),
    dir,
  }
}

function normalizeRichness(raw, baseDir) {
  if (!raw || typeof raw !== 'object') return null
  const source = raw.richness && typeof raw.richness === 'object' ? raw.richness : raw
  const rawList = Array.isArray(source.rows) ? source.rows : (Array.isArray(source.windows) ? source.windows : [])
  const rows = rawList.map(w => {
    const change = Number(w.change ?? w.score ?? w.avgScore ?? 0)
    const stagnant = Boolean(w.stagnant ?? w.flat)
    return {
      start: Number(w.start) || 0,
      end: Number(w.end) || 0,
      change,
      score: change,
      stagnant,
      flat: stagnant,
    }
  })
  const totalWindows = Number.isFinite(source.totalWindows)
    ? source.totalWindows
    : (Number.isFinite(source.totalPairs) ? source.totalPairs : rows.length)
  const stagnantCount = Number.isFinite(source.stagnantCount)
    ? source.stagnantCount
    : (Number.isFinite(source.flatCount) ? source.flatCount : rows.filter(w => w.stagnant).length)
  const mean = Number.isFinite(source.mean)
    ? source.mean
    : (Number.isFinite(source.avgScore) ? source.avgScore : (rows.length ? Number((rows.reduce((s, r) => s + r.change, 0) / rows.length).toFixed(2)) : null))
  const max = Number.isFinite(source.max)
    ? source.max
    : (rows.length ? Number(Math.max(...rows.map(r => r.change)).toFixed(2)) : null)
  const movingPercent = Number.isFinite(source.movingPercent)
    ? source.movingPercent
    : (Number.isFinite(source.movingRatio) ? Math.round(source.movingRatio * 100) : null)
  const longestStillSeconds = Number.isFinite(source.longestStillSeconds)
    ? source.longestStillSeconds
    : (Number.isFinite(source.longestStaticSec) ? source.longestStaticSec : null)
  const windowSeconds = Number(source.window ?? source.windowSeconds) || 2.5
  const passed = typeof source.passed === 'boolean' ? source.passed : (typeof raw.passed === 'boolean' ? raw.passed : null)
  const sheetRel = source.contactSheet || source.sheet || raw.contactSheet || ''
  const contactSheet = sheetRel ? (path.isAbsolute(sheetRel) ? sheetRel : path.join(baseDir, sheetRel)) : ''
  return {
    passed,
    window: windowSeconds,
    windowSeconds,
    mean,
    max,
    maxRange: source.maxRange || formatMaxRange(rows),
    avgScore: mean,
    flatCount: stagnantCount,
    stagnantCount,
    totalWindows,
    movingPercent,
    longestStillSeconds,
    rows,
    windows: rows,
    contactSheet,
    detail: source.detail || [
      mean != null && `平均变化 ${mean}`,
      totalWindows > 0 && `停滞 ${stagnantCount}/${totalWindows} 段`,
      movingPercent != null && `动态帧 ${movingPercent}%`,
      longestStillSeconds != null && `最长静止 ${longestStillSeconds}s`,
    ].filter(Boolean).join(' · '),
  }
}

function normalizeReview(raw, dir, htmlExists) {
  if (!raw || !Array.isArray(raw.rows)) return null
  const fps = Number(raw.fps) || 30
  const frames = Number(raw.frames) || 0
  const rows = raw.rows.map(row => ({
    shot: String(row.shot || ''),
    name: String(row.name || ''),
    cue: String(row.cue || ''),
    target: String(row.target || ''),
    frames: Array.isArray(row.frames) ? row.frames.map(frame => ({
      label: String(frame.label || ''),
      frame: Number(frame.frame) || 0,
      time: Number(((Number(frame.frame) || 0) / fps).toFixed(2)),
      file: frame.file ? (path.isAbsolute(frame.file) ? frame.file : path.join(dir, frame.file)) : '',
    })) : [],
  }))
  return {
    fps,
    frames,
    rowCount: rows.length,
    dir,
    htmlFile: htmlExists ? path.join(dir, 'index.html') : '',
    rows,
  }
}

async function collectCandidateDirs(projectDir) {
  const rootInfo = await safeStat(projectDir)
  if (!rootInfo?.isDirectory()) return []
  const rootReal = await realpath(projectDir).catch(() => projectDir)
  const dirs = []
  const seen = new Set()

  const add = async dir => {
    const info = await safeStat(dir)
    if (!info?.isDirectory()) return false
    const real = await realpath(dir).catch(() => '')
    if (!real || (real !== rootReal && !real.startsWith(rootReal + path.sep)) || seen.has(real)) return false
    seen.add(real)
    dirs.push({ dir: real, mtimeMs: info.mtimeMs })
    return true
  }

  await add(projectDir)
  const named = ['qa', '检查', 'review', 'reviews', '验片', '静帧', '动画', 'notes/qa', 'notes/review', 'outputs/qa', 'outputs/检查']
  const existingNamed = (await Promise.all(named.map(async rel => {
    const full = path.join(projectDir, rel)
    return (await add(full)) ? full : null
  }))).filter(Boolean)
  await Promise.all(existingNamed.map(async full => {
    // Inspect up to 2 levels under QA/review/animation folders (e.g. review/scan/起点-0秒 or 动画/静帧).
    const children = await readdir(full, { withFileTypes: true }).catch(() => [])
    const subdirs = (await Promise.all(children
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== '旧静帧' && entry.name !== 'node_modules')
      .map(async entry => {
        const subPath = path.join(full, entry.name)
        const subInfo = await safeStat(subPath)
        return subInfo ? { path: subPath, mtimeMs: subInfo.mtimeMs } : null
      }))).filter(Boolean)
    subdirs.sort((a, b) => b.mtimeMs - a.mtimeMs)
    for (const sub of subdirs.slice(0, 12)) {
      if (!await add(sub.path)) continue
      const grandchildren = await readdir(sub.path, { withFileTypes: true }).catch(() => [])
      await Promise.all(grandchildren
        .slice(0, 8)
        .filter(grand => grand.isDirectory() && !grand.name.startsWith('.') && grand.name !== '旧静帧')
        .map(grand => add(path.join(sub.path, grand.name))))
    }
  }))
  return dirs
}

/**
 * Read unified QA evidence from a project directory (footage clip, explainer animation,
 * or Hypit remake). Returns null when no QA artifacts exist yet.
 */
export async function readProjectQa(projectDir) {
  if (!projectDir || typeof projectDir !== 'string') return null
  const dirs = await collectCandidateDirs(projectDir)
  if (!dirs.length) { qaCache.delete(projectDir); return null }

  const dirSig = dirs.map(d => `${d.dir}:${d.mtimeMs}`).sort().join('\n')
  const cached = qaCache.get(projectDir)
  if (cached && cached.dirSig === dirSig) {
    let valid = true
    if (cached.fileChecks.length) {
      const stats = await Promise.all(cached.fileChecks.map(f => safeStat(f.file)))
      for (let i = 0; i < stats.length; i++) {
        const st = stats[i]
        if (!st || st.mtimeMs !== cached.fileChecks[i].mtimeMs || st.size !== cached.fileChecks[i].size) {
          valid = false
          break
        }
      }
    }
    if (valid) return cached.value
  }
  const trackedFiles = new Map()
  const track = (file, info) => { if (file && info) trackedFiles.set(file, { file, mtimeMs: info.mtimeMs, size: info.size }) }

  let newestMtime = 0
  let bestRichness = null
  let bestRichnessMtime = -1
  let bestReview = null
  let bestReviewMtime = -1
  let phonePreview = ''
  let phoneMtime = -1
  let marksSheet = ''
  let marksMtime = -1
  let marksNote = ''
  const scanSheets = new Map()
  const stills = new Map()

  const touch = mtime => { if (mtime > newestMtime) newestMtime = mtime }

  for (const { dir } of dirs) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const baseName = path.basename(dir)
    const isStillsDir = baseName === '静帧'
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue
      const file = path.join(dir, entry.name)
      const info = await safeStat(file)
      if (!info || !info.size) continue
      const name = entry.name

      if (name === 'qa-summary.json' || name === 'richness.json') {
        track(file, info)
        const raw = await safeJson(file)
        const parsed = normalizeRichness(raw, dir)
        if (parsed && info.mtimeMs >= bestRichnessMtime) {
          bestRichness = parsed
          bestRichnessMtime = info.mtimeMs
          touch(info.mtimeMs)
          if (raw?.phonePreview) {
            const p = path.isAbsolute(raw.phonePreview) ? raw.phonePreview : path.join(dir, raw.phonePreview)
            const pInfo = await safeStat(p)
            if (pInfo?.isFile() && pInfo.mtimeMs >= phoneMtime) {
              phonePreview = p
              phoneMtime = pInfo.mtimeMs
              track(p, pInfo)
            }
          }
        }
      } else if (name === '丰富度.txt') {
        track(file, info)
        const parsed = parseRichnessText(await safeText(file), dir)
        if (parsed && info.mtimeMs > bestRichnessMtime) {
          const sheet = path.join(dir, '丰富度_扫片.png')
          const sheetInfo = await safeStat(sheet)
          if (sheetInfo?.isFile()) { parsed.contactSheet = sheet; track(sheet, sheetInfo) }
          bestRichness = parsed
          bestRichnessMtime = info.mtimeMs
          touch(info.mtimeMs)
        }
      } else if (name === 'review.json') {
        track(file, info)
        const raw = await safeJson(file)
        const htmlExists = Boolean((await safeStat(path.join(dir, 'index.html')))?.isFile())
        const parsed = normalizeReview(raw, dir, htmlExists)
        if (parsed && info.mtimeMs >= bestReviewMtime) {
          bestReview = parsed
          bestReviewMtime = info.mtimeMs
          touch(info.mtimeMs)
        }
      } else if (/^(?:phone-390|.*(?:390|480)宽检查)\.(?:png|jpe?g|webp)$/iu.test(name)) {
        track(file, info)
        if (info.mtimeMs >= phoneMtime) {
          phonePreview = file
          phoneMtime = info.mtimeMs
          touch(info.mtimeMs)
        }
      } else if (/^卡点.*\.png$/iu.test(name)) {
        track(file, info)
        if (info.mtimeMs >= marksMtime) {
          marksSheet = file
          marksMtime = info.mtimeMs
          touch(info.mtimeMs)
        }
      } else if (/^卡点.*_说明\.txt$/iu.test(name)) {
        track(file, info)
        marksNote = (await safeText(file)).trim().slice(0, 2000)
        touch(info.mtimeMs)
      } else if (/^(?:扫片.*|丰富度_扫片)\.png$/iu.test(name)) {
        track(file, info)
        scanSheets.set(file, info.mtimeMs)
        touch(info.mtimeMs)
      } else if (IMAGE_RE.test(name) && (isStillsDir || /_静帧_[\d.-]+s\.(?:png|jpe?g|webp)$/iu.test(name))) {
        track(file, info)
        stills.set(file, info.mtimeMs)
        touch(info.mtimeMs)
      }
    }
  }

  if (bestRichness?.contactSheet && !scanSheets.has(bestRichness.contactSheet)) {
    const info = await safeStat(bestRichness.contactSheet)
    if (info?.isFile()) scanSheets.set(bestRichness.contactSheet, info.mtimeMs)
  }

  const stillList = [...stills.keys()].sort(naturalCompare)
  const scanSheetList = [...scanSheets.keys()].sort(naturalCompare)
  if (!bestRichness && !bestReview && !phonePreview && !marksSheet && !stillList.length && !scanSheetList.length) {
    putQaCache(projectDir, { dirSig, fileChecks: [...trackedFiles.values()], value: null })
    return null
  }

  const checks = []
  if (bestRichness) {
    checks.push({
      id: 'richness',
      label: '画面变化扫片',
      status: bestRichness.passed === true ? 'pass' : bestRichness.passed === false ? 'warn' : 'info',
      detail: bestRichness.detail || (bestRichness.passed ? '通过' : '发现画面停滞段'),
    })
  }
  if (phonePreview) {
    checks.push({ id: 'phone-preview', label: '手机小屏检查图', status: 'pass', detail: path.basename(phonePreview) })
  }
  if (marksSheet) {
    checks.push({ id: 'marks', label: '关键词卡点对照', status: 'pass', detail: path.basename(marksSheet) })
  }
  if (bestReview) {
    checks.push({ id: 'review', label: '逐镜抽帧核验', status: 'pass', detail: `${bestReview.rowCount} 组抽帧` })
  }
  if (stillList.length) {
    checks.push({ id: 'stills', label: '讲解动画静帧', status: 'info', detail: `${stillList.length} 张静帧` })
  }

  const passed = bestRichness?.passed === false ? false : (bestRichness?.passed === true || Boolean(bestReview) || Boolean(phonePreview) ? true : null)
  const status = passed === true ? 'pass' : passed === false ? 'warn' : 'info'
  const summaryParts = []
  if (bestRichness) summaryParts.push(bestRichness.passed === false ? `画面停滞 ${bestRichness.stagnantCount} 段` : '画面变化正常')
  if (bestReview) summaryParts.push(`${bestReview.rowCount} 组抽帧`)
  if (marksSheet) summaryParts.push('已出卡点对照')
  if (phonePreview) summaryParts.push('已出手机检查图')
  if (stillList.length) summaryParts.push(`${stillList.length} 张静帧`)
  const summary = summaryParts.join(' · ')
  const shots = bestReview
    ? bestReview.rows.flatMap(row => row.frames.map(frame => ({
      image: frame.file,
      file: frame.file,
      label: [row.shot, row.name || frame.label].filter(Boolean).join(' '),
      time: frame.time,
      shot: row.shot,
    })))
    : []
  const marks = marksSheet ? [{ image: marksSheet, file: marksSheet, label: '关键词卡点对照', note: marksNote }] : []
  const phoneCheck = phonePreview ? { image: phonePreview, width: 390, passed: true, label: '缩到 390 宽实看' } : null
  const stillObjects = stillList.map((file, idx) => ({ image: file, file, label: stillLabel(file, idx) }))

  const qaResult = {
    updatedAt: newestMtime ? new Date(newestMtime).toISOString() : new Date().toISOString(),
    passed,
    status,
    conclusion: summary,
    summary,
    checks,
    richness: bestRichness,
    review: bestReview,
    phoneCheck,
    phonePreview,
    marks,
    marksSheet,
    marksNote,
    shots,
    scanSheets: scanSheetList,
    stills: stillObjects,
  }
  putQaCache(projectDir, { dirSig, fileChecks: [...trackedFiles.values()], value: qaResult })
  return qaResult
}

async function probeVideo(file, signal) {
  const raw = await run(executable('ffprobe'), [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'format=duration:stream=duration,width,height:stream_side_data=rotation',
    '-of', 'json', file,
  ], { signal, timeout: 15000 })
  const info = JSON.parse(raw)
  const stream = info.streams?.[0]
  const duration = Number(info.format?.duration ?? stream?.duration)
  if (!stream || !Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频画面信息')
  const rotation = (stream.side_data_list || []).find(side => Number.isFinite(side.rotation))?.rotation || 0
  const sideways = Math.abs(rotation) % 180 === 90
  return {
    duration,
    width: sideways ? stream.height : stream.width,
    height: sideways ? stream.width : stream.height,
  }
}

function parseSceneScores(output) {
  const samples = []
  let currentTime = null
  for (const line of String(output || '').split(/\r?\n/u)) {
    const timeMatch = /pts_time:([\d.]+)/u.exec(line)
    if (timeMatch) {
      currentTime = Number(timeMatch[1])
      continue
    }
    const scoreMatch = /lavfi\.scene_score=([\d.]+)/u.exec(line)
    if (scoreMatch && currentTime !== null) {
      samples.push({ time: currentTime, score: Number(scoreMatch[1]) })
      currentTime = null
    }
  }
  return samples
}

function aggregateSceneWindows(samples, duration, windowSeconds = 2.5) {
  const count = Math.max(1, Math.ceil(duration / windowSeconds))
  const windows = []
  let movingSamples = 0
  let totalScored = 0
  let currentStillRun = 0
  let maxStillRun = 0

  for (let i = 1; i < samples.length; i += 1) {
    totalScored += 1
    if (samples[i].score > 0.002) {
      movingSamples += 1
      currentStillRun = 0
    } else {
      currentStillRun += 1
      if (currentStillRun > maxStillRun) maxStillRun = currentStillRun
    }
  }

  for (let i = 0; i < count; i += 1) {
    const start = Number((i * windowSeconds).toFixed(2))
    const end = Number(Math.min(duration, (i + 1) * windowSeconds).toFixed(2))
    const bucket = samples.filter((s, idx) => idx > 0 && s.time >= start && s.time < end + 0.01)
    const maxScore = bucket.length ? Math.max(...bucket.map(s => s.score)) : 0
    const avgScore = bucket.length ? bucket.reduce((sum, s) => sum + s.score, 0) / bucket.length : 0
    const change = Number((avgScore * 100).toFixed(2))
    const stagnant = bucket.length > 0 && maxScore < 0.004 && avgScore < 0.002
    windows.push({
      start,
      end,
      change,
      score: Number(avgScore.toFixed(4)),
      maxScore: Number(maxScore.toFixed(4)),
      stagnant,
      flat: stagnant,
    })
  }

  const stagnantCount = windows.filter(w => w.stagnant).length
  const mean = windows.length ? Number((windows.reduce((s, w) => s + w.change, 0) / windows.length).toFixed(2)) : 0
  const max = windows.length ? Number(Math.max(...windows.map(w => w.change)).toFixed(2)) : 0
  const avgScore = windows.length ? Number((windows.reduce((s, w) => s + w.score, 0) / windows.length).toFixed(4)) : 0
  const movingPercent = totalScored ? Math.round((movingSamples / totalScored) * 100) : 100
  const longestStillSeconds = Number((maxStillRun * 0.5).toFixed(1))
  const passed = stagnantCount === 0 && longestStillSeconds <= 4

  return {
    passed,
    window: windowSeconds,
    windowSeconds,
    mean,
    max,
    maxRange: formatMaxRange(windows),
    avgScore,
    flatCount: stagnantCount,
    stagnantCount,
    totalWindows: windows.length,
    movingPercent,
    longestStillSeconds,
    rows: windows,
    windows,
    detail: `共 ${windows.length} 段（每 ${windowSeconds}s），停滞 ${stagnantCount} 段 · 动态帧 ${movingPercent}% · 最长静止 ${longestStillSeconds}s`,
  }
}

async function generatePhonePreview(videoFile, outFile, duration, signal) {
  const ffmpeg = executable('ffmpeg')
  const stamps = duration >= 1.5
    ? [duration * 0.18, duration * 0.5, duration * 0.82].map(t => Math.max(0, Math.min(duration - 0.05, t)).toFixed(2))
    : [Math.max(0, Math.min(duration - 0.05, duration * 0.3)).toFixed(2)]

  if (stamps.length === 3) {
    try {
      await run(ffmpeg, [
        '-nostdin', '-v', 'error', '-y',
        '-ss', stamps[0], '-i', videoFile,
        '-ss', stamps[1], '-i', videoFile,
        '-ss', stamps[2], '-i', videoFile,
        '-filter_complex', '[0:v]scale=390:-2[v0];[1:v]scale=390:-2[v1];[2:v]scale=390:-2[v2];[v0][v1][v2]vstack=inputs=3[out]',
        '-map', '[out]', '-frames:v', '1', '-q:v', '3', outFile,
      ], { signal, timeout: 30000 })
      const info = await safeStat(outFile)
      if (info?.isFile() && info.size > 0) return outFile
    } catch {
      await rm(outFile, { force: true }).catch(() => {})
    }
  }

  await run(ffmpeg, [
    '-nostdin', '-v', 'error', '-y',
    '-ss', stamps[0], '-i', videoFile,
    '-frames:v', '1', '-vf', 'scale=390:-2', '-q:v', '3', outFile,
  ], { signal, timeout: 20000 })
  return outFile
}

/**
 * Lightweight on-demand local QA scan for any rendered video:
 * 1) Measures 2.5s-window scene change rate via ffmpeg scene_score.
 * 2) Renders a 390px-wide vertical phone preview check image (qa/phone-390.jpg).
 * 3) Persists qa/qa-summary.json atomically and returns the unified QA object.
 */
export async function scanFootageQa(videoFile, outDir, signal) {
  const info = await safeStat(videoFile)
  if (!info?.isFile() || !info.size) throw new Error('找不到可扫描的视频文件')
  await mkdir(outDir, { recursive: true })
  const meta = await probeVideo(videoFile, signal)
  const sceneOutput = await run(executable('ffmpeg'), [
    '-nostdin', '-hide_banner', '-v', 'error', '-i', videoFile,
    '-vf', "fps=2,scale=180:-2,select='gte(scene,0)',metadata=print:file=-",
    '-f', 'null', '-',
  ], { signal, timeout: 120000 })
  const samples = parseSceneScores(sceneOutput)
  const richness = aggregateSceneWindows(samples, meta.duration, 2.5)
  const phoneFile = path.join(outDir, 'phone-390.jpg')
  await generatePhonePreview(videoFile, phoneFile, meta.duration, signal)
  const summaryPayload = {
    version: 1,
    scannedAt: new Date().toISOString(),
    videoFile,
    duration: Number(meta.duration.toFixed(2)),
    width: meta.width,
    height: meta.height,
    phonePreview: 'phone-390.jpg',
    passed: richness.passed,
    richness,
  }
  await atomic(path.join(outDir, 'qa-summary.json'), summaryPayload)
  const merged = path.basename(outDir) === 'qa'
    ? await readProjectQa(path.dirname(outDir))
    : await readProjectQa(outDir)
  return merged || {
    updatedAt: summaryPayload.scannedAt,
    passed: richness.passed,
    status: richness.passed ? 'pass' : 'warn',
    conclusion: richness.passed ? '画面变化正常 · 已出手机检查图' : `画面停滞 ${richness.stagnantCount} 段 · 已出手机检查图`,
    summary: richness.passed ? '画面变化正常 · 已出手机检查图' : `画面停滞 ${richness.stagnantCount} 段 · 已出手机检查图`,
    checks: [
      { id: 'richness', label: '画面变化扫片', status: richness.passed ? 'pass' : 'warn', detail: richness.detail },
      { id: 'phone-preview', label: '手机小屏检查图', status: 'pass', detail: 'phone-390.jpg' },
    ],
    richness,
    review: null,
    phoneCheck: { image: phoneFile, width: 390, passed: true, label: '缩到 390 宽实看' },
    phonePreview: phoneFile,
    marks: [],
    marksSheet: '',
    marksNote: '',
    shots: [],
    scanSheets: [],
    stills: [],
  }
}
