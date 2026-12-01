import { execFile } from 'node:child_process'
import { access, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'

let ffmpegCache = null

/** First ffmpeg found on PATH or in the usual Homebrew / system places. */
export async function findFfmpeg() {
  const pathKey = String(process.env.PATH || '')
  const now = Date.now()
  if (ffmpegCache && ffmpegCache.pathKey === pathKey && now < ffmpegCache.until) return ffmpegCache.value
  const dirs = new Set([...pathKey.split(':').filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'])
  let found = ''
  for (const dir of dirs) {
    const file = join(dir, 'ffmpeg')
    try { await access(file); found = file; break } catch { /* next */ }
  }
  ffmpegCache = { pathKey, until: now + (found ? 300_000 : 15_000), value: found }
  return found
}

/** <dir>/<name>.poster.jpg next to the film. */
export function posterPath(film) {
  return join(dirname(film), basename(film, extname(film)) + '.poster.jpg')
}

/**
 * One frame at 0.5 s, 360 px wide, saved next to the film. Returns the poster path, or '' when
 * ffmpeg is missing or fails: a film without a poster is still a film.
 */
export async function filmPoster(film, { ffmpeg } = {}) {
  if (typeof film !== 'string' || !film) return ''
  const bin = ffmpeg ?? await findFfmpeg()
  if (!bin) return ''
  const out = posterPath(film)
  const ok = await new Promise(resolve => {
    execFile(bin, ['-y', '-ss', '0.5', '-i', film, '-frames:v', '1', '-vf', 'scale=360:-2', out], { timeout: 30_000 }, error => resolve(!error))
  })
  if (!ok) return ''
  const info = await stat(out).catch(() => null)
  return info?.isFile() && info.size > 0 ? out : ''
}
