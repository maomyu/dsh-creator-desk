/**
 * Hypit finished films.
 *
 * `hypit build` writes each build to `.hypit/results/<date>/<buildId>/`:
 * `result.json` lists outputs; video outputs are `@hypit/blob` build-files
 * (`files/file-0001.mp4`); `@hypit/temporal TemporalWindow` values give the
 * program's sections (frame spans) and `@hypit/timeline Timeline` the fps.
 * The panel only shows read-only facts from these files.
 */
import { open, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime'])
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg'])
const BUILD_ID = /^bld_[\w-]{6,80}$/u
const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/u
const MAX_BUILDS = 30
const BUILD_CACHE_MAX = 200
const buildCache = new Map()

function cacheBuild(dir, key, value) {
  if (buildCache.has(dir)) buildCache.delete(dir)
  buildCache.set(dir, { key, value })
  while (buildCache.size > BUILD_CACHE_MAX) {
    buildCache.delete(buildCache.keys().next().value)
  }
}

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return null }
}

function inside(child, parent) {
  const rel = path.relative(parent, child)
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** Turn "program.quote" into "quote", "takeaway-frame" into "takeaway". */
function prettyName(name) {
  return String(name).replace(/^program\./u, '').replace(/[-_.]/gu, ' ').trim()
}

/** Summarise one build folder. Returns null when it has no playable video. */
export async function readBuild(dir) {
  const resultFile = path.join(dir, 'result.json')
  const meta = await stat(resultFile).catch(() => null)
  if (!meta?.isFile()) { buildCache.delete(dir); return null }
  const cacheKey = `${meta.mtimeMs}:${meta.size}`
  const hit = buildCache.get(dir)
  if (hit && hit.key === cacheKey) return hit.value
  const result = await readJson(resultFile)
  if (!result || result.format !== 'hypit.build-result@1') { cacheBuild(dir, cacheKey, null); return null }
  const outputs = Object.entries(result.outputs ?? {})
  const videos = []
  const images = []
  let fps = 30
  let frames = 0
  const windows = []
  for (const [name, output] of outputs) {
    const type = output?.type?.name
    const value = output?.value
    if (value?.kind === 'build-file' && typeof value.path === 'string') {
      const file = path.join(dir, value.path)
      if (!inside(file, dir)) continue
      if (VIDEO_TYPES.has(value.mediaType)) {
        const info=await stat(file).catch(()=>null)
        if (info?.isFile() && info.size) videos.push({ name, rel: value.path, bytes: info.size, mediaType: value.mediaType })
      }
      else if (IMAGE_TYPES.has(value.mediaType)) images.push({ name, rel: value.path, mediaType: value.mediaType })
    } else if (value?.kind === 'value' && typeof value.path === 'string' && (type === 'TemporalWindow' || type === 'Timeline')) {
      const file = path.join(dir, value.path)
      if (!inside(file, dir)) continue
      const data = (await readJson(file))?.value
      if (!data) continue
      if (type === 'Timeline') {
        const rate = data.frameRate
        if (rate?.numerator && rate?.denominator) fps = rate.numerator / rate.denominator
        if (Number.isInteger(data.frameCount)) frames = data.frameCount
      } else if (data.span && Number.isInteger(data.span.startFrame)) {
        windows.push({ id: data.id ?? name, start: data.span.startFrame, end: data.span.endFrameExclusive })
      }
    }
  }
  if (!videos.length) { cacheBuild(dir, cacheKey, null); return null }
  windows.sort((a, b) => a.start - b.start)
  const chapters = windows.map((window, index) => ({
    index,
    start: window.start / fps,
    end: window.end / fps,
    title: prettyName(window.id),
    purpose: '',
  }))
  const id = path.basename(dir)
  const summary = {
    id,
    dir,
    source: result.source?.id ?? '',
    run: result.run?.id ?? '',
    targets: result.targets ?? [],
    outcome: result.outcome ?? '',
    finishedAt: Number.isFinite(result.finishedAt) ? new Date(result.finishedAt).toISOString() : null,
    duration: frames ? frames / fps : 0,
    fps,
    video: videos[0],
    videos,
    stills: images,
    chapters,
  }
  cacheBuild(dir, cacheKey, summary)
  return summary
}

/** All builds with a video, newest first. */
export async function listBuilds(projectRoot) {
  const results = path.join(projectRoot, '.hypit', 'results')
  const days = (await readdir(results).catch(() => [])).filter(name => DATE_DIR.test(name)).sort().reverse()
  const builds = []
  for (const day of days) {
    const dayDir = path.join(results, day)
    const ids = (await readdir(dayDir).catch(() => [])).filter(name => BUILD_ID.test(name)).sort().reverse()
    const parsed = await Promise.all(ids.map(id => readBuild(path.join(dayDir, id))))
    for (const build of parsed) {
      if (build) builds.push({ ...build, day })
      if (builds.length >= MAX_BUILDS) return builds
    }
  }
  return builds.sort((a, b) => String(b.finishedAt ?? b.id).localeCompare(String(a.finishedAt ?? a.id)))
}

/** Locate a build's video file, validating the id. */
export async function buildVideoPath(projectRoot, buildId, which = 0) {
  if (!BUILD_ID.test(String(buildId))) throw new Error('无效的构建标识')
  const builds = await listBuilds(projectRoot)
  const build = builds.find(item => item.id === buildId)
  if (!build) throw new Error('这个构建不存在或没有视频')
  const video = build.videos[Number(which) || 0] ?? build.video
  const file = path.join(build.dir, video.rel)
  if (!inside(file, path.join(projectRoot, '.hypit', 'results'))) throw new Error('无效的构建文件')
  return { file, mediaType: video.mediaType }
}

/** Read one chunk of a file as base64 (same protocol as footage clip media). */
export async function readChunk(file, offset = 0, mime = 'video/mp4', size = 256 * 1024) {
  const info = await stat(file)
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > info.size) throw new Error('无效媒体位置')
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(size, info.size - offset))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
    return { data: buffer.subarray(0, bytesRead).toString('base64'), size: info.size, next: offset + bytesRead, mime }
  } finally {
    await handle.close()
  }
}

const LOCAL_VIDEO_EXT = /\.(?:mp4|m4v|mov)$/iu
const LOCAL_MATERIAL_RE = /(?:^|[\s_.｜|-])(?:ref(?:erence)?|source|shot|scene|sample|preview|take|tmp|temp|raw)(?:[\s_.-]|\d|$)|参考(?:视频|原片|素材)|分镜|素材片段|样片|测试片|预览片|^原片(?:[.：:｜]|$)|镜头\s*\d/iu
export const LOCAL_VIDEO_PREFIX = 'local:'

/**
 * Scan project-local finished video outputs (e.g. explainer animation MP4s in
 * `<project>/动画/动画.mp4`, `<project>/成片.mp4`, `<project>/outputs/*.mp4`).
 */
export async function projectLocalVideos(projectDir) {
  if (!projectDir || typeof projectDir !== 'string') return []
  const rootReal = await realpath(projectDir).catch(() => '')
  if (!rootReal) return []
  const subdirs = ['动画', '', 'outputs']
  const found = []
  const seen = new Set()
  for (const sub of subdirs) {
    const dir = sub ? path.join(rootReal, sub) : rootReal
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith('.') || !LOCAL_VIDEO_EXT.test(entry.name)) continue
      if (LOCAL_MATERIAL_RE.test(entry.name)) continue
      const full = path.join(dir, entry.name)
      const fileReal = await realpath(full).catch(() => '')
      if (!fileReal || !fileReal.startsWith(rootReal + path.sep) || seen.has(fileReal)) continue
      const info = await stat(fileReal).catch(() => null)
      if (!info?.isFile() || !info.size) continue
      seen.add(fileReal)
      const rel = path.relative(rootReal, fileReal).split(path.sep).join('/')
      const base = path.basename(entry.name, path.extname(entry.name))
      const label = sub === '动画'
        ? (base === '动画' ? '讲解动画' : `讲解动画 · ${base}`)
        : (base || '本地成片')
      found.push({
        id: LOCAL_VIDEO_PREFIX + rel,
        label,
        full: true,
        localAnimation: sub === '动画',
        file: fileReal,
        bytes: info.size,
        mime: path.extname(fileReal).toLowerCase() === '.mov' ? 'video/quicktime' : 'video/mp4',
        createdAt: Math.round(info.mtimeMs),
      })
    }
  }
  return found.sort((a, b) => a.createdAt - b.createdAt)
}

export async function resolveLocalVideo(projectDir, versionId) {
  if (!projectDir || typeof versionId !== 'string' || !versionId.startsWith(LOCAL_VIDEO_PREFIX)) return null
  const rel = versionId.slice(LOCAL_VIDEO_PREFIX.length)
  if (!rel || rel.includes('\0') || rel.startsWith('/') || rel.includes('..') || !LOCAL_VIDEO_EXT.test(rel)) return null
  const rootReal = await realpath(projectDir).catch(() => '')
  if (!rootReal) return null
  const full = path.join(rootReal, rel)
  const fileReal = await realpath(full).catch(() => '')
  if (!fileReal || !fileReal.startsWith(rootReal + path.sep)) return null
  const info = await stat(fileReal).catch(() => null)
  if (!info?.isFile() || !info.size) return null
  return { file: fileReal, mediaType: path.extname(fileReal).toLowerCase() === '.mov' ? 'video/quicktime' : 'video/mp4' }
}
