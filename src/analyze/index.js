/**
 * 逐帧看一条用户自己上传的参考视频（插件规划/39b · 复刻原片）。
 *
 * 参考视频由用户上传，分析在本机进行。
 * 在本机准备，交给对话模型看：
 *   1. 若原片同目录已有有效逐字稿（.srt / transcript.json）直接复用；否则 ffmpeg 提取音轨，
 *      优先用本机 Metal/GPU 加速的 whisper.cpp（whisper-cli），不可用再回退 faster-whisper；
 *   2. ffmpeg 找出切镜，每镜取中间一帧，将逐字稿按时间分到每一镜；
 *   3. 每镜的小图和口播一起发给工作台的对话模型，由它看画面、判断每一镜的画面怎么来。
 * 音频中间文件分析完即删，取证材料不进发布包。
 */
import { spawn } from 'node:child_process'
import { access, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const fail = (code, message) => Object.assign(new Error(message), { code })
const NON_SPEECH_MARKERS = ['字幕', '订阅', '点赞', '打赏', '明镜', '栏目', '感谢观看', '欢迎收看']

async function executables(name) {
  const found = []
  const seen = new Set()
  const dirs = new Set([...String(process.env.PATH || '').split(':').filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'])
  for (const dir of dirs) {
    const file = join(dir, name)
    try {
      await access(file)
      const resolved = await realpath(file).catch(() => file)
      if (seen.has(resolved)) continue
      seen.add(resolved)
      found.push(file)
    } catch {}
  }
  return found
}

async function findWhisperCppModel() {
  const explicit = String(process.env.WHISPER_CPP_MODEL || '').trim()
  if (explicit) {
    try {
      const info = await stat(explicit)
      if (info.isFile()) return explicit
    } catch {}
  }
  const home = homedir()
  const names = [...new Set([String(process.env.RADAR_ASR_MODEL || 'small').trim(), 'base'])]
    .filter((name) => /^[a-z0-9.-]+$/i.test(name) && name !== '.' && name !== '..' && !name.includes('.en'))
  const roots = [
    join(home, '.cache', 'company-video-studio', 'whisper.cpp'),
    join(home, '.cache', 'whisper.cpp'),
  ]
  for (const name of names) {
    for (const root of roots) {
      const candidate = join(root, `ggml-${name}.bin`)
      try {
        const info = await stat(candidate)
        if (info.isFile()) return candidate
      } catch {}
    }
  }
  return ''
}

function run(cmd, args, { signal, timeout = 10 * 60_000, onLine, onStderrLine } = {}) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = '', buf = '', errBuf = '', timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeout)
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
    child.on('error', (e) => { clearTimeout(timer); signal?.removeEventListener?.('abort', stop); reject(e) })
    child.on('close', (code) => {
      if (onStderrLine && errBuf) onStderrLine(errBuf)
      clearTimeout(timer); signal?.removeEventListener?.('abort', stop)
      if (signal?.aborted) return reject(Object.assign(new Error('已停止。'), { name: 'AbortError' }))
      if (timedOut) return reject(Object.assign(new Error('处理超时。'), { code: 'TIMEOUT', timedOut: true }))
      code === 0 ? resolve({ out, err }) : reject(Object.assign(new Error(err.trim().split('\n').at(-1) || `退出码 ${code}`), { code: 'PROCESS_FAILED' }))
    })
  })
}

const READY_TTL_OK = 300_000
const READY_TTL_MISS = 15_000
let readyCache = null

/** What this machine can do. Recognition is optional: without it the shots still come out, without lines. */
export async function analyzeReady() {
  const pathKey = `${String(process.env.PATH || '')}\0${String(process.env.WHISPER_CPP_MODEL || '')}\0${String(process.env.RADAR_ASR_MODEL || '')}`
  const now = Date.now()
  if (readyCache && readyCache.pathKey === pathKey && now < readyCache.until) return readyCache.value
  const [[ffmpeg], [ffprobe], pythons, [whisperCli]] = await Promise.all(['ffmpeg', 'ffprobe', 'python3', 'whisper-cli'].map(executables))
  const whisperCppModel = whisperCli ? await findWhisperCppModel() : ''
  const value = !ffmpeg || !ffprobe
    ? { ready: false, reason: '本机没有 ffmpeg。用 Homebrew 安装：brew install ffmpeg' }
    : { ready: true, ffmpeg, ffprobe, python: pythons[0], pythons, whisperCli: whisperCli || '', whisperCppModel }
  readyCache = { pathKey, until: now + (value.ready ? READY_TTL_OK : READY_TTL_MISS), value }
  return value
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

function cleanLineText(text) {
  return String(text || '')
    .trim()
    .replaceAll('﹐', '，')
    .replace(/(.{4,30}?[，。！？])(?:\1){2,}/g, '$1')
}

function normalizeTranscriptLines(items, duration = 0) {
  const lines = []
  for (const item of items || []) {
    const start = Number(item?.start)
    const rawEnd = Number(item?.end)
    if (!Number.isFinite(start) || !Number.isFinite(rawEnd) || start < 0 || rawEnd < start) continue
    const end = duration > 0 ? Math.min(rawEnd, duration) : rawEnd
    const text = cleanLineText(item?.text)
    if (!text) continue
    if (lines.length && lines.at(-1).text === text) continue
    lines.push({ start: round(start), end: round(end), text })
  }
  return lines
}

function suspectNoSpeech(lines, duration = 0) {
  if (lines.length !== 1 || duration < 3) return false
  const text = String(lines[0]?.text || '').trim()
  if (/^[（(]?\s*字幕/.test(text)) return true
  const compact = text.replace(/[\s\p{P}\p{S}]+/gu, '')
  return compact.length <= 14 && NON_SPEECH_MARKERS.some((marker) => text.includes(marker))
}

function parseSrtTime(token) {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(String(token || '').trim())
  if (!m) return NaN
  const ms = m[4].padEnd(3, '0')
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(ms) / 1000
}

export function parseSrt(raw, duration = 0) {
  const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const blocks = text.split(/\n{2,}/)
  const items = []
  for (const block of blocks) {
    const rows = block.split('\n').map((l) => l.trim()).filter(Boolean)
    const timeIdx = rows.findIndex((l) => l.includes('-->'))
    if (timeIdx < 0) continue
    const [fromRaw, toRaw] = rows[timeIdx].split('-->')
    const start = parseSrtTime(fromRaw)
    const end = parseSrtTime(String(toRaw || '').trim().split(/\s+/)[0])
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue
    if (duration > 0 && start > duration + 5) return null
    const cueText = rows.slice(timeIdx + 1).join(' ').trim()
    if (cueText) items.push({ start, end, text: cueText })
  }
  return normalizeTranscriptLines(items, duration)
}

export async function readSidecarTranscript(file, duration = 0) {
  const dir = dirname(file)
  const base = basename(file)
  const stem = base.replace(/\.[^.]+$/, '')
  const fileStat = await stat(file).catch(() => null)
  const candidates = [{ path: join(dir, `${stem}.srt`), kind: 'srt' }]
  if (base === 'source.mp4') {
    candidates.push({ path: join(dir, 'transcript.json'), kind: 'json' })
    candidates.push({ path: join(dir, 'transcript.srt'), kind: 'srt' })
  }
  for (const candidate of candidates) {
    const sideStat = await stat(candidate.path).catch(() => null)
    if (!sideStat?.isFile() || sideStat.size === 0) continue
    if (fileStat && sideStat.mtimeMs + 2000 < fileStat.mtimeMs) continue
    try {
      const content = await readFile(candidate.path, 'utf8')
      if (candidate.kind === 'json') {
        const raw = JSON.parse(content)
        if (raw?.preview_seconds != null) continue
        if (typeof raw?.duration === 'number' && duration > 0 && Math.abs(raw.duration - duration) > 3) continue
        if (raw?.review_status === 'suspect_no_speech') return { transcript: [], narrationStatus: 'no-speech' }
        const items = Array.isArray(raw?.segments)
          ? raw.segments
          : Array.isArray(raw?.transcription)
            ? raw.transcription.map((x) => ({
                start: Number(x?.offsets?.from) / 1000,
                end: Number(x?.offsets?.to) / 1000,
                text: x?.text,
              }))
            : null
        if (!items) continue
        const transcript = normalizeTranscriptLines(items, duration)
        if (suspectNoSpeech(transcript, duration)) return { transcript: [], narrationStatus: 'no-speech' }
        if (transcript.length) return { transcript, narrationStatus: 'ready' }
      } else {
        const transcript = parseSrt(content, duration)
        if (!transcript) continue
        if (suspectNoSpeech(transcript, duration)) return { transcript: [], narrationStatus: 'no-speech' }
        if (transcript.length) return { transcript, narrationStatus: 'ready' }
      }
    } catch {}
  }
  return null
}

async function readWithWhisperCpp(audio, env, signal, onProgress, duration, asrTimeout) {
  const prefix = join(dirname(audio), 'whisper-cpp')
  await run(env.whisperCli, ['-m', env.whisperCppModel, '-f', audio, '-l', 'zh', '-bs', '3', '-bo', '3', '-oj', '-of', prefix, '-pp'], {
    signal,
    timeout: asrTimeout,
    onStderrLine: (line) => {
      const m = /progress\s*=\s*(\d+)%/.exec(line)
      if (m) onProgress?.({ stage: '识别原片旁白', percent: 12 + Math.round(Math.min(99, Number(m[1])) * 0.32) })
    },
  })
  const raw = JSON.parse(await readFile(`${prefix}.json`, 'utf8'))
  const items = Array.isArray(raw?.transcription)
    ? raw.transcription.map((x) => ({
        start: Number(x?.offsets?.from) / 1000,
        end: Number(x?.offsets?.to) / 1000,
        text: x?.text,
      }))
    : []
  const transcript = normalizeTranscriptLines(items, duration)
  if (suspectNoSpeech(transcript, duration)) return { transcript: [], narrationStatus: 'no-speech' }
  return { transcript, narrationStatus: transcript.length ? 'ready' : 'no-speech' }
}

async function readNarration(file, audio, env, signal, onProgress, duration = 0, { asrTimeoutMs } = {}) {
  const reused = await readSidecarTranscript(file, duration)
  if (reused) {
    onProgress?.({ stage: '复用已有旁白', percent: 44 })
    return reused
  }
  onProgress?.({ stage: '提取原片音频', percent: 5 })
  try {
    await run(env.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-t', '900', audio], { signal })
  } catch (e) {
    if (signal?.aborted) throw e
    return { transcript: [], narrationStatus: 'failed', narrationReason: '原片有音轨，但提取音频失败。' }
  }
  onProgress?.({ stage: '识别原片旁白', percent: 12 })
  const asrTimeout = Number.isFinite(asrTimeoutMs) && asrTimeoutMs > 0
    ? asrTimeoutMs
    : Math.max(3 * 60_000, Math.min(10 * 60_000, Math.round((duration || 60) * 5_000)))
  if (env.whisperCli && env.whisperCppModel) {
    try {
      return await readWithWhisperCpp(audio, env, signal, onProgress, duration, asrTimeout)
    } catch (e) {
      if (signal?.aborted) throw e
      if (e?.timedOut || e?.code === 'TIMEOUT') {
        return { transcript: [], narrationStatus: 'failed', narrationReason: '音频已提取，本机识别超时。可重试或提供原旁白文字。' }
      }
    }
  }
  const pythons = env.pythons || (env.python ? [env.python] : [])
  for (const python of pythons) {
    let done
    let sawProgress = false
    try {
      await run(python, [join(HERE, 'whisper.py'), audio], { signal, timeout: asrTimeout, onLine: (line) => {
        try {
          const m = JSON.parse(line)
          if (m.type === 'progress') {
            sawProgress = true
            onProgress?.({ stage: '识别原片旁白', percent: 12 + Math.round(m.percent * 0.32) })
          }
          if (m.type === 'done') done = m
        } catch {}
      } })
      if (!Array.isArray(done?.lines)) continue
      const transcript = normalizeTranscriptLines(done.lines, duration)
      if (suspectNoSpeech(transcript, duration)) return { transcript: [], narrationStatus: 'no-speech' }
      return { transcript, narrationStatus: transcript.length ? 'ready' : 'no-speech' }
    } catch (e) {
      if (signal?.aborted) throw e
      if (e?.timedOut || e?.code === 'TIMEOUT') {
        return { transcript: [], narrationStatus: 'failed', narrationReason: '音频已提取，本机识别超时。可重试或提供原旁白文字。' }
      }
      if (sawProgress) break
    }
  }
  return { transcript: [], narrationStatus: 'failed', narrationReason: '音频已提取，本机未能完成逐字稿识别。可重试或提供原旁白文字。' }
}

/**
 * Analyse one video file. Returns { duration, width, height, shots: [{ start, end, frame (jpeg Buffer),
 * motion, line }], transcript: [{ start, end, text }] }. What is in each frame is for the model to see.
 */
export async function analyzeVideo(file, { signal, onProgress, tools, transcribe = true, asrTimeoutMs } = {}) {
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
      : transcribe ? await readNarration(file, join(dir, 'audio.wav'), env, signal, onProgress, duration, { asrTimeoutMs })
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
