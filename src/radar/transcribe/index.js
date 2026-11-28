/**
 * 逐字稿：把一条抖音作品的口播变成文字，存成这条样本的正文，拆解时就能读到。
 *
 *   1. 取详情（TikHub 一次，计入研究额度），从 play_addr 拿到视频地址；
 *   2. 用 ffmpeg 只取音轨（16 kHz 单声道），不保存视频；
 *   3. 本机 faster-whisper 识别，音频不离开本机；
 *   4. 逐字稿写回这条样本，availableContent 变成 'transcript'。
 *
 * Every external step reports a plain reason when it cannot run; nothing is
 * retried automatically, and the audio file is deleted afterwards.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RadarError } from '../errors.js'

const fail = (code, message) => new RadarError(code, message)
const HERE = dirname(fileURLToPath(import.meta.url))
const MEDIA_HOSTS = /(^|\.)(douyinvod\.com|douyincdn\.com|bytecdn\.cn|byteimg\.com|zjcdn\.com|amemv\.com|snssdk\.com|douyin\.com|ixigua\.com|bytedance\.com|pstatp\.com|365yg\.com|rednotecdn\.com|xhscdn\.com|xiaohongshu\.com)$/i

/** play_addr (no watermark) from a TikHub Douyin detail payload. */
export function playUrlFrom(payload) {
  const d = payload?.data
  const a = d?.aweme_detail || d?.data?.aweme_detail || (d?.aweme_details || d?.data?.aweme_details || [])[0]
  const list = a?.video?.play_addr?.url_list || a?.video?.play_addr_h264?.url_list || a?.video?.download_addr?.url_list || []
  for (const raw of list) {
    try {
      const u = new URL(String(raw))
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        if (MEDIA_HOSTS.test(u.hostname)) return u.href
      }
    } catch {}
  }
  return ''
}

function which(name, extra = []) {
  const dirs = [...extra, ...String(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
  return (async () => {
    for (const dir of dirs) {
      const file = join(dir, name)
      try { await access(file); return file } catch {}
    }
    return ''
  })()
}

function run(cmd, args, { signal, onLine, timeout = 20 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    let out = '', err = '', buf = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout)
    const stop = () => child.kill('SIGKILL')
    signal?.addEventListener?.('abort', stop, { once: true })
    child.stdout.on('data', (c) => {
      out += c; buf += c
      let at
      while ((at = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, at); buf = buf.slice(at + 1); try { onLine?.(line) } catch {} }
    })
    child.stderr.on('data', (c) => { err = (err + c).slice(-4000) })
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => {
      clearTimeout(timer); signal?.removeEventListener?.('abort', stop)
      if (signal?.aborted) return reject(Object.assign(new Error('已停止。'), { name: 'AbortError' }))
      code === 0 ? resolve(out) : reject(Object.assign(new Error(err.trim().split('\n').at(-1) || `退出码 ${code}`), { code: 'PROCESS_FAILED' }))
    })
  })
}

/** What this machine can do. */
export async function transcribeReady() {
  const ffmpeg = await which('ffmpeg')
  const python = await which('python3')
  if (!ffmpeg) return { ready: false, reason: '本机没有 ffmpeg。用 Homebrew 安装：brew install ffmpeg' }
  if (!python) return { ready: false, reason: '本机没有 python3。' }
  try {
    await run(python, [join(HERE, 'whisper.py'), '--self-test'], { timeout: 120_000 })
  } catch {
    return { ready: false, reason: '本机识别模型没准备好。安装：pip3 install faster-whisper，首次需要下载 small 模型。' }
  }
  return { ready: true, ffmpeg, python }
}

/**
 * Audio of one video → lines of text. `url` must be a Douyin media host.
 * Returns { lines: [{start,end,text}], duration, text }.
 */
export async function transcribeUrl(url, { signal, onProgress, tools } = {}) {
  const env = tools || await transcribeReady()
  if (!env.ready) throw fail('TRANSCRIBE_UNAVAILABLE', env.reason)
  let u
  try { u = new URL(url) } catch { throw fail('NO_VIDEO_URL', '没有拿到这条视频的地址。') }
  if (!MEDIA_HOSTS.test(u.hostname)) throw fail('NO_VIDEO_URL', '视频地址不是抖音或小红书的媒体域名，不会去下载。')
  const dir = await mkdtemp(join(tmpdir(), 'radar-asr-'))
  const audio = join(dir, 'audio.wav')
  try {
    onProgress?.({ stage: '正在取音轨', percent: 5 })
    await run(env.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y',
      '-user_agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      '-headers', `Referer: ${/(rednotecdn|xhscdn|xiaohongshu)\.com$/i.test(u.hostname) ? 'https://www.xiaohongshu.com/' : 'https://www.douyin.com/'}\r\n`,
      '-i', u.href, '-vn', '-ac', '1', '-ar', '16000', '-t', '900', audio], { signal, timeout: 10 * 60_000 })
    onProgress?.({ stage: '正在识别口播', percent: 20 })
    let done = null
    await run(env.python, [join(HERE, 'whisper.py'), audio], {
      signal,
      onLine: (line) => {
        try {
          const m = JSON.parse(line)
          if (m.type === 'progress') onProgress?.({ stage: '正在识别口播', percent: 20 + Math.round(m.percent * 0.78) })
          if (m.type === 'done') done = m
        } catch {}
      },
    })
    if (!done) throw fail('TRANSCRIBE_EMPTY', '识别没有返回结果。')
    const lines = (done.lines || []).filter((l) => typeof l.text === 'string' && l.text.trim()).slice(0, 2000)
    return { lines, duration: done.duration, text: lines.map((l) => l.text).join('\n') }
  } catch (e) {
    if (e?.name === 'AbortError' || e instanceof RadarError) throw e
    throw fail('TRANSCRIBE_FAILED', /403|404|Server returned|Invalid data/i.test(e?.message || '') ? '视频地址已经失效或不允许下载（地址有时效）。可以重新取一次详情再试。' : `逐字稿没有做成：${String(e?.message || '').slice(0, 120)}`)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** "0:12 一句话" lines for the saved body. */
export function transcriptBody(lines) {
  const t = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  return ['【逐字稿 · 本机识别，可能有错字】', ...lines.map((l) => `${t(l.start)} ${l.text}`)].join('\n')
}
