/**
 * 逐帧看一条用户自己上传的参考视频（插件规划/39b · 复刻原片）。
 *
 * 参考视频由用户上传，分析在本机进行。
 * 在本机准备，交给对话模型看：
 *   1. ffmpeg 提取音轨，faster-whisper 在本机识别带时间点的口播；
 *   2. ffmpeg 找出切镜，每镜取中间一帧，将逐字稿按时间分到每一镜；
 *   3. 每镜的小图和口播一起发给工作台的对话模型，由它看画面、判断每一镜的画面怎么来。
 * 音频中间文件分析完即删，取证材料不进发布包。
 */
import { spawn } from 'node:child_process'
import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const fail = (code, message) => Object.assign(new Error(message), { code })

async function executables(name) {
  const found = []
  const dirs = new Set([...String(process.env.PATH || '').split(':').filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'])
  for (const dir of dirs) {
    const file = join(dir, name)
    try { await access(file); found.push(file) } catch {}
  }
  return found
}

function run(cmd, args, { signal, timeout = 10 * 60_000, onLine, onStderrLine } = {}) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = '', buf = '', errBuf = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout)
    const stop = () => child.kill('SIGKILL')
    signal?.addEventListener?.('abort', stop, { once: true })
    child.stdout.on('data', (c) => {
      out += c; buf += c
      let at
      while ((at = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, at); buf = buf.slice(at + 1); try { onLine?.(line) } catch {} }
    })
    child.stderr.on('data', (c) => {
      err = (err + c).slice(-20000)
      if (!onStderrLine) return
      errBuf += c
      let at
      while ((at = errBuf.indexOf('\n')) >= 0) { const line = errBuf.slice(0, at); errBuf = errBuf.slice(at + 1); onStderrLine(line) }
    })
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => {
      if (onStderrLine && errBuf) onStderrLine(errBuf)
      clearTimeout(timer); signal?.removeEventListener?.('abort', stop)
      if (signal?.aborted) return reject(Object.assign(new Error('已停止。'), { name: 'AbortError' }))
      code === 0 ? resolve({ out, err }) : reject(Object.assign(new Error(err.trim().split('\n').at(-1) || `退出码 ${code}`), { code: 'PROCESS_FAILED' }))
    })
  })
}

/** What this machine can do. Recognition is optional: without it the shots still come out, without lines. */
export async function analyzeReady() {
  const [[ffmpeg], [ffprobe], pythons] = await Promise.all(['ffmpeg', 'ffprobe', 'python3'].map(executables))
  if (!ffmpeg || !ffprobe) return { ready: false, reason: '本机没有 ffmpeg。用 Homebrew 安装：brew install ffmpeg' }
  return { ready: true, ffmpeg, ffprobe, python: pythons[0], pythons }
}

export async function extractReferenceAudio(file, output, { signal } = {}) {
  const env = await analyzeReady()
  if (!env.ready) throw fail('ANALYZE_UNAVAILABLE', env.reason)
  const { out } = await run(env.ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=index', '-of', 'csv=p=0', file], { signal })
  if (!out.trim()) return false
  await run(env.ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-map', '0:a:0', '-c:a', 'pcm_s24le', output], { signal })
  return true
}

export async function verifyVideo(file, { signal } = {}) {
  const env = await analyzeReady()
  if (!env.ready) throw fail('ANALYZE_UNAVAILABLE', env.reason)
  await run(env.ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-f', 'null', '-'], { signal })
}

export async function encodeVideoPreview(file, output, { signal } = {}) {
  const env = await analyzeReady()
  if (!env.ready) throw fail('ANALYZE_UNAVAILABLE', env.reason)
  await run(env.ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', "scale=w='min(720,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", '-pix_fmt', 'yuv420p',
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '6', '-crf', '32', '-b:v', '0', '-threads', '4',
    '-c:a', 'libopus', '-b:a', '96k', output], { signal })
}

/** Cut points from ffmpeg's scene score. Shots shorter than `minShot` seconds are merged into the previous one. */
export function shotsFrom(cuts, duration, { minShot = 0.4, maxShots = 40 } = {}) {
  const edges = [0, ...cuts.filter((t) => t > 0 && t < duration).sort((a, b) => a - b), duration]
  const shots = []
  for (let i = 0; i < edges.length - 1; i++) {
    const start = edges[i], end = edges[i + 1]
    if (shots.length && end - start < minShot) { shots.at(-1).end = end; continue }
    shots.push({ start, end })
  }
  // Too many cuts (a flashing video): keep the longest ones' boundaries.
  while (shots.length > maxShots) {
    let k = 1, best = Infinity
    for (let i = 1; i < shots.length; i++) { const len = shots[i].end - shots[i].start; if (len < best) { best = len; k = i } }
    shots[k - 1].end = shots[k].end
    shots.splice(k, 1)
  }
  return shots.map((s) => ({ start: round(s.start), end: round(s.end) }))
}
const round = (n) => Math.round(n * 100) / 100

/** Assign recognised lines to the shot they mostly fall in. */
export function linesByShot(shots, lines) {
  return shots.map((s) => lines.filter((l) => {
    const mid = (l.start + l.end) / 2
    return mid >= s.start && mid < s.end
  }).map((l) => l.text).join(''))
}

async function readNarration(file, audio, env, signal, onProgress) {
  onProgress?.({ stage: '提取原片音频', percent: 5 })
  try {
    await run(env.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-t', '900', audio], { signal })
  } catch (e) {
    if (signal?.aborted) throw e
    return { transcript: [], narrationStatus: 'failed', narrationReason: '原片有音轨，但提取音频失败。' }
  }
  onProgress?.({ stage: '识别原片旁白', percent: 12 })
  for (const python of env.pythons || (env.python ? [env.python] : [])) {
    let done
    try {
      await run(python, [join(HERE, 'whisper.py'), audio], { signal, timeout: 20 * 60_000, onLine: (line) => {
        try {
          const m = JSON.parse(line)
          if (m.type === 'progress') onProgress?.({ stage: '识别原片旁白', percent: 12 + Math.round(m.percent * 0.32) })
          if (m.type === 'done') done = m
        } catch {}
      } })
      if (!Array.isArray(done?.lines)) continue
      const transcript = done.lines.filter((l) => typeof l.text === 'string' && l.text.trim())
      return { transcript, narrationStatus: transcript.length ? 'ready' : 'no-speech' }
    } catch (e) {
      if (signal?.aborted) throw e
    }
  }
  return { transcript: [], narrationStatus: 'failed', narrationReason: '音频已提取，本机未能完成逐字稿识别。可重试或提供原旁白文字。' }
}

/**
 * Analyse one video file. Returns { duration, width, height, shots: [{ start, end, frame (jpeg Buffer),
 * motion, line }], transcript: [{ start, end, text }] }. What is in each frame is for the model to see.
 */
export async function analyzeVideo(file, { signal, onProgress, tools, transcribe = true } = {}) {
  const env = tools || await analyzeReady()
  if (!env.ready) throw fail('ANALYZE_UNAVAILABLE', env.reason)
  const info = JSON.parse((await run(env.ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], { signal, timeout: 60_000 })).out)
  const duration = Number(info.format?.duration) || 0
  const video = (info.streams || []).find((s) => s.codec_type === 'video')
  if (!video || !duration) throw fail('NOT_VIDEO', '这个文件里没有能读的视频画面。')
  if (duration > 15 * 60) throw fail('TOO_LONG', '参考视频最长 15 分钟。剪一段要复刻的部分再传。')
  const dir = await mkdtemp(join(tmpdir(), 'desk-analyze-'))
  try {
    const narration = !(info.streams || []).some((s) => s.codec_type === 'audio')
      ? { transcript: [], narrationStatus: 'no-audio' }
      : transcribe ? await readNarration(file, join(dir, 'audio.wav'), env, signal, onProgress)
        : { transcript: [], narrationStatus: 'unknown' }
    onProgress?.({ stage: '找切镜', percent: 45 })
    // Scene changes, plus the per-frame scene score to estimate movement inside each shot.
    const scores = []
    // Metadata can exceed the bounded diagnostic tail even on a short 60fps clip.
    // Consume it as it arrives so early cuts and motion evidence are retained.
    let t = null
    await run(env.ffmpeg, ['-hide_banner', '-nostats', '-xerror', '-i', file, '-vf', "scale=320:-2,select='gte(scene,0)',metadata=print", '-an', '-f', 'null', '-'], { signal, onStderrLine: (line) => {
      const pt = /pts_time:([\d.]+)/.exec(line); if (pt) t = Number(pt[1])
      const sc = /lavfi\.scene_score=([\d.]+)/.exec(line); if (sc && t !== null) scores.push({ t, s: Number(sc[1]) })
    } })
    const cuts = scores.filter((x) => x.s >= 0.3).map((x) => x.t)
    const shots = shotsFrom(cuts, duration)
    onProgress?.({ stage: `${shots.length} 镜，取画面`, percent: 55 })
    for (const [i, s] of shots.entries()) {
      const at = s.start + (s.end - s.start) / 2
      const out = join(dir, `shot-${String(i).padStart(2, '0')}.jpg`)
      await run(env.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '5', out], { signal, timeout: 60_000 })
      s.file = out
      const inside = scores.filter((x) => x.t > s.start + 0.05 && x.t < s.end - 0.05 && x.s < 0.3)
      s.motion = inside.length ? round(inside.reduce((n, x) => n + x.s, 0) / inside.length * 10) : 0
      onProgress?.({ stage: `取画面 ${i + 1}/${shots.length}`, percent: 55 + Math.round(((i + 1) / shots.length) * 40) })
    }
    const said = linesByShot(shots, narration.transcript)
    const result = []
    for (const [i, s] of shots.entries()) {
      result.push({ start: s.start, end: s.end, frame: await readFile(s.file), motion: s.motion, line: said[i] })
    }
    onProgress?.({ stage: '完成', percent: 100 })
    return { duration: round(duration), width: video.width, height: video.height, shots: result, ...narration }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

export async function fileSize(path) { return (await stat(path)).size }
