// Keep the upstream metric and contact sheets. Its decoder buffers a whole clip,
// so scan lengthy recordings in overlapping lossless review segments.
// Supports both legacy positional subtitle height [0..1079] and --sub-band y1,y2
// (portrait raised subtitle band, e.g. 1460,1680), and writes unified richness.json + qa-summary.json.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const argv = process.argv.slice(2)
let subBand = null
const pos = []
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--sub-band') {
    const val = argv[++i]
    if (!val || !/^\d+,\d+$/u.test(val)) throw Error('--sub-band 需要形如 1460,1680 的像素纵坐标区间')
    subBand = val
  } else {
    pos.push(argv[i])
  }
}

const [pipeline, input, folder, subText] = pos
if (!folder || pos.length > 4) {
  throw Error('用法：node dashi-scan.mjs pipeline目录 最终成片.mp4 新扫片目录 [字幕带参考高度0至1079 | --sub-band y1,y2]')
}
const sub = subText !== undefined ? Number(subText) : 170
if (!Number.isFinite(sub) || sub < 0 || sub >= 1080) {
  throw Error('字幕带参考高度需在 0 至 1079 之间')
}
const file = resolve(input), out = resolve(folder)
const checker = resolve(pipeline, '丰富度检查.mjs')
const checkerSupportsBand = readFileSync(checker, 'utf8').includes('--sub-band')

const stream = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
  '-show_entries','stream=duration,width,height,nb_frames,r_frame_rate:stream_side_data=rotation','-of','json',file])).streams[0]
const sec = Number(stream?.duration)
if (!(sec > 0 && stream.width > 0 && stream.height > 0)) throw Error('无法读取视频轨')
const [num, den] = String(stream.r_frame_rate).split('/').map(Number)
const fps = num / den
const rotation = (stream.side_data_list || []).find(side => Number.isFinite(side.rotation))?.rotation || 0
const sideways = Math.abs(rotation) % 180 === 90
const width = sideways ? stream.height : stream.width
const height = sideways ? stream.width : stream.height
const isPortrait = height > width
const useBand = subBand || (subText === undefined && isPortrait && checkerSupportsBand ? '1460,1680' : null)

const grayWidth = isPortrait && checkerSupportsBand ? 144 : 192
const grayHeight = useBand
  ? Math.round(grayWidth * height / width)
  : Math.round(192 * Math.round(height * (1 - sub / 1080)) / width)
if (!(fps > 0 && Number.isFinite(fps) && grayHeight > 0)) throw Error('无法计算扫片帧率或字幕区域')

const bufferBudget = 128 * 1024 * 1024
const estimatedFrames = Math.max(Number(stream.nb_frames) || 0, Math.ceil(sec * fps))
const scan = (src, dst) => {
  const args = [checker, src, '--outdir', dst]
  if (useBand && checkerSupportsBand) args.push('--sub-band', useBand)
  else args.push('--sub', String(sub))
  execFileSync(process.execPath, args, { stdio: 'inherit' })
}

function parseRichnessFromDir(dir, offsetSec = 0) {
  const jsonFile = join(dir, 'richness.json')
  if (existsSync(jsonFile)) {
    const data = JSON.parse(readFileSync(jsonFile, 'utf8'))
    const rows = (data.rows || []).map(row => ({
      start: Number((Number(row.start) + offsetSec).toFixed(2)),
      end: Number((Number(row.end) + offsetSec).toFixed(2)),
      change: Number(row.change),
      flat: Boolean(row.flat),
    }))
    return { ...data, rows }
  }
  const txtFile = join(dir, '丰富度.txt')
  if (!existsSync(txtFile)) return null
  const text = readFileSync(txtFile, 'utf8')
  const rows = []
  for (const m of text.matchAll(/第\s*\d+\s*→\s*\d+\s*格（([\d.]+)\s*→\s*([\d.]+)\s*秒）：([\d.]+)(.*)/gu)) {
    rows.push({
      start: Number((Number(m[1]) + offsetSec).toFixed(2)),
      end: Number((Number(m[2]) + offsetSec).toFixed(2)),
      change: Number(m[3]),
      flat: m[4].includes('几乎没变'),
    })
  }
  const movingMatch = /在动的帧：(\d+)%/u.exec(text)
  const stillMatch = /最长静止：([\d.]+)\s*秒/u.exec(text)
  const passed = /判定：过/u.test(text) ? true : /判定：不过/u.test(text) ? false : null
  return {
    window: 2.5,
    rows,
    movingRatio: movingMatch ? Number(movingMatch[1]) / 100 : null,
    longestStaticSec: stillMatch ? Number(stillMatch[1]) : null,
    passed,
  }
}

function writeUnifiedSummary(segments) {
  const seenStarts = new Set()
  const rows = []
  for (const seg of segments) {
    for (const row of seg.rows || []) {
      const key = row.start.toFixed(1)
      if (seenStarts.has(key)) continue
      seenStarts.add(key)
      rows.push(row)
    }
  }
  rows.sort((a, b) => a.start - b.start)
  const mean = rows.length ? Number((rows.reduce((s, r) => s + r.change, 0) / rows.length).toFixed(2)) : 0
  const max = rows.length ? Number(Math.max(...rows.map(r => r.change)).toFixed(2)) : 0
  const flatCount = rows.filter(r => r.flat).length
  const movingVals = segments.map(s => s.movingRatio).filter(Number.isFinite)
  const movingRatio = movingVals.length ? Number((movingVals.reduce((a, b) => a + b, 0) / movingVals.length).toFixed(3)) : null
  const stillVals = segments.map(s => s.longestStaticSec).filter(Number.isFinite)
  const longestStaticSec = stillVals.length ? Number(Math.max(...stillVals).toFixed(2)) : null
  const passed = flatCount === 0 && mean >= 10
  const richness = {
    window: 2.5,
    mean,
    max,
    flatCount,
    totalPairs: rows.length,
    movingRatio,
    longestStaticSec,
    passed,
    size: [width, height],
    ...(useBand ? { excludedBand: useBand.split(',').map(Number) } : { excludedBottom: sub }),
    rows,
  }
  writeFileSync(join(out, 'richness.json'), JSON.stringify(richness, null, 2) + '\n')
  const qaPath = join(out, 'qa-summary.json')
  let prev = {}
  if (existsSync(qaPath)) { try { prev = JSON.parse(readFileSync(qaPath, 'utf8')) } catch {} }
  writeFileSync(qaPath, JSON.stringify({ ...prev, version: 1, updatedAt: new Date().toISOString(), videoFile: file, richness, passed }, null, 2) + '\n')
}

mkdirSync(dirname(out),{recursive:true})
mkdirSync(out)
const temp = mkdtempSync(join(tmpdir(),'dashi-scan-'))
try {
  const segments = []
  if (!rotation && estimatedFrames * grayWidth * grayHeight <= bufferBudget) {
    scan(file,out)
    const parsed = parseRichnessFromDir(out, 0)
    if (parsed) segments.push(parsed)
  } else {
    const rate = Math.min(30,fps)
    const step = Math.min(30, Math.floor((bufferBudget / (grayWidth * grayHeight * rate) - 2.5) / 2.5) * 2.5)
    if (step < 2.5) throw Error('画面过窄，无法按原版比例扫片')
    const sample = join(temp,'window.mkv')
    for (let start = 0; start < sec; start += step) {
      const length = Math.min(step + 2.5,sec - start)
      console.log('全片 ' + start + ' 至 ' + (start + length) + ' 秒，检查采样 ' + rate + ' fps')
      execFileSync('ffmpeg',['-nostdin','-v','error','-y','-ss',String(start),'-i',file,
        '-map','0:v:0','-t',String(length),'-vf','fps=' + rate,'-an','-c:v','ffv1',sample])
      const segDir = join(out,'起点-' + start + '秒')
      scan(sample,segDir)
      const parsed = parseRichnessFromDir(segDir, start)
      if (parsed) segments.push(parsed)
      if (start + length >= sec) break
    }
  }
  if (segments.length) writeUnifiedSummary(segments)
} catch (error) {
  rmSync(out,{recursive:true,force:true})
  throw error
} finally {
  rmSync(temp,{recursive:true,force:true})
}
