import { createHash, randomUUID } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { kindOf, pictureCount } from './flow.js'
import { cleanScriptBinding, deliveryNarrationScript, syncNarration } from './narration.js'
import { IMAGE_TYPES, sniffMedia } from './store/core.js'
import { audioSeconds } from './studios/voice/src/media.js'

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function format(header, voice) {
  if (!voice) {
    const mime = sniffMedia(header)
    return IMAGE_TYPES[mime] && { ext: IMAGE_TYPES[mime], mime }
  }
  const tag = header.toString('latin1')
  if (tag.startsWith('RIFF') && tag.slice(8, 12) === 'WAVE') return { ext: 'wav', mime: 'audio/wav' }
  if (tag.startsWith('ID3') || header[0] === 255 && (header[1] & 0xe0) === 0xe0) return { ext: 'mp3', mime: 'audio/mpeg' }
  if (tag.startsWith('fLaC')) return { ext: 'flac', mime: 'audio/flac' }
  if (tag.startsWith('OggS')) return { ext: 'ogg', mime: 'audio/ogg' }
  if (tag.slice(4, 8) === 'ftyp' && ['M4A ', 'M4B '].includes(tag.slice(8, 12))) return { ext: 'm4a', mime: 'audio/mp4' }
}

// Hash the same opened file that is copied; published files are immutable and draft-owned.
async function inspect(path, voice, destination, expectedBytes) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  const max = (voice ? 200 : 20) * 1024 * 1024
  try {
    const info = await file.stat(), header = Buffer.alloc(12)
    if (expectedBytes !== undefined && (!info.isFile() || info.size !== expectedBytes)) return null
    const valid = info.isFile() && info.size <= max && (await file.read(header, 0, 12, 0)).bytesRead === 12 && format(header, voice)
    if (!valid && expectedBytes !== undefined) return null
    if (!valid) throw new Error(voice ? '请选择已有的旁白音频（WAV、MP3、M4A、FLAC 或 Ogg，最大 200 MB）。' : '请选择已有的 PNG、JPEG 或 WebP 配图，最大 20 MB。')
    let bytes = 0
    const sha = createHash('sha256')
    const contents = file.createReadStream({ start: 0, autoClose: false })
    const meter = new Transform({ transform(chunk, _, done) {
      bytes += chunk.length
      if (bytes > max) return done(new Error('交付文件已超过大小限制。'))
      sha.update(chunk)
      done(null, chunk)
    } })
    if (destination) await pipeline(contents, meter, createWriteStream(destination, { flags: 'wx', mode: 0o600 }))
    else { meter.resume(); await pipeline(contents, meter) }
    return { ...valid, bytes, sha256: sha.digest('hex') }
  } finally { await file.close() }
}

const voice = { key: 'voice', label: '声音', output: '旁白', field: 'voiceDelegations' }
const image = { key: 'image', label: '生图', output: '配图', field: 'imageDelegations' }
export const studios = { voice, image }

export function targetFor(d, platform, studio, args, prefs) {
  const kind = kindOf(d, platform)
  if (studio === voice) {
    if (kind.form !== 'video') throw new Error('旁白需要绑定到视频稿。')
    return { role: 'narration', slot: 0, script: deliveryNarrationScript(d, platform) }
  }
  const role = args.role || (kind.form === 'note' ? 'page' : 'cover'), slot = args.slot ?? 0
  const pages = d.versions?.[kind.key]?.[d.current?.[kind.key]]?.body?.pages
  const limits = { cover: 1 }
  if (kind.form === 'note') limits.page = Math.min(pages?.length || Infinity, pictureCount(d, platform, prefs))
  if (kind.form === 'article') limits.inline = 40
  if (kind.form === 'video') limits.asset = d.plans?.[platform]?.shots?.length || 0
  if (!Object.hasOwn(limits, role) || !Number.isInteger(slot) || slot < 0 || slot >= limits[role]) throw new Error('图片位置与当前稿件不符，请指定已有的页、封面、正文配图或分镜位置。')
  if (kind.form === 'note') {
    const coverSlot = Math.max(0, pages?.findIndex(page => page.cover) ?? 0)
    if (role === 'cover' || role === 'page' && slot === coverSlot) return { role: 'page', slot: coverSlot, pageCover: true }
  }
  return { role, slot }
}

function current(d, { platform, role, slot, pageCover }) {
  if (role === 'narration') return d.remake?.[platform]?.audio?.narration
  return d.media?.find(m => m.role === role && m.platform === platform && m.slot === slot) ||
    (pageCover ? d.media?.find(m => m.platform === platform && m.role === 'cover') : null) ||
    ((pageCover || role === 'cover') && platform === d.platform && d.cover?.path ? d.cover : null)
}

export function studioInput(d, platform, target, prefs) {
  const k = kindOf(d, platform), v = d.versions?.[k.key]?.[d.current?.[k.key]], old = current(d, { ...target, platform })
  const context = target.role === 'narration' ? [deliveryNarrationScript(d, platform)?.fingerprint, d.remake?.[platform]?.audio?.noNarration] :
    [v?.body, target.role === 'asset' && d.plans?.[platform]?.shots?.[target.slot], target.role === 'page' && pictureCount(d, platform, prefs), d.looks?.[platform]]
  return hash([platform, k.form, k.way, target.role, target.slot, context, old?.path || old?.file, old?.at])
}

export const studioDigest = async (path, studio) => (await inspect(path, studio === voice)).sha256

export function rememberPicture(d, previous, at) {
  if (!previous?.path) return
  const key = [previous.platform, previous.role, previous.slot].join(':')
  const versions = (d.pictureHistory ||= {})[key] ||= []
  if (!versions.some(v => v.path === previous.path)) versions.push({ ...previous, at: previous.at || at })
}

// Older Voice Workbench recordings may also be delivered as a differently named chat attachment.
// Compare legacy files outside the store lock and only stream candidates of the exact same size.
async function matchingRecordings(desk, job, managedPath, info) {
  const audio = (await desk.draft(job.draftId)).remake?.[job.platform]?.audio
  const matches = new Set([job.path, managedPath])
  const candidates = new Set([audio?.narration, ...(audio?.narrations || [])]
    .filter(row => row?.file && !row.deskFile && cleanScriptBinding(row.script)).map(row => row.file))
  for (const path of candidates) {
    if (matches.has(path)) continue
    try {
      if ((await inspect(path, true, undefined, info.bytes))?.sha256 === info.sha256) matches.add(path)
    } catch (error) {
      // Deleted old media and symbolic links cannot establish the identity of this recording.
      if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw error
    }
  }
  return matches
}

export async function receiveStudio(desk, job, studio) {
  const { draftId, platform, role, slot, childId } = job
  const dir = join(await desk.root(), 'media', draftId.replace(/[^a-zA-Z0-9-]/g, ''))
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const tmp = join(dir, '.delivery-' + randomUUID())
  try {
    const info = await inspect(job.path, studio === voice, tmp)
    if (job.sha256 !== info.sha256) return false
    const seconds = studio === voice ? await audioSeconds(tmp) : 0
    if (studio === voice && seconds <= 0) throw new Error('旁白没有可播放的音轨。')
    const file = role + '-' + info.sha256 + '.' + info.ext, path = join(dir, file)
    const matches = studio === voice && await matchingRecordings(desk, job, path, info)
    return await desk.update(async state => {
      const d = state.drafts.find(d => d.id === draftId), jobs = d?.[studio.field]
      const task = jobs?.find(j => j.childId === childId)
      if (task?.status !== 'pending' || d.sessionId !== job.sessionId || state.drafts.some(other => other.pastSessions?.some(row =>
        row.sessionId === job.sessionId && row.movedTo && Date.parse(row.at) >= job.startedAt))) return false
      const latest = jobs.findLast(j => j.platform === platform && j.role === role && j.slot === slot)
      let history = latest.childId !== childId || d.platform !== platform || studioInput(d, platform, job, state.prefs) !== job.base
      const at = new Date().toISOString(), old = current(d, job)
      await rename(tmp, path)
      if (studio === voice) {
        const audio = ((d.remake ||= {})[platform] ||= {}).audio ||= {}
        const versions = audio.narrations ||= []
        const known = [old, ...versions].find(row => matches.has(row?.file) && cleanScriptBinding(row.script))
        const script = known?.script || job.script
        if (known && script.fingerprint !== job.script?.fingerprint) history = true
        const entry = { file: path, label: job.name, seconds, at, by: '声音工作台', deskFile: true, ...(script && { script }) }
        for (const version of [old, entry]) if (version?.file && !versions.some(v => v.file === version.file)) versions.push(version)
        if (!history) { audio.narration = entry; delete audio.noNarration }
        syncNarration(d, platform)
      } else {
        const item = { id: (!history && old?.id) || 'm-' + randomUUID(), platform, role, slot, path, file, bytes: info.bytes,
          mime: info.mime, sha256: info.sha256, source: job.name, at, prompt: '' }
        if (history) rememberPicture(d, item, at)
        else {
          if (old?.path && old.path !== path) rememberPicture(d, { ...old, platform, role, slot }, at)
          d.media = (d.media || []).filter(m => !(m.role === role && m.platform === platform && m.slot === slot))
          d.media.push(item)
          if (role === 'cover') d.cover = { path, at }
        }
      }
      Object.assign(task, { status: history ? 'history' : 'delivered', completedAt: at })
      d.updatedAt = at
      return true
    })
  } finally { await rm(tmp, { force: true }) }
}
