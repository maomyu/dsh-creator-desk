// Dashi's before/after keyword check, applied to the decoded delivery MP4.
// Also sample the end of the spoken sentence, shots without keywords,
// generate a 390px phone preview check image (phone-390.jpg), and emit qa-summary.json.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const [movie, timeline, folder] = process.argv.slice(2)
if (!movie || !timeline || !folder || process.argv.length !== 5) {
  throw Error('用法：node review-cut.mjs 最终成片.mp4 edit.json 新验片目录')
}
const out = resolve(folder)
const file = resolve(movie)
const raw = readFileSync(timeline)
const { fps, frames, shots, cues, marks } = JSON.parse(raw)
if (!Number.isSafeInteger(fps) || fps <= 0 || !Number.isSafeInteger(frames) || frames <= 0 ||
    !Array.isArray(shots) || !shots.length || !Array.isArray(cues) || !marks || typeof marks !== 'object' || Array.isArray(marks)) {
  throw Error('需要 screen-edit 生成的完整时间线')
}
const info = JSON.parse(execFileSync('ffprobe', ['-v','error','-select_streams','v:0',
  '-show_entries','stream=duration,width,height','-of','json',file], { encoding:'utf8' }))
const stream = info.streams?.[0]
const seconds = Number(stream?.duration)
if (!Number.isFinite(seconds) || Math.abs(seconds - frames / fps) >= 1 / fps) {
  throw Error('成片视频轨时长与时间线不符')
}

const frameAt = t => Math.min(frames - 1, Math.max(0, Math.floor(t * fps + 1e-7)))
const lastBefore = end => Math.min(frames - 1, Math.max(0, Math.ceil(end * fps - 1e-7) - 1))
const item = (label, frame) => ({ label, frame })
const rows = []
const reviewedCues = new Set()
const shotAt = frame => shots.find(shot => shot.from <= frame && frame < shot.until)
function sampleSpan(name, cue, start, end) {
  if (end < start) return
  const mid = Math.floor((start + end) / 2)
  const shot = shotAt(mid)
  if (!shot) throw Error('时间线缺少镜头：' + mid)
  rows.push({shot:shot.id, target:shot.note || '', name, cue, frames:[
    item('开头',start), item('中段',mid), item('末帧',end)
  ]})
}
for (const [name, mark] of Object.entries(marks)) {
  const tolerance = .00001
  const covers = (cue, time) => cue.start - tolerance <= time && cue.end + tolerance >= time
  const first = cues.find(cue => covers(cue, mark.start) && covers(cue, mark.end)) ||
    cues.find(cue => covers(cue, mark.start) && cue.end > mark.start) || cues.find(cue => covers(cue, mark.start))
  const last = first && (covers(first, mark.end) ? first :
    cues.find(cue => covers(cue, mark.end) && cue.start < mark.end) || cues.find(cue => covers(cue, mark.end)))
  const shot = shotAt(frameAt(mark.start))
  if (!first || !last || !shot) throw Error('时间线中找不到口播或镜头：' + name)
  const spoken = cues.slice(cues.indexOf(first), cues.indexOf(last) + 1).map(cue => cue.text).join(' ')
  reviewedCues.add(last)
  const samples = [
    item('词前 0.10 秒',frameAt(mark.start - .10)), item('词后 0.35 秒',frameAt(mark.start + .35)),
    item('句末',lastBefore(last.end))
  ]
  for (const cue of cues) {
    if (cue !== last && covers(cue, mark.end) && lastBefore(cue.end) !== lastBefore(last.end)) {
      samples.push(item('相邻句末',lastBefore(cue.end)))
    }
  }
  rows.push({ shot:shot.id, target:shot.note || '', name, cue:spoken, frames:samples })
}
for (const shot of shots) {
  if (shot.anchors?.length) continue
  sampleSpan('镜头抽查','',shot.from,shot.until - 1)
}
let previousHide = 0
for (const cue of cues) {
  if (!reviewedCues.has(cue)) sampleSpan('字幕抽查',cue.text,frameAt(cue.start),lastBefore(cue.end))
  const show = cue.show ?? cue.start
  if (show > previousHide) sampleSpan('字幕留白','',Math.ceil(previousHide * fps - 1e-7),lastBefore(show))
  previousHide = cue.hide ?? cue.end
}
if (cues.length && previousHide < frames / fps) {
  sampleSpan('字幕留白','',Math.ceil(previousHide * fps - 1e-7),frames - 1)
}
if (!rows.some(row => row.frames.some(f => f.frame === frames - 1))) {
  sampleSpan('成片结尾','',frames - 1,frames - 1)
}
const order = new Map(shots.map((s,i) => [s.id,i]))
rows.sort((a,b) => order.get(a.shot) - order.get(b.shot))
const numbers = [...new Set(rows.flatMap(row => row.frames.map(f => f.frame)))].sort((a,b) => a - b)
if (numbers.some(n => !Number.isSafeInteger(n) || n < 0 || n >= frames)) throw Error('抽帧位置超出时间线')
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const hash = createHash('sha256')
for await (const chunk of createReadStream(file)) hash.update(chunk)
mkdirSync(dirname(out), { recursive: true })
mkdirSync(out) // Refuse existing folders, including another concurrent run.
try {
  const files = new Map()
  for (let offset = 0; offset < numbers.length; offset += 200) {
    const batch = numbers.slice(offset, offset + 200)
    const filter = 'fps=' + fps + ':start_time=0:round=up,select=' + batch.map(n => 'eq(n\\,' + n + ')').join('+') + ',scale=480:-2'
    execFileSync('ffmpeg', ['-nostdin','-v','error','-i',file,'-map','0:v:0','-vf',filter,'-fps_mode','vfr',
      '-frames:v',String(batch.length),'-start_number',String(offset + 1),'-q:v','2',join(out,'frame-%06d.jpg')])
    for (const [i,n] of batch.entries()) {
      const name = 'frame-' + String(offset + i + 1).padStart(6,'0') + '.jpg'
      if (!existsSync(join(out,name))) throw Error('成片缺少目标帧：' + n)
      files.set(n,name)
    }
  }
  for (const row of rows) for (const f of row.frames) f.file = files.get(f.frame)

  // Generate 390px phone preview check image (start / middle / end vertically stacked, or single frame for very short clips).
  const phoneFile = join(out, 'phone-390.jpg')
  const stamps = seconds >= 1.5
    ? [seconds * 0.18, seconds * 0.5, seconds * 0.82].map(t => Math.max(0, Math.min(seconds - 0.05, t)).toFixed(2))
    : [Math.max(0, Math.min(seconds - 0.05, seconds * 0.3)).toFixed(2)]
  if (stamps.length === 3) {
    execFileSync('ffmpeg', [
      '-nostdin', '-v', 'error', '-y',
      '-ss', stamps[0], '-i', file,
      '-ss', stamps[1], '-i', file,
      '-ss', stamps[2], '-i', file,
      '-filter_complex', '[0:v]scale=390:-2[v0];[1:v]scale=390:-2[v1];[2:v]scale=390:-2[v2];[v0][v1][v2]vstack=inputs=3[out]',
      '-map', '[out]', '-frames:v', '1', '-q:v', '3', phoneFile,
    ])
  } else {
    execFileSync('ffmpeg', [
      '-nostdin', '-v', 'error', '-y',
      '-ss', stamps[0], '-i', file,
      '-frames:v', '1', '-vf', 'scale=390:-2', '-q:v', '3', phoneFile,
    ])
  }

  const videoSha256 = hash.digest('hex')
  const timelineSha256 = createHash('sha256').update(raw).digest('hex')
  const report = { videoSha256, timelineSha256, fps, frames, phonePreview: 'phone-390.jpg', rows }
  const sections = rows.map(row => '<section><h2>' + escape(row.shot) + ' · ' + escape(row.name) + '</h2><p>' +
    escape(row.cue) + '　' + escape(row.target) + '</p><div>' + row.frames.map(f => '<figure><figcaption>' +
    f.label + ' · ' + (f.frame/fps).toFixed(2) + ' 秒</figcaption><img width="480" src="' + f.file +
    '" alt="' + escape(row.name) + ' ' + f.label + '"></figure>').join('') + '</div></section>').join('\n')
  writeFileSync(join(out,'review.json'), JSON.stringify(report,null,2))
  writeFileSync(join(out,'qa-summary.json'), JSON.stringify({
    version: 1,
    updatedAt: new Date().toISOString(),
    videoFile: file,
    duration: Number(seconds.toFixed(2)),
    width: Number(stream?.width) || 0,
    height: Number(stream?.height) || 0,
    phonePreview: 'phone-390.jpg',
    reviewFile: 'review.json',
    rowCount: rows.length,
    frameCount: numbers.length,
    passed: true,
  }, null, 2) + '\n')
  writeFileSync(join(out,'index.html'), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>成片逐镜核验</title><style>body{font:16px system-ui;margin:24px;color:#211f1b}section{margin-bottom:32px}section div{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;max-width:100%}img{display:block;max-width:100%;height:auto}</style><h1>成片逐镜核验</h1><p>逐行查看目标、动作和结果。返修记下秒数、对象和具体改法。</p><section><h2>手机 390px 宽实看</h2><figure><img width="390" src="phone-390.jpg" alt="手机 390px 宽实看"></figure></section>' + sections + '</html>')
  console.log(rows.length + ' 组，' + numbers.length + ' 帧：' + join(out,'index.html'))
} catch (error) {
  rmSync(out,{recursive:true,force:true})
  throw error
}
