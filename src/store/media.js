import { rememberPicture } from '../studio-delivery.js'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { referenceKey, remakeInputKey, videoAudioSources } from '../remake-data.js'
import { THEMES } from '../publish/themes.js'
import { filmPoster } from '../film-poster.js'
import { isXhsShortLink, xhsNoteId } from '../xhs-links.js'
import { draftSourceLink } from '../source-link.js'
import { BODY_KEYS, FORMS_OF, LOOKS, NEW_WAYS, PICTURE_DEFAULT, WAYS, bodyKey, clampPictures, pictureCount, cleanPlan, editVersionToken, formOfKey, filmOf, jobOf, kindOf, packageKey, platformOfKey, referencePlanError, suggestForm, suggestWay, versionMark } from '../flow.js'
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { MEDIA_ROLES, IMAGE_TYPES, VIDEO_TYPES, sniffMedia, DeskError, need, PLATFORMS, MODES, now, str, list, empty, MAX_VERSIONS, cleanTopic, cleanSample, cleanBody, cleanDirections, editVideoLines, wordCount, blankDraft, upgradeDraft, narrationHistory, sentencesOf, longestShared, kickoffOf } from './core.js'
import { cleanScriptBinding, narrationScript, syncNarration } from '../narration.js'

export const media = {
async recoverFilm(id, { platform, data, mime, source, buildId }) {
    return this.addMedia(id, { role: 'video', platform, data, mime, source, recovered: { buildId, way: 'clone' } })
  },
async addMedia(id, { role, platform, slot = 0, data, mime, source = '', prompt = '', remakeAcceptance, remakePreview, recovered, legacyFilm, autoSpare, reuseSpare }) {
    need(MEDIA_ROLES[role], 'BAD_ROLE', '素材用途只能是封面、图文页、正文配图、分镜画面或成片。')
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data || [])
    const real = sniffMedia(buf)
    need(real && (IMAGE_TYPES[real] || VIDEO_TYPES[real]), 'BAD_MEDIA', '只支持 PNG、JPEG、WebP 图片或 MP4、MOV 视频。')
    const film = role === 'video' || role === 'take'
    need(film ? Boolean(VIDEO_TYPES[real]) : role === 'asset' || role === 'spare' ? true : Boolean(IMAGE_TYPES[real]), 'BAD_MEDIA', film ? '这里需要一个视频文件。' : '这里需要一张图片。')
    need(buf.length <= (VIDEO_TYPES[real] ? 500 : 20) * 1024 * 1024, 'TOO_LARGE', VIDEO_TYPES[real] ? '视频最大 500 MB。' : '图片最大 20 MB。')
    need(!mime || mime === real || !IMAGE_TYPES[mime], 'BAD_MEDIA', '文件内容和类型不一致。')
    const root = await this.root()
    const draft = await this.draft(id)
    const dir = join(root, 'media', draft.id.replace(/[^a-zA-Z0-9-]/g, ''))
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const hash = createHash('sha256').update(buf).digest('hex')
    const file = `${role}-${hash.slice(0, 16)}.${IMAGE_TYPES[real] || VIDEO_TYPES[real]}`
    const path = join(dir, file)
    const existing = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; return null })
    const temp = !existing?.isFile() || existing.size !== buf.length ? join(dir, `.media-${randomUUID()}.tmp`) : null
    const publish = () => temp && rename(temp, path)
    let poster = ''
    const record = () => this.update(async (s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      if (role === 'spare' && autoSpare) {
        const spares = (d.media || []).filter(m => m.role === role && m.platform === platform)
        const existing = reuseSpare && spares.find(m => m.sha256 === hash && m.source === str(source, 120))
        if (existing) { await publish(); return existing }
        const used = new Set(spares.map(m => m.slot))
        slot = Array.from({ length: 41 }, (_, i) => i).find(i => !used.has(i))
        need(slot !== undefined, 'TOO_MANY', '备用素材最多 40 个。先把已有的放进镜头里。')
        await publish()
      }
      if (legacyFilm) {
        const job = jobOf(d, platform), prior = filmOf(d, platform)
        const remake = d.remake?.[platform]
        if (kindOf(d, platform).way !== 'clone' || !job?.production || job.project !== legacyFilm.project || job.at !== legacyFilm.at ||
            remake?.workflow || remake?.production || (prior?.path && !prior.film) ||
            prior?.film !== legacyFilm.previous || prior?.film === legacyFilm.mark) return null
      }
      if (remakePreview) {
        const p=d.remake?.[platform]?.production
        need(role==='video' && p?.stage==='review' && p.requestId===remakePreview.requestId && p.quote?.id===remakePreview.quoteId &&
          p.build?.id===remakePreview.buildId && p.inputKey===remakeInputKey(d,platform),'REMAKE_CHANGED','成片所属的稿件已经变化。')
        const existing=d.media?.find(m=>m.role==='video' && m.platform===platform && m.way==='clone' && m.source===source && m.sha256===hash)
        if (existing) return existing
      }
      if (recovered) {
        need(role === 'video', 'BAD_ROLE', '只能接回成片。')
        const existing = d.media?.find(m => m.role === 'video' && m.platform === platform && m.sha256 === hash)
        const film = d.videos?.[`${platform}:${recovered.way}`]
        if (existing && film?.path === existing.path) return existing
      }
      if (remakeAcceptance) {
        const job = d.remake?.[platform]
        const p = job?.production
        const { requestId, accepted } = remakeAcceptance
        need(role === 'video' && kindOf(d, platform).way === 'clone' && p?.requestId === requestId &&
          p.inputKey === remakeInputKey(d, platform) && ['review', 'accepted'].includes(p.stage) &&
          p.results?.some(r => r.buildId === accepted.buildId && r.output === accepted.output), 'REMAKE_CHANGED', '成片或当前定稿已变化，请重新确认这一版。')
        job.accepted = accepted
        job.changedShot = undefined
        Object.assign(p, { stage: 'accepted', accepted: { buildId: accepted.buildId, output: accepted.output } })
      }
      const item = { id: 'm-' + randomUUID().slice(0, 13), role, platform: PLATFORMS[platform] ? platform : d.platform, slot: Math.max(0, Math.min(40, Number(slot) || 0)),
        file, path, mime: real, bytes: buf.length, sha256: hash, source: str(source, 120), prompt: str(prompt, 400), at: now() }
      // One finished film per way: a remake's film does not replace the talking-head one.
      const way = role === 'video' ? recovered?.way || kindOf(d, item.platform).way : ''
      if (way) item.way = way
      if (recovered) item.recovered = true
      if (['cover', 'page', 'inline', 'asset'].includes(role)) {
        const previous = d.media?.find(m => m.role === role && m.platform === item.platform && m.slot === item.slot)
        if (previous && previous.path !== item.path) rememberPicture(d, previous, item.at)
      }
      d.media = (d.media || []).filter((m) => !(m.role === item.role && m.platform === item.platform && m.slot === item.slot && (m.way || '') === (item.way || '')))
      d.media.push(item)
      if (role === 'cover' && item.platform === d.platform) d.cover = { path: item.path, at: item.at }
      if (role === 'video') { const film = { path: item.path, at: item.at, source: item.source, mediaId: item.id, way, ...(poster ? { poster } : {}), ...(recovered ? { review: true } : {}) }; const key=`${item.platform}:${way}`; const prior=d.videos?.[key]; if (remakePreview || recovered || prior?.version) film.version=(Number(prior?.version) || (prior?.path ? 1 : 0)) + (prior?.path===film.path ? 0 : 1); d.videos = { ...d.videos, [key]: film }; if (item.platform === 'douyin') d.video = film }
      if (legacyFilm) Object.assign(d.videos[`${platform}:${way}`], { film: legacyFilm.mark, review: true })
      d.updatedAt = now()
      return item
    })
    try {
      if (temp) await writeFile(temp, buf, { mode: 0o600, flag: 'wx' })
      if (!(role === 'spare' && autoSpare)) await publish()
      if (role === 'video') poster = await filmPoster(path)
      return await record()
    } finally {
      if (temp) await rm(temp, { force: true })
    }
  },
async removeMedia(id, mediaId) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.media = (d.media || []).filter((m) => m.id !== mediaId)
      return d
    })
  },
async mediaBytes(id, mediaId) {
    const d = await this.draft(id)
    const m = (d.media || []).find((x) => x.id === mediaId)
    need(m, 'NOT_FOUND', '没有这个素材。')
    const root = await this.root()
    need(m.path.startsWith(join(root, 'media') + '/'), 'UNSAFE_PATH', '素材位置不对。')
    return { ...m, data: await readFile(m.path) }
  },
async mediaChunk(id, mediaId, offset = 0, size = 512 * 1024) {
    const d = await this.draft(id)
    const m = (d.media || []).find((x) => x.id === mediaId)
    need(m, 'NOT_FOUND', '没有这个素材。')
    const root = await this.root()
    need(m.path.startsWith(join(root, 'media') + '/'), 'UNSAFE_PATH', '素材位置不对。')
    const { open, stat } = await import('node:fs/promises')
    const info = await stat(m.path)
    need(Number.isSafeInteger(offset) && offset >= 0 && offset <= info.size, 'BAD_OFFSET', '位置不对。')
    const handle = await open(m.path, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(size, info.size - offset))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
      return { data: buffer.subarray(0, bytesRead).toString('base64'), size: info.size, next: offset + bytesRead, mime: m.mime }
    } finally { await handle.close() }
  },
async noteFilm(id, film, platform = 'douyin') {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      const slot = `${platform}:${kindOf(d, platform).way}`
      // 成片刚取回稿子：看一眼才知道要不要用，先标「待你看」。
      const mark = (item) => { if (item) { item.film = str(film, 1200); item.review = true } }
      mark(d.videos?.[slot])
      mark(d.videos?.[platform])
      if (platform === 'douyin') mark(d.video)
      return d
    })
  },
  /** 看过了：把「待你看」摘掉。不然这一条永远挂着，口播也一直开不了。 */
  async filmSeen(id, platform = 'douyin', mediaId) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      if (!d) return mediaId ? { seen: false } : d
      const slot = `${platform}:${kindOf(d, platform).way}`
      if (mediaId) {
        const film = d.videos?.[slot]
        const p = d.remake?.[platform]?.production
        if (slot !== `${platform}:clone` || film?.mediaId !== mediaId || p?.stage !== 'review' || p.inputKey !== remakeInputKey(d, platform)) return { seen: false }
        const result = p.results?.find(item => item.output === 'final.video' && (!p.build?.id || item.buildId === p.build.id) && film.source === `Hypit · ${item.buildId}`)
        if (!result) return { seen: false }
        p.reviewed = { buildId: result.buildId, output: result.output }
      }
      const clear = (item) => { if (item) delete item.review }
      clear(d.videos?.[slot])
      clear(d.videos?.[platform])
      if (platform === 'douyin') clear(d.video)
      return mediaId ? { seen: true } : d
    })
  },
async noteShow(id, part) {
    if (!id || !part) return
    await this.update((s) => { const d = s.drafts.find((x) => x.id === id); if (d) d.show = { part: str(part, 30), at: now() } }).catch(() => {})
  },
async noteVoiceProgress(input = {}) {
    const id = str(input?.draftId, 80)
    if (!id) return { ok: false }
    const state = ['running', 'done', 'failed'].includes(input?.state) ? input.state : 'done'
    try {
      return await this.update((s) => {
        const d = s.drafts.find((x) => x.id === id)
        if (!d) return { ok: false }
        if (input.requestId && input.platform) {
          const tasks = d.voiceProduction ||= {}
          const key = input.platform + ':' + str(input.requestId, 100)
          tasks[key] = { platform: input.platform, state, label: str(input.label, 160), at: now() }
        }
        if (state === 'running') d.voice = { state, platform: str(input?.platform, 20), label: str(input?.label, 40), at: now() }
        else delete d.voice
        return { ok: true, state }
      })
    } catch { return { ok: false } }
  },
async noteCompare(id, platform, compare) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      d.compare = { ...(d.compare || {}), [platform]: compare ? { ...compare, at: now() } : null }
      return d
    })
  },
async noteRemakeAudio(id, platform, role, audio) {
    need(role === 'narration' || role === 'bgm', 'BAD_ROLE', '音频只能是旁白或伴奏。')
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      if (audio?.sourceKey) need(videoAudioSources(d, platform).some(item => item.key === audio.sourceKey),
        'REFERENCE_CHANGED', '音频对应的视频已换，请重新分离。')
      d.remake = { ...(d.remake || {}) }
      const job = d.remake[platform] = { ...(d.remake[platform] || {}) }
      job.audio = { ...(job.audio || {}) }
      const off = role === 'narration' ? 'noNarration' : 'noBgm'
      if (audio?.none) { delete job.audio[role]; job.audio[off] = true }
      else if (audio) {
        const next = { label: str(audio.label, 60), file: str(audio.file, 8000), seconds: Number(audio.seconds) || 0, by: str(audio.by, 20), ...(audio.sourceKey ? { sourceKey: audio.sourceKey } : {}), at: now() }
        // 5a 第 4 项：旁白每一版都留着（新版写回不覆盖旧版），当前的那版是「采用中」。
        // 5b：采用的旁白记下它念的是哪一版台词（内容指纹）；声音工作台给了它读稿时的绑定就用那个，
        // 旧版声音工作台没给，就按采用时的当前台词补记。
        if (role === 'narration') {
          const script = cleanScriptBinding(audio.script) || narrationScript(d, platform)
          if (script) next.script = script
          job.audio.narrations = narrationHistory(job.audio, next)
        }
        job.audio[role] = next; delete job.audio[off]
      }
      else { delete job.audio[role]; delete job.audio[off] }
      if (role === 'narration') syncNarration(d, platform)
      d.updatedAt = now()
      return d
    })
  },
  /** 声音工作台读稿配音前，先问这一篇当前台词的绑定（指纹）好记下来。 */
  async narrationBinding(id, platform) {
    const s = await this.load()
    const d = s.drafts.find((x) => x.id === id)
    need(d, 'NOT_FOUND', '没有这篇稿子。')
    const script = narrationScript(d, platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin')
    return script ? { ...script, draftId: d.id, platform } : null
  },
async setMaking(id, making, { jobId, claim = false } = {}) {
    return this.update((s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      if (claim) need(!d.making || d.making.error || Date.now() - new Date(d.making.at).getTime() > 10 * 60_000,
        'BUSY', '这篇稿子的图还在生成，等这一批完成。')
      else if (jobId && d.making?.jobId !== jobId) return d
      if (jobId && (making || d.making)) {
        const previous = d.making, job = making || previous
        const tasks = d.imageProduction ||= {}
        tasks[jobId] = { platform: job.platform, role: job.role, slots: job.slots, done: making?.done ?? job.total,
          total: job.total, state: !making ? 'done' : making.error ? 'failed' : 'running', error: making?.error || '', at: now() }
      }
      d.making = making ? { ...making, ...(jobId && { jobId }), at: now() } : null
      return d
    })
  },
async picturesFor(id, platform) {
    const s = await this.load()
    const d = s.drafts.find((x) => x.id === id)
    need(d, 'NOT_FOUND', '没有这篇稿子。')
    return pictureCount(d, platform, s.prefs)
  },
async replaceReference(id, platform, write, { selectForm = false, onlyIfMissing = false, expectedVideo } = {}) {
    const root = await this.root()
    await this.draft(id)
    const parent = join(root, 'media', id.replace(/[^a-zA-Z0-9-]/g, ''), `ref-${platform}`)
    await mkdir(parent, { recursive: true, mode: 0o700 })
    const dir = await mkdtemp(join(parent, 'asset-'))
    try {
      const reference = await write(dir)
      return await this.update(async (state) => {
        const draft = state.drafts.find(row => row.id === id)
        need(draft, 'NOT_FOUND', '没有这篇稿子。')
        need(!onlyIfMissing || !Object.values(draft.refs || {}).some(ref => ref?.video || ref?.shots?.length),
          'REFERENCE_EXISTS', '当前稿件已有原素材。')
        need(!expectedVideo || draft.refs?.[platform]?.video === expectedVideo, 'REFERENCE_CHANGED', '参考原片已更换。')
        need(draft.remake?.[platform]?.production?.stage !== 'building', 'BUILD_RUNNING', '正在制作，稍后可换参考原片。')
        const ready = await lstat(dir).catch(() => null)
        need(ready?.isDirectory(), 'REFERENCE_CHANGED', '参考素材已被清理，请重新添加。')
        draft.refs = { ...draft.refs, [platform]: { ...reference, at: now() } }
        if (draft.uploadAsk?.platform === platform) delete draft.uploadAsk
        const form = reference.kind === 'images' ? 'note' : 'video'
        if (selectForm && FORMS_OF[platform]?.includes(form)) {
          draft.kinds[platform] = { ...draft.kinds[platform], form }
          draft.platform = platform
          syncNarration(draft, platform)
        }
        draft.updatedAt = now()
        return draft
      })
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }
  },
async saveReference(id, platform, ref, options) {
    return this.replaceReference(id, platform, async dir => {
      const shots = []
      for (const [i, shot] of (ref.shots || []).slice(0, 40).entries()) {
        const path = join(dir, `${String(i).padStart(2, '0')}.jpg`)
        await writeFile(path, shot.frame, { mode: 0o600 })
        shots.push({ start: Number(shot.start) || 0, end: Number(shot.end) || 0, line: str(shot.line, 400), motion: Number(shot.motion) || 0, path })
      }
      let video
      if (ref.file) {
        const ext = (str(ref.name, 120).match(/\.(mp4|mov|m4v|webm)$/i)?.[0] || '.mp4').toLowerCase()
        video = join(dir, 'source' + ext)
        await copyFile(ref.file, video)
        await chmod(video, 0o600)
      }
      return { name: str(ref.name, 120), duration: Number(ref.duration) || 0, width: ref.width || 0, height: ref.height || 0, ...(video ? { video } : {}),
        ...(ref.sourceUrl ? { sourceUrl: str(ref.sourceUrl, 8000) } : {}),
        narrationStatus: ref.narrationStatus || 'unknown', ...(ref.narrationReason ? { narrationReason: str(ref.narrationReason, 200) } : {}),
        shots, transcript: (ref.transcript || []).slice(0, 400).map((line) => ({ start: Number(line.start) || 0, end: Number(line.end) || 0, text: str(line.text, 300) })) }
    }, options)
  },
async saveReferenceImages(id, platform, { name = '', images = [], sourceUrl = '', attachmentIds } = {}, options) {
    need(images.length, 'EMPTY', '没有收到图片。')
    return this.replaceReference(id, platform, async dir => {
      const shots = []
      for (const [i, input] of images.slice(0, 18).entries()) {
        // Chunked uploads hand over their bounded staging files one at a time.
        const img = typeof input === 'string' ? await readFile(input) : input
        const real = sniffMedia(img)
        need(IMAGE_TYPES[real], 'BAD_MEDIA', `第 ${i + 1} 张不是 PNG、JPEG 或 WebP 图片。`)
        need(img.length <= 20 * 1024 * 1024, 'TOO_LARGE', `第 ${i + 1} 张超过 20 MB。`)
        const path = join(dir, `${String(i).padStart(2, '0')}.${IMAGE_TYPES[real]}`)
        await writeFile(path, img, { mode: 0o600 })
        shots.push({ start: i, end: i + 1, line: '', motion: 0, path, mime: real })
      }
      return { kind: 'images', name: str(name, 120) || `${shots.length} 张原图`, ...(sourceUrl ? { sourceUrl: str(sourceUrl, 8000) } : {}),
        ...(attachmentIds ? { attachmentIds } : {}), duration: 0, width: 0, height: 0, shots, transcript: [] }
    }, options)
  },
  /**
   * 把本机下好的文件登记成这篇的原素材：原片（role=video）或原声（role=audio）。
   *
   * 下载来的东西常常落在临时目录或对话目录里，工作台看不见；写进 `ref-<platform>/`
   * 又会被下次换原素材整个清掉。所以单独放在 `attached/` 下：换原片、重新获取都不动它。
   */
  async attachReference(id, platform, { file = '', role = 'video', name = '', seconds = 0, delivery, signal } = {}) {
    const root = await this.root()
    await this.draft(id)
    const source = str(file, 4000)
    need(isAbsolute(source), 'BAD_PATH', '要一个本机的完整路径。')
    const info = await stat(source).catch(() => null)
    need(info?.isFile(), 'NOT_FOUND', '找不到这个文件，可能已经挪走了。')
    need(info.size <= 800 * 1024 * 1024, 'TOO_LARGE', '文件超过 800 MB，先压一下。')
    const kind = role === 'film' ? 'film' : role === 'audio' ? 'audio' : 'video'
    const ext = (String(name || source).match(/\.([a-z0-9]{2,5})$/i)?.[1] || (kind === 'audio' ? 'mp3' : 'mp4')).toLowerCase()
    const dir = join(root, 'media', id.replace(/[^a-zA-Z0-9-]/g, ''), 'attached')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const target = join(dir, `${kind}-${createHash('sha1').update(`${source}:${info.size}:${info.mtimeMs}`).digest('hex').slice(0, 10)}.${ext}`)
    await copyFile(source, target)
    await chmod(target, 0o600)
    let filmHash = '', filmMime = '', poster = ''
    if (kind === 'film') {
      const hash = createHash('sha256')
      let header = null
      for await (const chunk of createReadStream(target)) {
        if (!header) header = chunk.subarray(0, 12)
        hash.update(chunk)
      }
      filmHash = hash.digest('hex')
      const sniffed = header ? sniffMedia(header) : ''
      filmMime = VIDEO_TYPES[sniffed] ? sniffed : (ext === 'mov' ? 'video/quicktime' : 'video/mp4')
      poster = await filmPoster(target).catch(() => '')
    }
    return this.update((s) => {
      signal?.throwIfAborted()
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      if (delivery) {
        const { sessionId, startedAt } = delivery
        const moved = s.drafts.some(draft => draft.pastSessions?.some(row => row.sessionId === sessionId &&
          row.movedTo && !(Date.parse(row.at) < startedAt)))
        need(!moved && Date.parse(d.createdAt) <= startedAt && d.sessionId === sessionId && d.platform === platform &&
          kindOf(d, platform).form === 'video', 'DELIVERY_CHANGED', '原对话或视频版本已切换，请在原稿确认后再回填。')
      }
      const ref = d.refs?.[platform] || { name: '', duration: 0, width: 0, height: 0, shots: [], transcript: [] }
      if (kind === 'film') {
        // 助手自己剪好的成片：写进 videos 与 media，成片预览、历史条、导出包和素材区都认得。
        if (!delivery && kindOf(d, platform).form !== 'video') {
          d.kinds = { ...(d.kinds || {}), [platform]: { form: 'video', way: 'talk' } }
        }
        const way = kindOf(d, platform).way || 'free'
        const slot = `${platform}:${way}`
        const prev = d.videos?.[slot]
        if (delivery && prev?.path === target) {
          return { ok: true, role: 'film', path: target, draftId: id, platform, version: prev.version }
        }
        const timestamp = now()
        d.media ||= []
        let item = d.media.find(m => m.role === 'video' && m.platform === platform && m.way === way && m.path === target)
        if (!item) {
          item = {
            id: 'm-' + randomUUID().slice(0, 13), role: 'video', platform, way, slot: 0,
            file: basename(target), path: target, mime: filmMime, bytes: info.size, sha256: filmHash,
            source: str(name, 120) || basename(target), prompt: '', at: timestamp,
          }
          d.media.push(item)
        }
        const entry = {
          path: target, way, mediaId: item.id, version: (Number(prev?.version) || 0) + 1,
          duration: Math.max(0, Number(seconds) || 0), at: timestamp, review: true,
          ...(poster ? { poster } : {}),
          ...(str(name, 120) ? { name: str(name, 120) } : {}),
        }
        d.videos = { ...(d.videos || {}), [slot]: entry }
        if (platform === 'douyin') d.video = entry
        d.remake = { ...(d.remake || {}), [platform]: { ...(d.remake?.[platform] || {}), production: { ...(d.remake?.[platform]?.production || {}), stage: 'review', at: timestamp } } }
        d.updatedAt = timestamp
        return { ok: true, role: 'film', path: target, mediaId: item.id, draftId: id, platform, version: entry.version }
      }
      if (kind === 'audio') {
        ref.audio = { path: target, name: str(name, 120) || target.split('/').pop(), seconds: Math.max(0, Number(seconds) || 0), at: now() }
      } else {
        ref.video = target
        ref.name = str(name, 120) || target.split('/').pop()
        if (!Number(ref.duration)) ref.duration = Math.max(0, Number(seconds) || 0)
      }
      ref.attached = { ...(ref.attached || {}), [kind]: { from: source, at: now() } }
      d.refs = { ...d.refs, [platform]: ref }
      d.updatedAt = now()
      return { ok: true, role: kind, path: target, draftId: id, platform }
    })
  },
  async clearReference(id, platform) {
    const root = await this.root()
    return this.update(async (s) => {
      const d = s.drafts.find((x) => x.id === id)
      need(d, 'NOT_FOUND', '没有这篇稿子。')
      need(d.remake?.[platform]?.production?.stage !== 'building', 'BUILD_RUNNING', '正在制作，稍后可换参考原片。')
      await rm(join(root, 'media', d.id.replace(/[^a-zA-Z0-9-]/g, ''), `ref-${platform}`), { recursive: true, force: true })
      if (d.refs) delete d.refs[platform]
      if (d.ideaId && d.platform === platform) d.referenceHandoff = true
      return d
    })
  },
async referenceFrame(id, platform, index) {
    const d = await this.draft(id)
    const shot = d.refs?.[platform]?.shots?.[Number(index)]
    need(shot, 'NOT_FOUND', '没有这一镜。')
    const root = await this.root()
    need(shot.path.startsWith(join(root, 'media') + '/'), 'UNSAFE_PATH', '画面位置不对。')
    return readFile(shot.path)
  }
}
