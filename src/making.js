/**
 * 成稿流程里要别的插件帮忙的部分（插件规划/39b）：风格库、母画风库、上传录好的视频、
 * 交给视频工作台、看进度、对稿。
 *
 * The desk decides; the image workbench draws and the video workbench cuts and
 * builds. Everything here talks to those two through the interfaces they expose
 * to other plugins, passed in so the same code runs under test and in the
 * live preview with stand-ins.
 */
import { createHash, randomUUID as uuid } from 'node:crypto'
import { chmod, copyFile, mkdir as mkdirp, open as openFile, readFile as readBytes, realpath, rename, rm as remove, stat, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { PLATFORMS, need } from './desk.js'
import { peerCheck, peerProblem, requirePeer } from './peers.js'
import { hostApi, optionalHost } from './hosts.js'
import { PACKS, SHOT_SOURCES, bodyKey, cleanPlan, compareTalk, hypitBrief, isVersionFinal, jobOf, kindOf, originOf, planNeeds, referenceNarration, referencePlanError, referenceTime, stepsOf, talkSeconds, videoMonitorItems } from './flow.js'
import { collectFilm, defaultFilmPlatform } from './produce.js'
import { materialKeys, readProjectText, remakeAssets, remakeInputKey, parseRemakeEvidence, readProjectJson, referenceKey, remakeAudio, remakeReview, videoAudioSources } from './remake-data.js'
import { Thumbs } from './thumbs.js'
import { draftSourceLink, hasOriginal, referenceUrl } from './source-link.js'
import { recordOrigin } from './work-identity.js'
import { syncNarration } from './narration.js'
import { activityText, collaboration } from './workbench-activity.js'
import { homedir } from 'node:os'

/**
 * The cover file of one 生图工作台 style, from its SKILL.md (the cover, else the first reference
 * image), kept inside the style's own folder. '' when it cannot be found.
 */
async function coverFile(name) {
  if (!/^style-[a-z0-9-]{1,80}$/.test(String(name || ''))) return ''
  const home = String(process.env.DSH_AGENTS_HOME || '').trim().replace(/^~(?=$|[\\/])/, homedir()) || join(homedir(), '.agents')
  const dir = join(home, 'skills', name)
  const md = await readBytes(join(dir, 'SKILL.md'), 'utf8').catch(() => '')
  const cover = md.match(/^\s*cover:\s*["']?([^"'\n]+?)["']?\s*$/m)?.[1] || md.match(/^\s*refs:\s*\n\s*-\s*["']?([^"'\n]+?)["']?\s*$/m)?.[1] || ''
  if (!cover || cover.startsWith('/') || cover.split(/[\\/]/).includes('..')) return ''
  const file = join(dir, cover)
  const { stat } = await import('node:fs/promises')
  return (await stat(file).then((x) => x.isFile() && x.size > 0).catch(() => false)) ? file : ''
}
import { analyzeReady, analyzeVideo, encodeVideoPreview, extractReferenceAudio } from './analyze/index.js'

/** What the talking-head assistant is asked to do once the recording is in, by the dressing the user chose. */
function talkTask(pack, origin) {
  const kind = pack?.kind || 'plain'
  const base = '这条口播来自自媒体工作台，定稿的口播稿已经附在这条口播上。先对照口播稿，把口误、重复和多说的句子标出来，问我删不删；'
  if (kind === 'captions') return base + '然后出一个剪辑版本，加逐句字幕，重点词做花字。'
  if (kind === 'full') return base + `然后按已选的母画风「${pack.styleName || ''}」做整片包装。会花钱的生成先报范围和花费，等我确认。`
  if (kind === 'source') return base + `然后参考对标视频${origin?.title ? `「${origin.title}」` : ''}${origin?.url ? `（原链接：${origin.url}）` : ''}的字幕样式、节奏和转场来包装，只学形式，不使用它的画面和声音。会花钱的生成先报范围和花费，等我确认。`
  return base + '然后只出一个干净的剪辑版本，不加包装。'
}

export const videoDeskFacade = (desk) => ({ draft: (id) => desk.draft(id), remake: desk.remake })

export class Making {
  constructor({ desk, directory, video = () => hostApi('video'), image = () => hostApi('image'), radar = () => hostApi('radar') }) {
    this.desk = desk
    this.directory = directory
    // The video workbench caches RemakeProduction per object identity (WeakMap): build the facade
    // once per Making and keep handing it the same object, or every call would leak a cache entry.
    this.videoDeskFacade = videoDeskFacade(desk)
    this.video = video
    this.image = image
    this.radar = radar
    this.analysing = new Map()
    this.referenceAudioJobs = new Map()
    this.previewJobs = new Map()
    this.analysisLocks = new Set()
  }

  get remakeProduction() {
    const host = this.video()
    const problem = peerProblem('video', host)
    if (!problem && host?.productionFor) return host.productionFor(this.videoDeskFacade, {
      PLATFORMS, cleanPlan, hypitBrief, kindOf, originOf, materialKeys, readProjectJson, readProjectText,
      referenceKey, remakeAssets, remakeAudio, remakeInputKey,
    })
    const unavailable = () => need(false,'NO_VIDEO_WORKBENCH', problem || '内置视频制作服务暂不可用。请重新启用或更新「自媒体工作台」。')
    return { supported:false, pending:this.analysisLocks, prepare:unavailable, action:unavailable, start:unavailable,
      exclusive:async (id,platform,work) => {
        const key=id+':'+platform
        need(!this.analysisLocks.has(key),'BUSY','原片正在分析。')
        this.analysisLocks.add(key)
        try { return await work() } finally { this.analysisLocks.delete(key) }
      } }
  }

  /**
   * The original this draft follows, in its own words: the transcript of a video or the body
   * of a post, read from 爆款雷达's library. Nothing is fetched from the platform here.
   */
  async origin(draftId) {
    const draft = await this.desk.draft(String(draftId || ''))
    const known = originOf(draft)
    const url = draftSourceLink(draft, draft.platform) || known?.url
    if (!url) return { available: false, reason: '这篇没有对标原作。' }
    const o = known?.url === url ? known : { url, title: draft.title }
    const radar = this.radar()
    const problem = peerProblem('radar', radar)
    if (problem) return { available: false, reason: problem, title: o.title, author: o.author, url: o.url }
    if (typeof radar?.source !== 'function') return { available: false, reason: '需要爆款雷达 0.2.7 以上，才能读到原作的正文或逐字稿。', title: o.title, author: o.author, url: o.url }
    const s = await radar.source({ url: o.url }).catch(() => null)
    if (!s) return { available: false, reason: draft.source ? '爆款雷达的资料库里已经没有这条原作了。' : '这条链接不在爆款雷达的资料库里，读不到原文。请用户上传原内容或把要点贴进来。', title: o.title, author: o.author, url: o.url }
    // The link goes back whole (query string included): users copy it or open it in a tab.
    return { available: true, platform: s.platform, url: o.url, title: s.title || o.title, author: s.author || o.author, form: s.form || o.form, spoken: s.spoken === true, text: String(s.text || '').slice(0, 8000), pictures: (s.images || []).length + (s.cover ? 1 : 0) }
  }

  /** Evidence only: reading or analysing the source does not choose a video workflow or start a remake. */
  async videoReference({ draftId, platform, file, signal }) {
    const job = this.referenceState({ draftId, platform })
    if (job && !job.error) return { available: false, pending: true, reason: `原片正在分析：${job.stage}。` }
    if (!file && job?.error) return { available: false, reason: job.error }
    let draft = await this.desk.draft(draftId)
    let ref = draft.refs?.[platform]
    const savedFile = !file && !ref?.shots?.length ? ref?.video : ''
    if (file || savedFile) {
      await this.takeFile({ draftId, platform, role: 'reference', file: file || savedFile, signal,
        ...(savedFile ? { name: ref.name, sourceUrl: ref.sourceUrl, referenceOptions: { expectedVideo: savedFile } } : {}) })
      draft = await this.desk.draft(draftId)
      ref = draft.refs?.[platform]
    }
    if (!ref || ref.kind === 'images' || !ref.shots?.length) {
      return { available: false, reason: '这版还没有已分析的原片。请上传用户提供的参考视频。', url: originOf(draft)?.url || '' }
    }
    return { available: true, kind: 'video', count: ref.shots.length, name: ref.name, file: ref.video, duration: ref.duration, url: ref.sourceUrl || draftSourceLink(draft, platform),
      narration: referenceNarration(ref), transcript: ref.transcript || [],
      shots: ref.shots.map(({ start, end, line, motion }) => ({ start, end, line, motion })),
    }
  }

  async originalEvidence(draftId, platform) {
    const draft = await this.desk.draft(draftId)
    const ref = draft.refs?.[platform]
    if (!hasOriginal(draft, platform)) return { available: false, url: draftSourceLink(draft, platform) }
    const files = [...ref.shots.map(shot => shot.path), ...(ref.video ? [ref.video] : [])]
    const present = await Promise.all(files.map(path => typeof path === 'string' ? stat(path).then(info => info.isFile() && info.size > 0, () => false) : false))
    if (present.includes(false)) return { available: false, url: draftSourceLink(draft, platform), reason: '本机原素材文件缺失，请重新上传。' }
    return {
      available: true, kind: ref.kind === 'images' ? 'images' : 'video', url: ref.sourceUrl || draftSourceLink(draft, platform),
      title: ref.sourceTitle || ref.name, text: ref.sourceText || '', count: ref.shots.length,
      ...(ref.kind === 'images' ? {} : { file: ref.video, duration: ref.duration, narration: referenceNarration(ref), transcript: ref.transcript || [] }),
      frames: ref.shots.map(({ path, start, end, line }) => ({ path, start, end, line })),
    }
  }

  async importOriginalImages({ draftId, platform, files }) {
    need(Array.isArray(files) && files.length >= 1 && files.length <= 18, 'BAD_COUNT', '请在对话里按顺序发送 1–18 张原图。')
    const draft = await this.desk.draft(draftId)
    need(!this.referenceState({ draftId, platform }) || this.referenceState({ draftId, platform }).error,
      'SOURCE_BUSY', '原片正在分析，完成后再导入。')
    const images = []
    for (const file of files) {
      need(typeof file === 'string' && isAbsolute(file), 'BAD_PATH', '请提供对话附件的本机路径，或附件的 sha256 id。')
      const info = await stat(file).catch(() => null)
      need(info?.isFile() && info.size > 0 && info.size <= 20 * 1024 * 1024, 'BAD_MEDIA', '每张图片必须存在且不超过 20 MB。')
      images.push(await readBytes(file))
    }
    await this.desk.saveReferenceImages(draftId, platform, { images, sourceUrl: draftSourceLink(draft, platform) })
    return this.originalEvidence(draftId, platform)
  }

  async remakeSource(draftId, platform, sourceRole) {
    const draft = await this.desk.draft(draftId)
    const sources = videoAudioSources(draft, platform || draft.platform)
    if (sourceRole) return sources.find(item => item.sourceRole === sourceRole) || null
    need(sources.length <= 1, 'CHOOSE_AUDIO_SOURCE', '本稿既有参考原片又有本人录制，请指出要处理哪条视频。')
    return sources[0] || null
  }

  async videoTracks({ draftId, platform }) {
    const draft = await this.desk.draft(draftId)
    const target = platform || draft.platform
    const sources = await Promise.all(videoAudioSources(draft, target).map(async source => {
      const tracks = await this.sourceTracks(source)
      return { ...tracks, role: source.sourceRole, label: source.sourceRole === 'reference' ? '原片' : '录制' }
    }))
    return { sources, music: remakeAudio(draft, target).find(track => track.role === 'bgm') || null }
  }

  async remakeTracks(input) {
    const result = await this.videoTracks(input)
    const source = result.sources.find(item => item.role === 'reference')
    return { original: source?.original ?? null, separation: source?.separation ?? null, noAudio: source?.noAudio, music: result.music }
  }

  async sourceTracks(source) {
    const original = source.noAudio ? null : join(this.directory, 'cache', 'ref-audio', source.key, 'source.wav')
    const { host: voice, problem } = optionalHost('voice')
    const separation = problem ? null : await voice?.forReference(source)
    const extracted = original && await stat(original).then(info => info.isFile() && info.size > 44, () => false)
    return { original: extracted ? original : separation?.mix || null, separation, noAudio: source.noAudio, ...(problem ? { reason: problem } : {}) }
  }

  async videoPlayback({ draftId, platform, assetId }) {
    const draft = await this.desk.draft(draftId)
    need(['xiaohongshu', 'douyin'].includes(platform), 'BAD_PLATFORM', '请先选择视频平台。')
    const videoDraft = { ...draft, kinds: { ...draft.kinds, [platform]: { ...draft.kinds?.[platform], form: 'video' } } }
    const reference = hasOriginal(draft, platform) ? draft.refs[platform] : null
    const source = videoMonitorItems(videoDraft, platform, reference).find(item => item.id === assetId)
    need(source, 'NOT_FOUND', '这条视频已更换。')
    const info = await stat(source.path).catch(() => null)
    need(info?.isFile(), 'NOT_FOUND', '本机视频文件已移走，请重新获取或上传。')
    const key = createHash('sha256').update(JSON.stringify([source.path, info.size, info.mtimeMs])).digest('hex')
    const folder = join(this.directory, 'cache', 'video-preview')
    const file = join(folder, key + '.webm')
    if (await stat(file).then(s => s.isFile() && s.size > 0, () => false)) return { file }
    const previous = this.previewJobs.get(key)
    if (previous) return { ...previous }
    const job = { pending: true }
    this.previewJobs.set(key, job)
    void (async () => {
      const temporary = join(folder, `${key}-${uuid()}.webm`)
      try {
        await mkdirp(folder, { recursive: true, mode: 0o700 })
        await encodeVideoPreview(source.path, temporary)
        await chmod(temporary, 0o600)
        await rename(temporary, file)
        this.previewJobs.delete(key)
      } catch (error) {
        Object.assign(job, { pending: false, error: error.code === 'ANALYZE_UNAVAILABLE' ? error.message : '这段视频暂时无法播放，请重新获取或上传。' })
      } finally { await remove(temporary, { force: true }).catch(() => {}) }
    })()
    return { ...job }
  }

  async referenceAudio({ draftId, platform, signal, sourceRole }) {
    const source = await this.remakeSource(draftId, platform, sourceRole)
    need(source, 'NO_REFERENCE', '先在对话里获取参考原片或上传录制文件。')
    if (source.noAudio) return { available: false, noAudio: true }
    const dir = join(this.directory, 'cache', 'ref-audio', source.key)
    const output = join(dir, 'source.wav')
    const existing = await stat(output).then(info => info.isFile() && info.size > 44, () => false)
    if (existing) return { available: true, file: output, reused: true }
    let job = this.referenceAudioJobs.get(source.key)
    if (!job) {
      job = (async () => {
        const pending = join(dir, `${uuid()}.wav`)
        try {
          await mkdirp(dir, { recursive: true, mode: 0o700 })
          if (!await extractReferenceAudio(source.file, pending, { signal })) return { available: false, noAudio: true }
          const current = await this.remakeSource(draftId, source.platform, source.sourceRole)
          need(current?.key === source.key, 'REFERENCE_CHANGED', '视频已换，请重新提取音频。')
          await rename(pending, output)
          return { available: true, file: output }
        } finally {
          this.referenceAudioJobs.delete(source.key)
          await remove(pending, { force: true })
        }
      })()
      this.referenceAudioJobs.set(source.key, job)
    }
    return job
  }

  /** 5a 第 4 项：声音工作台分离出来的人声和伴奏（文件还在才列），给成稿页的素材区播放。 */
  async stems(draft, platform) {
    const { host: voice, problem } = optionalHost('voice')
    if (problem) return { stems: [], reason: problem }
    if (typeof voice?.forReference !== 'function') return { stems: [] }
    const out = []
    const tasks = []
    for (const source of videoAudioSources(draft, platform)) {
      const row = await voice.forReference(source).catch(() => null)
      if (!row) continue
      const task = { id: row.id, sourceRole: source.sourceRole, status: row.status, stage: row.stage, error: row.error }
      tasks.push(task)
      if (row.status !== 'done') continue
      const who = source.sourceRole === 'reference' ? '原片' : '录制'
      for (const [role, label] of [['vocals', who + '人声'], ['background', who + '去人声']]) {
        if (row[role] && await stat(row[role]).then(x => x.isFile() && x.size > 0, () => false)) {
          out.push({ id: `${source.key}:${role}`, label, role, sourceRole: source.sourceRole, file: row[role], seconds: row.seconds || 0 })
        }
      }
    }
    return { stems: out, tasks }
  }

  async useReferenceBackground({ draftId, platform, id, sourceRole }) {
    const draft = await this.desk.draft(draftId)
    const sources = videoAudioSources(draft, platform || draft.platform).filter(item => !sourceRole || item.sourceRole === sourceRole)
    const voice = requirePeer('voice')
    const tracks = await Promise.all(sources.map(async source => ({ source, separation: await voice.forReference(source) })))
    const match = tracks.find(({ separation }) => separation?.id === id && separation.status === 'done' && separation.background)
    need(match, 'NO_BACKGROUND', '没有找到这条视频对应的去人声轨，请先分离并试听。')
    const { source, separation } = match
    const label = source.sourceRole === 'reference' ? '原片去人声轨' : '录制去人声轨'
    await this.desk.noteRemakeAudio(draftId, source.platform, 'bgm', {
      file: separation.background, label, by: '声音工作台', seconds: separation.seconds, sourceKey: source.key,
    })
    return { ok: true, id: separation.id, label }
  }

  async setRemakeAudio(draftId, platform, role, audio) {
    if (role !== 'bgm' || !audio?.file) return this.desk.noteRemakeAudio(draftId, platform, role, audio)
    const file = await realpath(audio.file).catch(() => '')
    need(file, 'AUDIO_MISSING', '找不到这条伴奏文件。')
    const sources = videoAudioSources(await this.desk.draft(draftId), platform)
    const originals = sources.flatMap(source => [source.file, join(this.directory, 'cache', 'ref-audio', source.key, 'source.wav')])
    const paths = await Promise.all(originals.map(path => realpath(path).catch(() => '')))
    need(!paths.includes(file), 'NOT_BACKGROUND', '这份文件是原音频。请采用分离出的去人声轨，或上传新的伴奏。')
    const { host: voice, problem } = optionalHost('voice')
    const stem = problem ? null : await voice?.identify(file)
    if (stem) {
      need(stem.role === 'background', 'NOT_BACKGROUND', '伴奏应选择去人声轨。')
      if (stem.reference) {
        const source = sources.find(item => item.key === stem.reference.key &&
          item.platform === stem.reference.platform && item.draftId === stem.reference.draftId)
        need(source, 'REFERENCE_CHANGED', '这条去人声轨属于另一条视频素材。')
        return this.useReferenceBackground({ draftId, platform, id: stem.id, sourceRole: source.sourceRole })
      }
    }
    return this.desk.noteRemakeAudio(draftId, platform, role, { ...audio, file })
  }

  /** Keep the original URL as provenance. Files come from user uploads. */
  async registerOriginalLink({ draftId, platform, url, kind = 'auto' }) {
    const supplied = referenceUrl(url)
    need(!url || supplied, 'SOURCE_LINK', '请提供原帖链接，或直接把原素材发到当前对话。')
    if (supplied) await this.desk.update((state) => {
      const draft = state.drafts.find(row => row.id === draftId)
      need(draft, 'NOT_FOUND', '没有这篇稿子。')
      draft.referenceLinks = { ...draft.referenceLinks, [platform]: supplied }
      recordOrigin(draft, platform, { shareUrl: supplied, url: supplied, source: 'link' })
    })
    const existing = await this.originalEvidence(draftId, platform)
    if (existing.available && (kind === 'auto' || existing.kind === kind)) return { ...existing, reused: true }
    const job = this.referenceState({ draftId, platform })
    if (job && !job.error) return { available: false, pending: true, url: existing.url, reason: '原片已上传，正在分析。' }
    return { available: false, url: existing.url, kind, calls: 0, uploadRequested: true, reason: '请把原视频或原图发到当前对话。' }
  }

  /** The user typed straight into the page: a new version, same as one the assistant saves. */
  async edit(input) {
    const body = input.body && typeof input.body === 'object' ? input.body : {}
    return this.desk.saveVersion(String(input.id || ''), input.platform, body, String(input.note || '手动修改').slice(0, 40),
      { edit: { form: input.form, expected: input.expected } })
  }

  /** The dressing of a talking head. A recording already handed over follows the new choice. */
  async setPack(input) {
    need(PACKS[input.pack?.kind], 'BAD_PACK', '包装方式不对。')
    const next = await this.desk.setPack(String(input.id || ''), input.platform, input.pack)
    const job = jobOf(next, input.platform)
    const vw = this.video()
    const p = next.packs[input.platform]
    if (job?.studio === 'talking-head' && job.project && !peerProblem('video', vw) && typeof vw?.setTalkVisual === 'function') {
      await vw.setTalkVisual({ project: job.project, visual: p.kind === 'full' ? { styleId: p.styleId, ...(p.branchId ? { branchId: p.branchId } : {}), ...(p.orchestrationId ? { orchestrationId: p.orchestrationId } : {}) } : null }).catch(() => {})
    }
    return next
  }

  /** The image workbench's own style library, so the desk offers exactly what the user sees there. */
  /** Another plugin's host API, waiting a moment for it: right after an update or a switch-on it is not there yet. */
  async settle(get, check, ms = 6000) {
    for (let waited = 0; waited <= ms; waited += 300) {
      const api = get()
      if (check(api)) return api
      await new Promise((r) => setTimeout(r, 300))
    }
    return get()
  }

  async styles() {
    const iw = await this.settle(() => this.image(), (x) => typeof x?.styles === 'function')
    const problem = iw ? peerProblem('image', iw) : ''
    if (problem) return { available: false, styles: [], reason: problem }
    if (typeof iw?.styles !== 'function') {
      return { available: false, styles: [], reason: iw ? '内置图片风格库版本不匹配，请更新「自媒体工作台」。' : '内置图片风格库尚未就绪，请稍后重试。' }
    }
    const r = await iw.styles()
    // The list goes out as text; each card shows its cover from disk (DSH's file address), so no
    // picture passes through here. Where a style keeps its files on disk is read from its SKILL.md.
    this.styleCovers = new Map()
    for (const x of r?.styles || []) this.styleCovers.set(x.name, (await coverFile(x.name)) || x.cover || '')
    return { available: true, styles: (r?.styles || []).map((x) => ({ name: x.name, title: x.title || x.name, category: x.category || '', summary: x.summary || '', tags: x.tags || [], ratio: x.ratio || '', refCount: x.refCount || 0, hasCover: Boolean(this.styleCovers.get(x.name)) })) }
  }

  get thumbs() { return (this._thumbs ??= new Thumbs(join(this.directory, 'cache', 'thumbs'))) }

  /** A picker card's picture as a file path (shown by the page from disk): a style's cover or a 母画风 preview. */
  async thumb({ kind, id } = {}) {
    const key = String(id || '')
    if (kind === 'art') {
      if (!this.artPreviews) await this.artStyles()
      return { path: await this.thumbs.path(this.artPreviews?.get(key) || '') }
    }
    if (!this.styleCovers) await this.styles()
    return { path: await this.thumbs.path(this.styleCovers?.get(key) || '', key) }
  }

  /** The video workbench's 母画风 library (19 families with branches) and its 编排. */
  async artStyles() {
    const vw = await this.settle(() => this.video(), (x) => typeof x?.artStyles === 'function')
    const problem = vw ? peerProblem('video', vw) : ''
    if (problem) return { available: false, styles: [], orchestrations: [], reason: problem }
    if (typeof vw?.artStyles !== 'function') return { available: false, styles: [], orchestrations: [], reason: vw ? '内置视频画风库版本不匹配，请更新「自媒体工作台」。' : '内置视频画风库尚未就绪，请稍后重试。' }
    const r = await vw.artStyles()
    // Text only; each card asks for its preview (style-thumb, kind 'art') as it comes into view.
    this.artPreviews = new Map((r?.styles || []).filter((x) => x.previewFile).map((x) => [x.id, x.previewFile]))
    const styles = (r?.styles || []).map((x) => ({ id: x.id, name: x.name, familyName: x.familyName || '', definition: x.definition || '', branches: x.branches || [], hasPreview: Boolean(x.previewFile) }))
    return { available: true, styles, orchestrations: r?.orchestrations || [] }
  }

  /** What is installed and ready, so each step can say what is missing instead of failing later. */
  async ready() {
    const vw = this.video()
    const iw = this.image()
    const video = peerCheck('video', vw)
    const image = peerCheck('image', iw)
    const radar = peerCheck('radar', this.radar())
    const out = { video: video.ok, videoApi: video.ok && typeof vw?.importTalk === 'function', image: image.ok, styleLibrary: image.ok && typeof iw?.styles === 'function', radar: radar.ok, talk: null, hypit: null, roots: [] }
    if (video.ok && typeof vw?.environment === 'function') {
      try { const e = await vw.environment(); out.talk = e.talk || null; out.hypit = e.hypit || null; out.roots = e.roots || [] } catch (e) { out.error = e?.message || '' }
    }
    return out
  }

  /** A recording arrives in pieces (the page cannot hand over a 300 MB file in one message). */
  async takeUpload(input) {
    const draftId = String(input.draftId || '')
    const dir = join(this.directory, 'incoming')
    this.takes ||= new Map()
    if (input.step === 'begin') {
      await this.desk.draft(draftId)
      const role = ['asset', 'reference', 'reference-image'].includes(input.role) ? input.role : 'take'
      const platform = input.platform || 'douyin'
      need(Object.hasOwn(PLATFORMS, platform), 'BAD_PLATFORM', '找不到这个稿件版本。')
      if (role === 'reference' || role === 'reference-image') this.checkReferenceIdle({ draftId, platform })
      const size = Number(input.size)
      const limit = role === 'reference-image' ? 20 : 500
      need(Number.isSafeInteger(size) && size > 0 && size <= limit * 1024 * 1024, 'TOO_LARGE', role === 'reference-image' ? '每张图片最大 20 MB。' : '视频最大 500 MB。')
      await mkdirp(dir, { recursive: true, mode: 0o700 })
      const id = uuid()
      const file = join(dir, id + '.part')
      const handle = await openFile(file, 'wx', 0o600)
      this.takes.set(id, { draftId, file, handle, size, got: 0, platform, role, slot: Number(input.slot) || 0, name: String(input.name || '').slice(0, 120) })
      return { uploadId: id, chunk: 384 * 1024 }
    }
    const t = this.takes.get(String(input.uploadId || ''))
    need(t && t.draftId === draftId, 'NOT_FOUND', '这次上传已经失效，请重新选文件。')
    if (input.step === 'cancel') { this.takes.delete(input.uploadId); await t.handle?.close().catch(() => {}); await remove(t.file, { force: true }); return { ok: true } }
    need(t.handle, 'UPLOAD_COMPLETE', '这次上传已完成。')
    if (input.step === 'chunk') {
      const data = Buffer.from(String(input.data || ''), 'base64')
      need(Number(input.offset) === t.got && data.length > 0 && data.length <= 384 * 1024 && t.got + data.length <= t.size, 'BAD_CHUNK', '上传顺序不对，请重新选文件。')
      await t.handle.write(data, 0, data.length, t.got)
      t.got += data.length
      return { got: t.got, size: t.size }
    }
    need(input.step === 'end' && t.got === t.size, 'INCOMPLETE', '文件没有传完，请重新选文件。')
    const key = `${draftId}:${t.platform}`
    let job
    if (t.role === 'reference') {
      this.checkReferenceIdle(t)
      job = { stage: '准备', percent: 0, error: '' }
      this.analysing.set(key, job)
    }
    try { await t.handle.close() } catch (error) {
      if (job) this.analysing.delete(key)
      throw error
    }
    if (t.role === 'reference-image') {
      t.handle = null
      return { uploadId: input.uploadId, ready: true }
    }
    this.takes.delete(input.uploadId)
    if (job) {
      // Analysed in the background; the file is deleted when the analysis ends, either way.
      ;(async () => {
        try {
          const env = await analyzeReady()
          if (!env.ready) throw Object.assign(new Error(env.reason), { code: 'ANALYZE_UNAVAILABLE' })
          const out = await analyzeVideo(t.file, { tools: env, onProgress: (p) => Object.assign(job, p) })
          const current = await this.desk.draft(draftId)
          await this.desk.saveReference(draftId, t.platform, { ...out, file: t.file, name: t.name, sourceUrl: draftSourceLink(current, t.platform) }, { selectForm: true })
          this.analysing.delete(key)
        } catch (e) {
          job.error = e?.message || '分析没有完成。'
        } finally { await remove(t.file, { force: true }) }
      })()
      return { analysing: true }
    }
    try {
      const item = await this.desk.addMedia(draftId, { role: t.role, platform: t.platform, slot: t.role === 'asset' ? t.slot : 0, data: await readBytes(t.file), source: '上传' })
      return { media: item }
    } finally { await remove(t.file, { force: true }) }
  }

  async referenceImages({ draftId, platform, uploadIds, images, name }) {
    const draft = await this.desk.draft(draftId)
    const files = uploadIds ?? images
    need(Array.isArray(files) && files.length >= 1 && files.length <= 18, 'BAD_COUNT', '请上传 1–18 张原图。')
    this.checkReferenceIdle({ draftId, platform })
    const key = `${draftId}:${platform}`
    this.analysing.set(key, { stage: '保存原图', percent: 0, error: '' })
    let staged = []
    try {
      if (uploadIds) {
        need(new Set(uploadIds).size === uploadIds.length, 'BAD_UPLOAD', '同一个上传编号不能重复使用。')
        staged = uploadIds.map(id => {
          const upload = this.takes?.get(id)
          need(upload?.role === 'reference-image' && !upload.handle && upload.draftId === draftId && upload.platform === platform,
            'BAD_UPLOAD', '有原图未传完或不属于这篇稿子。')
          return upload
        })
        for (const id of uploadIds) this.takes.delete(id)
      }
      const buffers = uploadIds ? staged.map(upload => upload.file) : images.map(value => Buffer.from(String(value || '').replace(/^data:[^,]*,/, ''), 'base64'))
      const saved = await this.desk.saveReferenceImages(draftId, platform, { name, images: buffers, sourceUrl: draftSourceLink(draft, platform) }, { selectForm: true })
      return { count: saved.refs[platform].shots.length }
    } finally {
      this.analysing.delete(key)
      await Promise.all(staged.map(upload => remove(upload.file, { force: true })))
    }
  }

  checkReferenceIdle(input) {
    const job = this.referenceState(input)
    need(!job || job.error, 'SOURCE_BUSY', '原素材正在处理，请等完成后再替换。')
  }

  /**
   * A file already on this computer (one the user attached to a conversation, or one another
   * plugin made) taken into a draft by its path, no upload: `reference` is the original of a
   * remake (cut into shots, then kept), `asset` a picture or clip for one shot, `take` a recorded
   * talking-head video. Waits for a reference's analysis, since a tool call wants the result.
   */
  async takeFile({ draftId, platform, role, file, slot = 0, name = '', signal, sourceUrl, onProgress, referenceOptions, reuseSpare = false } = {}) {
    need(['reference', 'asset', 'spare', 'take'].includes(role), 'BAD_ROLE', '文件用途只能是原片、素材或录好的口播。')
    need(typeof file === 'string' && isAbsolute(file) && !file.includes('\0'), 'BAD_PATH', '要一个本机文件的完整路径。')
    const info = await stat(file).catch(() => null)
    need(info?.isFile(), 'NOT_FOUND', '找不到这个文件：' + file)
    need(info.size <= 500 * 1024 * 1024, 'TOO_LARGE', '文件最大 500 MB。')
    const p = role === 'reference' && Object.hasOwn(PLATFORMS, platform) ? platform : platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'
    const before = await this.desk.draft(draftId)
    if (role !== 'reference') {
      // Material handed over before there is a plan has no shot yet: it waits in the next free place.
      const item = await this.desk.addMedia(draftId, { role, platform: p, slot: role === 'asset' ? Number(slot) || 0 : 0,
        autoSpare: role === 'spare', reuseSpare, data: await readBytes(file), source: name || basename(file) })
      return { media: { id: item.id, role, slot: item.slot, path: item.path } }
    }
    this.checkReferenceIdle({ draftId, platform: p })
    const key = `${draftId}:${p}`
    const job = { stage: '准备', percent: 0 }
    this.analysing.set(key, job)
    try {
      const env = await analyzeReady()
      need(env.ready, 'ANALYZE_UNAVAILABLE', env.reason)
      const out = await analyzeVideo(file, { tools: env, signal, onProgress: (progress) => {
        Object.assign(job, progress)
        onProgress?.(progress)
      } })
      signal?.throwIfAborted()
      const saved = await this.desk.saveReference(draftId, p, { ...out, file, name: name || basename(file), sourceUrl: sourceUrl || draftSourceLink(before, p) }, referenceOptions)
      const ref = saved.refs?.[p]
      return { reference: { shots: ref?.shots?.length || 0, seconds: Math.round((ref?.duration || 0) * 10) / 10, spoken: Boolean(ref?.transcript?.some((line) => line.text?.trim())) } }
    } finally {
      this.analysing.delete(key)
    }
  }

  /** How the analysis of an uploaded reference is going, if one is running or failed. */
  referenceState(input) {
    const key = `${String(input.draftId || '')}:${input.platform || 'douyin'}`
    const job = this.analysing?.get(key)
    return job ? { ...job } : null
  }

  /**
   * The reference frames as picture parts for the conversation model, with a caption each:
   * Include all uploaded stills (up to 18). Video samples at most 16 representative frames.
   */
  async referenceParts(draftId, platform) {
    const d = await this.desk.draft(draftId)
    const ref = d.refs?.[platform]
    if (!ref?.shots?.length) return []
    if (ref.kind === 'images') {
      const parts = [{ type: 'text', text: `下面是用户自己上传的原图（${ref.shots.length} 张，按笔记里的顺序）：` }]
      for (const [i, s] of ref.shots.entries()) {
        parts.push({ type: 'text', text: `第 ${i + 1} 张${i === 0 ? '（封面）' : ''}` })
        parts.push({ type: 'image', mediaType: s.mime || 'image/jpeg', data: await readBytes(s.path) })
      }
      return parts
    }
    const all = ref.shots.map((s, i) => ({ ...s, i }))
    // Every shot is listed (a 1:1 plan needs all of them); pictures go with at most 16, evenly spread.
    const pick = new Set((all.length <= 16 ? all : Array.from({ length: 16 }, (_, k) => all[Math.round((k * (all.length - 1)) / 15)])).map((s) => s.i))
    const parts = [{ type: 'text', text: `下面是用户自己上传的参考视频（${ref.name || '参考视频'}，${Math.round(ref.duration)} 秒，${ref.shots.length} 镜${all.length > 16 ? '，附了其中均匀分布的 16 镜画面，其余只有时间和口播记录' : '，每镜一张画面'}）。${referenceNarration(ref).label}。` }]
    for (const s of all) {
      parts.push({ type: 'text', text: `第 ${s.i + 1} 镜 ${referenceTime(s.start)}–${referenceTime(s.end)}${s.line ? ` · 口播：${s.line}` : ' · 这一镜没有识别到口播'}${pick.has(s.i) ? '' : ' · （这一镜没附画面）'}` })
      if (pick.has(s.i)) parts.push({ type: 'image', mediaType: 'image/jpeg', data: await readBytes(s.path) })
    }
    return parts
  }

  /** 网感口播：把录好的视频和定稿的口播稿交给视频工作台的口播引擎。 */
  async startTalk(input) {
    const draft = await this.desk.draft(String(input.draftId || ''))
    const platform = input.platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'
    const { key } = kindOf(draft, platform)
    const v = draft.versions[key]?.[draft.current[key]]
    need(v && stepsOf(draft, platform).find((s) => s.id === 'copy')?.done, 'NOT_FINAL', '先把口播稿定稿，再交给视频工作台。')
    const take = (draft.media || []).find((m) => m.role === 'take' && m.platform === platform)
    need(take, 'NO_TAKE', '还没有上传录好的视频。')
    const vw = requirePeer('video', this.video())
    need(typeof vw.importTalk === 'function', 'NO_VIDEO_WORKBENCH', '内置视频项目服务尚未就绪。请重新启用或更新「自媒体工作台」。')
    const pack = draft.packs?.[platform]
    const visual = pack?.kind === 'full' && pack.styleId ? { styleId: pack.styleId, ...(pack.branchId ? { branchId: pack.branchId } : {}), ...(pack.orchestrationId ? { orchestrationId: pack.orchestrationId } : {}) } : undefined
    const lines = v.body.shots.map((s) => s.line).filter(Boolean)
    const out = await vw.importTalk({ file: take.path, title: v.body.title, lines, ...(visual ? { visual } : {}), task: talkTask(pack, originOf(draft)), source: { kind: 'creator', id: draft.id, title: draft.title } })
    await this.desk.noteVideo(draft.id, { platform, way: 'talk', studio: 'talking-head', project: out.project, title: v.body.title })
    return { project: out.project }
  }

  /** 复刻原片 / 不出镜成片：按方案建一个 Hypit 项目。只建项目和脚本任务，不提交任何会花钱的生成。 */
  async startHypit(input) {
    const draft = await this.desk.draft(String(input.draftId || ''))
    const platform = input.platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'
    const { key, way } = kindOf(draft, platform)
    const v = draft.versions[key]?.[draft.current[key]]
    const plan = way === 'clone' ? draft.plans?.[platform] : null
    need(way !== 'clone' || plan?.final, 'NOT_FINAL', '先把复刻方案定稿，再开始制作。')
    need(way === 'clone' || (v && stepsOf(draft, platform).find((s) => s.id === 'copy')?.done), 'NOT_FINAL', '先把脚本定稿，再开始制作。')
    const uploads = (draft.media || []).filter((m) => m.role === 'asset' && m.platform === platform)
    if (plan) { const n = planNeeds(plan, uploads); need(n.ready, 'ASSETS_MISSING', `还差 ${n.missing.length} 个本地素材没上传：${n.missing.map((s) => `第 ${s.i + 1} 镜`).join('、')}。`) }
    const vw = requirePeer('video', this.video())
    need(typeof vw.createHypit === 'function', 'NO_VIDEO_WORKBENCH', '内置视频项目服务尚未就绪。请重新启用或更新「自媒体工作台」。')
    const title = v?.body.title || draft.title
    const seconds = plan?.seconds || (v ? talkSeconds(v.body) : 30)
    const ref = way === 'clone' ? draft.refs?.[platform] : null
    const mismatch = plan && referencePlanError(plan, ref)
    need(!mismatch, 'REFERENCE_SHOT_MISMATCH', mismatch)
    if (ref?.video && this.remakeProduction.supported) return this.remakeProduction.prepare(draft.id, platform)
    const reference = ref?.video ? { file: '原片' + (ref.video.match(/\.[a-z0-9]+$/i)?.[0] || '.mp4'), duration: ref.duration, shots: ref.shots } : null
    const brief = hypitBrief({ title, platform: PLATFORMS[platform], seconds, plan, body: v?.body, look: draft.looks?.[platform], origin: way === 'clone' ? originOf(draft) : null, uploads, reference })
    const task = reference
      ? `这条是 1:1 复刻，来自自媒体工作台。用户自己上传的参考原片和逐镜画面在 references/，复刻方案在 notes/brief.md（${PLATFORMS[platform]}，竖屏 9:16，约 ${seconds} 秒）。按 Hypit 技能的克隆流程：先读原片做 Analysis 和 Timeline，再照方案一镜对一镜写第一版 SVML Source 和 .svrun——标了「代码绘制」的用项目组件画，「本地素材」直接用 brief 里给的文件，「AI 生成」的按每镜写好的生成提示词写成生成请求。写进项目后跑 video_remake 的 check。任何会花钱的生成和构建，先报范围和花费，等我确认。`
      : `这条视频来自自媒体工作台，方案写在 notes/brief.md（${PLATFORMS[platform]}，竖屏 9:16，约 ${seconds} 秒）。按 Hypit 技能的约定照分镜写第一版 SVML Source 和 .svrun：标了「代码绘制」的镜头用项目组件画，标了「本地素材」的直接用 brief 里给的文件，标了「AI 生成」的按每镜的生成提示词写成生成请求。写进项目后跑 video_remake 的 check。任何会花钱的生成和构建，先报范围和花费，等我确认。`
    const planned = way === 'clone' ? draft.remake?.[platform]?.project : ''
    if (planned && typeof vw.hypitChat === 'function') {
      // The plan was written by Hypit in this project: production goes on in the same conversation.
      await writeFile(join(planned, 'notes', 'brief.md'), brief.trim() + '\n').catch(() => {})
      await vw.hypitChat({ project: planned, from: 'creator', clearHandoff: true, message: `用户在自媒体工作台把复刻方案定稿了（可能改过画面和提示词），定稿版已写进 notes/brief.md，以它为准，不再用 notes/remake-plan.json。本地素材的文件路径也在 brief 里。\n\n${task}` })
      await this.desk.noteVideo(draft.id, { platform, way, studio: 'hypit', project: planned, title, production: true })
      return { project: planned, name: planned.split('/').pop() }
    }
    const out = await vw.createHypit({ title, brief, task, source: { kind: 'creator', id: draft.id, title: draft.title } })
    // The workbench keeps only the first 2000 characters of a brief; a 1:1 plan is often longer.
    await writeFile(join(out.project, 'notes', 'brief.md'), brief.trim() + '\n').catch(() => {})
    if (reference) await this.handReference(out.project, ref, reference.file)
    await this.desk.noteVideo(draft.id, { platform, way, studio: 'hypit', project: out.project, title, production: true })
    return { project: out.project, name: out.name }
  }

  /**
   * 复刻原片 · 方案交给视频工作台的 Hypit：建项目、放进原片和逐镜画面，再把画面（图片）发给
   * Hypit 的助手，请它按克隆流程逐帧分析，1:1 写出复刻方案到 notes/remake-plan.json。
   * 方案回到这篇稿子的「复刻方案」一步（remakeState 读回来），用户在那里改提示词、定稿。
   */
  startRemake(input) {
    const id = String(input.draftId || '')
    const platform = input.platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'
    return this.remakeProduction.exclusive(id, platform, () => this.analyzeRemake(id, platform, input.brief, input.requestId, input.sourceSessionId))
  }

  async analyzeRemake(id, platform, requestedBrief, taskKey, sourceSessionId) {
    const draft = await this.desk.draft(id)
    const ref = draft.refs?.[platform]
    need(ref?.video && ref.shots?.length, 'NO_REFERENCE', '还没有参考视频。先在对话里或「原片」一步上传你自己保存的原视频。')
    const vw = requirePeer('video', this.video())
    need(typeof vw.hypitChat === 'function', 'NO_VIDEO_WORKBENCH', '内置视频服务暂时无法接收素材。请重新启用或更新「自媒体工作台」。')
    const previous = draft.remake?.[platform]
    need(previous?.production?.stage !== 'building', 'BUILD_RUNNING', '这一版仍在制作，结束后可以重新分析。')
    const copyKey = bodyKey(platform, 'video')
    const body = draft.versions?.[copyKey]?.[draft.current?.[copyKey]]?.body
    const title = body?.title || draft.title
    const brief = String(requestedBrief ?? previous?.brief ?? '').trim()
    need(brief.length <= 16000, 'BRIEF_TOO_LONG', '复刻要求最多 16000 字，请精简后再试。')
    let project = draft.remake?.[platform]?.project || jobOf(draft, platform)?.project || ''
    const file = '原片' + (ref.video.match(/\.[a-z0-9]+$/i)?.[0] || '.mp4')
    if (!project) {
      const brief = hypitBrief({ title, platform: PLATFORMS[platform], seconds: Math.round(ref.duration), origin: originOf(draft), reference: { file, duration: ref.duration, shots: ref.shots } })
      const out = await vw.createHypit({ title, brief, task: false, source: { kind: 'creator', id: draft.id, title: draft.title } })
      project = out.project
      await writeFile(join(project, 'notes', 'brief.md'), brief.trim() + '\n').catch(() => {})
    }
    await this.handReference(project, ref, file)
    const parts = await this.referenceParts(draft.id, platform)
    // What the user already has (handed over with the original): Hypit plans around it.
    const spare = (draft.media || []).filter((m) => (m.role === 'spare' || m.role === 'asset') && m.platform === platform).sort((a, b) => a.role.localeCompare(b.role) || a.slot - b.slot)
    if (spare.length) {
      parts.push({ type: 'text', text: `用户已经有这 ${spare.length} 个自己的素材（能用的镜头优先用它们，source 写 upload，asset 写素材的名字）：` })
      for (const [i, m] of spare.entries()) {
        parts.push({ type: 'text', text: `素材 ${i + 1}：${m.source || m.file}${String(m.mime || '').startsWith('video/') ? '（视频，没附画面）' : ''}` })
        if (String(m.mime || '').startsWith('image/') && i < 8) parts.push({ type: 'image', mediaType: m.mime, data: await readBytes(m.path) })
      }
    }
    const origin = originOf(draft)
    const workflow = this.remakeProduction.supported
    const requestId = /^[a-f0-9]{64}$/.test(taskKey || '') ? taskKey : uuid()
    const folder = `notes/remake/${requestId}`
    const manifest = workflow ? `${folder}/analysis.json` : 'notes/remake-plan.json'
    if (workflow) await mkdirp(join(project, folder), { recursive: true })
    const message = [
      `这是自媒体工作台交过来的 1:1 复刻（${PLATFORMS[platform]}，竖屏 9:16）。用户自己上传的原片在 references/${file}，逐镜画面在 references/frames/，每镜时间和口播在 references/分镜.md；下面附了原片每一镜的画面。`,
      origin?.title || origin?.url ? `原片：${origin.title ? `「${origin.title}」` : ''}${origin.author ? `（${origin.author}）` : ''}${origin.url ? `\n原链接（完整，别删 ? 后面的参数）：${origin.url}` : ''}` : '',
      `稿子的题目：「${title}」。用户的版本要换成自己的案例、人物和场景，台词和画面全部重做，不用原片任何一帧、任何一句。`,
      brief ? `本次用户要求（优先于参考片的宣传说法）：\n${brief}` : '',
      body ? `${isVersionFinal(draft, copyKey) ? '已定稿的新文案：逐镜编排时保留确认过的文字。如需改动，说明原因，请用户决定。' : '当前新文案供参考，优先遵循用户在本次要求里明确的安排。'}\n${JSON.stringify(body)}` : '',
      '参考片只证明它自己的内容。不要把原产品的并行能力、速度、价格、用户数量或使用效果移植成新产品的事实；未提供的新产品功能不编造，界面展示优先使用真实操作录屏。',
      '',
      `先阅读 Hypit 技能，结合原片、代表帧与密集画面取证，分析它的钩子、字幕出字、动作、声音标点、切镜和收尾。再写 1:1 复刻方案到 ${manifest}（UTF-8）。`,
      `这次按顺序对应工作台的 ${ref.shots.length} 个原片镜头。seconds 和 shots[].time 写新片时长与镜头时间，用户指定的目标时长优先。原片时间保留在原片分析和时间线。字幕变化、转场和镜内动作写入对应镜头。`,
      ...(workflow ? ['精确起止时间见 references/分镜.md，镜头以该文件顺序编号，所有字段必须和它对应。'] : ref.shots.map((shot, i) => `- shots[${i}]: ref=${i}，time="${shot.start.toFixed(2)}–${shot.end.toFixed(2)}s"`)),
      `写入前确认 shots.length === ${ref.shots.length}，每个 ref 与数组位置相同；任何检查失败先改内容再写。文件格式：`,
      '```json',
      `{ "seconds": ${Math.round(ref.duration * 1000) / 1000}, "keep": ["钩子类型：…", "节奏：…", "证明方式：…", "结尾动作：…"], "swap": ["案例：…换成…", "人物和场景：…"],`,
      ...(workflow ? [`"requestId":"${requestId}", "analysis":"说明原片结构、镜头之间的关系、字幕和声音如何承担表达。",`,
        '"timeline":[{"ref":0,"visual":"观察到的画面","text":"出字内容和时机","motion":"动作/剪切","audio":"音乐/音效/口播或未听清","purpose":"这一镜如何服务叙事"}],',
        '"treatment":"新的完整创意说明，覆盖主体、画面、字幕、动效、声音和节奏，说明怎样复现原片的表达作用。",'] : []),
      '  "shots": [ { "ref": 0, "time": "0–3s", "theirs": "原片这一镜实际画面", "mine": "我的这一镜画面", "line": "这一镜的口播", "source": "code|image|video|upload", "asset": "source=upload 时要用户准备什么", "prompt": "这一镜的生图提示词", "note": "" } ] }',
      '```',
      `- source：${Object.entries(SHOT_SOURCES).map(([k, v]) => `${k}=${v.label}（${v.note}）`).join('；')}。字幕、标题卡、数字、图表用 code；静态画面用 image；人物动作、液体、运镜才用 video；必须是用户本人、产品、门店实拍的用 upload。`,
      '- 除 code 外每一镜都写 prompt：能直接交给生图模型的中文提示词（主体、场景、景别、光线、风格、竖版 9:16、不要文字）。upload 镜头也写，用户没有实拍时直接用它 AI 生图。',
      '- theirs 写你在画面里实际看到的；看不清就写「看不清」，不要编。',
      ...(spare.length ? [`- 用户已有 ${spare.length} 个素材（见上面附的「素材 1…」）：合适的镜头直接用，source=upload，asset 写「素材 N · 名字」。`] : []),
      ...(workflow ? [`- timeline 包含全部 ${ref.shots.length} 镜，证据和推断分开；分析、时间线和新片方案写齐再提交 JSON。`] : []),
      '- 这一步只写方案，不写 SVML、不跑任何会花钱的生成。写完用一两句话告诉我方案要点。用户会在自媒体工作台里改提示词、定稿，定稿后我再请你开始制作。',
    ].filter(Boolean).join('\n')
    const key = referenceKey(ref)
    const at = new Date().toISOString()
    await this.desk.update(s => {
      const d = s.drafts.find(x => x.id === draft.id)
      need(referenceKey(d?.refs?.[platform]) === key, 'REFERENCE_CHANGED', '原片已更新，请重新开始分析。')
      const current = d.remake?.[platform]
      d.remake = { ...d.remake, [platform]: { project, brief, at, imported: '',
        ...(current?.audio && { audio: current.audio }),
        ...(workflow && { workflow, requestId, folder, manifest, referenceKey: key,
          accepted: current?.referenceKey === key ? current.accepted : undefined }) } }
      if (workflow && d.plans?.[platform]) d.plans[platform].final = false
      return d
    })
    try {
      const chat = await vw.hypitChat({ project, message, parts, from: 'creator', clearHandoff: true, analysisOnly: workflow })
      if (chat?.sessionId) await this.desk.update(s => {
        const d = s.drafts.find(x => x.id === draft.id)
        const job = d?.remake?.[platform]
        if (job?.project !== project || job.at !== at) return
        const record = { project, hypitSessionId: chat.sessionId }
        if (sourceSessionId && this.desk.sessionOwner(sourceSessionId) === id) record.sourceSessionId = sourceSessionId
        if (chat.requestId) record.hypitRequestId = chat.requestId
        if (chat.dispatch) record.hypitDispatch = chat.dispatch
        Object.assign(job, record)
        if (workflow) (d.remakeActivity ??= {})[requestId] = { ...record, platform }
      })
    } catch (error) {
      if (workflow) await this.desk.update(s => {
        const job = s.drafts.find(x => x.id === draft.id)?.remake?.[platform]
        if (job?.requestId === requestId) job.analysisError = error.message
      })
      throw error
    }
    return { project, shots: ref.shots.length }
  }

  /** How Hypit's remake plan is going; a finished notes/remake-plan.json becomes this draft's plan. */
  async productionAction(input) {
    if (input.action !== 'build') return this.remakeProduction.action(input)
    const host = requirePeer('video', this.video())
    need(host.startProduction,'NO_VIDEO_WORKBENCH','内置视频制作服务暂不可用。请重新启用或更新「自媒体工作台」。')
    const draft = await this.desk.draft(input.draftId)
    return host.startProduction({...input, sessionId:draft.sessionId})
  }

  async remakeFollowup({ draftId, platform }) {
    const { remake } = await this.remakeState({ draftId, platform })
    need(remake?.project, 'NO_REMAKE', '这篇稿没有 Hypit 项目。')
    need(!remake.unreachable, 'STATUS_UNAVAILABLE', '暂时无法读取 Hypit 对话，稍后再查询。')
    if (remake.running || remake.question || remake.production?.stage === 'building') return { queued: false, remake }
    const draft = await this.desk.draft(draftId)
    const job = draft.remake?.[platform]
    const pending = remake.production?.resumable ? job?.production : remake.analysis?.ready === false ? job : null
    need(pending?.manifest && job.project === remake.project, 'NO_PENDING_WORK', '没有等待续接的制作文件。请先查进度。')
    return this.remakeProduction.exclusive(draftId, platform, async () => {
      const latest = (await this.desk.draft(draftId)).remake?.[platform]
      const live = remake.production?.resumable ? latest?.production : latest
      need(latest?.project === job.project && live?.requestId === pending.requestId, 'REMAKE_CHANGED', '制作请求已更新，请先查进度。')
      const vw = requirePeer('video', this.video())
      need(typeof vw.hypitChat === 'function', 'NO_VIDEO_WORKBENCH', '视频工作台暂时不可用。')
      const target = { project: job.project, sessionId: pending.hypitSessionId }
      const current = await vw.hypitChatState(target)
      if (current.running || current.question) return { queued: false }
      if (await stat(join(job.project, pending.manifest)).then(file => file.isFile(), () => false)) return { queued: false }
      const chat = await vw.hypitChat({ ...target, from: 'creator', message: [
        `请续接原项目中同一次制作。请检查 ${pending.folder} 的工作文件，并按前一轮要求补齐 ${pending.manifest}。`,
        ...(pending.expectedRun ? [`执行清单保存在 ${pending.expectedRun}。`] : []),
        '已有有效结果就直接说明。需要用户决定时明确提问。此次只写回文件，不提交付费构建。',
      ].join('\n') })
      return { queued: true, handoff: chat?.dispatch }
    })
  }

  /** Read the task on the receipt, without importing or resuming any work. */
  async remakeProgress({ draftId, platform, jobId, sessionId: sourceSessionId, build = false, preparationId, review = false }) {
    const draft = await this.desk.draft(draftId)
    const job = draft.remake?.[platform]
    if (!job?.project) {
      if (build || preparationId) return { stage: 'previous' }
      const origin = this.referenceState({ draftId, platform })
      return origin ? { stage: 'preparing-original', steps: [{ kind: 'running', text: activityText(origin.stage) }] } : {}
    }
    const production = job.production
    if (build) {
      const quoteId = production?.quote?.id
      if (!quoteId || createHash('sha256').update(quoteId).digest('hex') !== jobId) return { stage: 'previous' }
      const film = draft.videos?.[`${platform}:clone`]
      const filmReady = Boolean(film?.path && (production.stage === 'review' && production.build?.id && film.source === `Hypit · ${production.build.id}` ||
        production.stage === 'accepted' && production.accepted?.buildId === production.build?.id && production.build?.id))
      const buildState = production.build
      const steps = []
      if (buildState) {
        steps.push({ kind: buildState.id ? 'received' : 'running', text: buildState.id ? '视频工作台已接收确认的制作任务' : '正在发送已确认的制作任务' })
        if (buildState.summary || production.error) steps.push({ kind: buildState.status, text: activityText(buildState.summary || production.error, job, production) })
      }
      if (filmReady) steps.push({ kind: 'done', text: '成片已交回自媒体工作台' })
      const summary = activityText(production.quote.summary || '', job, production)
      const handoff = buildState && collaboration({ from: '自媒体工作台', to: '视频工作台',
        text: [`提交已确认的制作任务`, production.run ? `执行清单 ${basename(production.run)}` : '', summary].filter(Boolean).join('\n') })
      return { stage: production.stage, project: job.project, filmReady, handoff, steps }
    }
    if (preparationId) {
      if (production?.requestId !== preparationId) return { stage: 'previous' }
      const worker = await this.remakeWorkerActivity({ ...production, project: job.project }, preparationId)
      return { ...worker, stage: production.stage, error: activityText(production.error, job, production) }
    }
    const current = job.requestId === jobId
    const old = draft.remakeActivity?.[jobId]
    const target = current ? job : old ? old.platform === platform ? old : null : { project: job.project, hypitSessionId: job.hypitSessionId }
    if (!target || target.sourceSessionId && sourceSessionId && target.sourceSessionId !== sourceSessionId) return { stage: 'previous' }
    const worker = await this.remakeWorkerActivity(target, jobId, current)
    const { chat, received, ...activity } = worker
    const sessionId = activity.sessionId
    const isReady = current && job.analysis?.ready && job.referenceKey === referenceKey(draft.refs?.[platform])
    const comparison = isReady && review ? await remakeReview(draft, platform, job) : undefined
    if (!current) return old || activity.handoff ? { ...activity, stage: 'previous' } : {}
    const last = chat?.messages?.at(-1)
    const lastStep = activity.steps?.at(-1)?.kind
    const result = lastStep === 'failed' || last?.role === 'note' && last.tone === 'error' ? 'failed'
      : lastStep === 'stopped' || last?.role === 'note' ? 'stopped' : 'waiting-result'
    const stage = isReady ? 'analysis-ready' : job.analysisError ? 'failed' :
      received ? ['done', 'stopped'].includes(lastStep) ? result : chat.question ? 'waiting-answer' : chat.running ? 'analysing' : result :
      sessionId && !chat ? 'status-unavailable' : 'submitted'
    return { ...activity, stage, review: comparison, error: activityText(job.analysisError, job) }
  }

  async remakeWorkerActivity(target, runKey, includeChat = false) {
    const { project, hypitSessionId, hypitRequestId, hypitDispatch } = target
    let chat
    try { chat = await this.video()?.hypitChatState?.({ project, sessionId: hypitSessionId, requestId: hypitRequestId, runKey }) } catch {}
    const sessionId = hypitSessionId || chat?.sessionId
    const marker = target.requestId === runKey && target.manifest || `notes/remake/${runKey}/analysis.json`
    const messages = chat?.messages || []
    const first = messages.findIndex(message => message.role === 'user' && message.text?.includes(marker))
    const legacy = first >= 0 ? messages[first] : null
    const added = chat?.activity
    const dispatch = added?.dispatch || hypitDispatch || (legacy && {
      text: legacy.text.replaceAll(marker, '本次工作记录'), from: '自媒体工作台', to: '视频工作台',
    })
    const handoff = dispatch && collaboration({ from: '自媒体工作台', to: '视频工作台', ...dispatch }, { project, requestId: runKey })
    const steps = []
    if (added?.events) {
      for (const step of added.events) {
        const text = activityText(step.text, { project, requestId: runKey })
        if (text) steps.push({ kind: step.kind, text })
      }
    } else if (legacy) {
      steps.push({ kind: 'received', text: '视频工作台已收到这个任务' })
      for (const message of messages.slice(first + 1)) {
        if (message.role === 'user') break
        const text = activityText(message.role === 'tool' ? message.detail : message.text, { project, requestId: runKey })
        if (text) steps.push({ kind: message.role, text })
      }
    }
    return { ...(sessionId && { project, sessionId }), handoff, steps,
      ...(includeChat && { chat, received: Boolean(added?.dispatch || legacy) }) }
  }

  async remakeState(input) {
    const draft = await this.desk.draft(String(input.draftId || ''))
    const platform = input.platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'
    const job = draft.remake?.[platform]
    const supported = this.remakeProduction.supported
    if (!job?.project) return { supported, remake: null }
    const vw = this.video()
    const vwProblem = peerProblem('video', vw)
    let chat = null
    const sessionId = job.production?.stage === 'preparing' ? job.production.hypitSessionId : job.imported ? undefined : job.hypitSessionId
    try { chat = vwProblem ? null : await vw?.hypitChatState?.({ project: job.project, sessionId }) } catch {}
    const unreachable = !chat
    const messages = chat?.messages || []
    const last = [...messages].reverse().find((m) => m.role === 'assistant')?.text || ''
    const steps = messages.filter((m) => m.role === 'tool').slice(-3).map((m) => m.detail || m.text)
    if (supported && !job.workflow) return { supported, remake: { project: job.project, running: Boolean(chat?.running), analysis: { ready: false }, production: { stage: 'idle' } } }
    if (job.workflow) {
      let current = draft
      let error = job.analysisError || ''
      const ref = draft.refs?.[platform]
      const fresh = job.referenceKey === referenceKey(ref)
      let imported = false
      if (fresh && !job.imported && !chat?.running && !error && !this.remakeProduction.pending.has(`${draft.id}:${platform}`)) {
        try {
          const raw = await readProjectJson(job.project, job.manifest)
          need(raw.requestId === job.requestId, 'OLD_ANALYSIS', 'Hypit 写回的分析不属于当前请求。')
          const evidence = parseRemakeEvidence(raw, ref)
          const plan = cleanPlan(raw)
          if (!plan.seconds) plan.seconds = ref.duration
          const mismatch = referencePlanError(plan, ref)
          need(!mismatch, 'REFERENCE_SHOT_MISMATCH', mismatch)
          plan.shots.forEach((shot, i) => {
            if (!shot.time) shot.time = `${ref.shots[i].start.toFixed(2)}–${ref.shots[i].end.toFixed(2)}s`
          })
          const analysisFiles = { analysis: `${job.folder}/ANALYSIS.md`, timeline: `${job.folder}/TIMELINE.md`, treatment: `${job.folder}/TREATMENT.md` }
          for (const [name, path] of Object.entries(analysisFiles)) await writeFile(join(job.project, path), evidence[name] + '\n')
          current = await this.desk.update(s => {
            const d = s.drafts.find(x => x.id === draft.id)
            const live = d?.remake?.[platform]
            need(live?.requestId === job.requestId && live.referenceKey === referenceKey(d.refs?.[platform]), 'REFERENCE_CHANGED', '原片已更新。')
            if (live.imported) return d
            const at = new Date().toISOString()
            d.kinds[platform] = { form: 'video', way: 'clone' }
            d.plans[platform] = { ...plan, final: false, at }
            syncNarration(d, platform)
            Object.assign(live, { analysis: evidence, analysisFiles, imported: at })
            d.updatedAt = at
            imported = true
            return d
          })
        } catch (cause) {
          if (cause.code !== 'ENOENT') error = cause.message
        }
      }
      const analysis = fresh ? current.remake[platform].analysis || { ready: false } : { ready: false }
      const production = supported && fresh ? await this.remakeProduction.state(current, platform, chat) : { stage: 'idle' }
      return { supported, remake: { project: job.project, unreachable, running: Boolean(chat?.running), question: chat?.question || null,
        last: last.slice(-600), steps, imported, analysis, production, error: fresh ? error : '原片已更新，请重新分析。' } }
    }
    let imported = false
    let error = ''
    try {
      const { stat } = await import('node:fs/promises')
      const file = join(job.project, 'notes', 'remake-plan.json')
      const at = (await stat(file)).mtime.toISOString()
      if (at !== job.imported) {
        const raw = JSON.parse(await readBytes(file, 'utf8'))
        const plan = cleanPlan(raw)
        error = referencePlanError(plan, draft.refs?.[platform])
        if (!error && plan.shots.length) {
          await this.desk.setKind(draft.id, platform, { form: 'video', way: 'clone' })
          await this.desk.savePlan(draft.id, platform, plan)
          await this.desk.update((s) => { const d = s.drafts.find((x) => x.id === draft.id); d.remake[platform].imported = at; return d })
          imported = true
        }
      }
    } catch (cause) {
      if (cause?.code !== 'ENOENT') error = '复刻方案没有正确写入。请让 Hypit 重写。'
    }
    return { supported, remake: { project: job.project, unreachable, running: Boolean(chat?.running), question: chat?.question || null, last: last.slice(-600), steps, imported, error } }
  }

  /** Put the user's reference into the Hypit project: the original, one frame per shot, and the shot list. */
  async handReference(project, ref, file) {
    const dir = join(project, 'references')
    await mkdirp(join(dir, 'frames'), { recursive: true })
    await copyFile(ref.video, join(dir, file))
    for (const [i, s] of ref.shots.entries()) await copyFile(s.path, join(dir, 'frames', `${String(i).padStart(2, '0')}.jpg`)).catch(() => {})
    const lines = [`# 参考原片分镜`, '', `用户自己上传的「${ref.name || '参考视频'}」，${Math.round(ref.duration)} 秒，${ref.shots.length} 镜。切镜由本机识别。${referenceNarration(ref).label}。`, '',
      '| 镜 | 时间 | 画面 | 口播 |', '| --- | --- | --- | --- |',
      ...ref.shots.map((s, i) => `| ${i + 1} | ${referenceTime(s.start)}–${referenceTime(s.end)} | frames/${String(i).padStart(2, '0')}.jpg | ${(s.line || '（未识别到口播）').replace(/\|/g, '／')} |`)]
    await writeFile(join(dir, '分镜.md'), lines.join('\n') + '\n')
  }

  /**
   * A 本地素材 shot made by AI instead of uploaded: the shot's preset prompt (editable in the plan)
   * goes to 生图工作台, and the picture is kept as that shot's material, like an upload.
   */
  async shotPicture(input) {
    const draft = await this.desk.draft(String(input.draftId || ''))
    const platform = input.platform === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'
    const plan = draft.plans?.[platform]
    need(!draft.refs?.[platform]?.video || !this.remakeProduction.supported, 'QUOTE_REQUIRED', '参考视频复刻的生成素材会随执行清单报价，请在制作环节确认后生成。')
    const slot = Number(input.slot)
    const shot = plan?.shots?.[slot]
    need(shot, 'NOT_FOUND', '方案里没有这一镜。')
    const iw = requirePeer('image', this.image())
    need(typeof iw.generate === 'function', 'NO_IMAGE_SERVICE', '内置生图服务尚未就绪。请重新启用或更新「自媒体工作台」。')
    const prompt = String(input.prompt || shot.prompt || '').trim() || `短视频分镜画面，竖版 9:16，${shot.mine || shot.line}，真实摄影质感，不要文字`
    const look = draft.looks?.[platform]
    const out = await iw.generate({ prompt, ratio: '9:16', projectId: draft.id, projectKey: bodyKey(platform, 'video'),
      sourceTitle: draft.title, project: `自媒体 · ${String(draft.title || '').slice(0, 30)} · 视频配图`,
      caller: '自媒体工作台', ref: `${draft.id}/asset/${slot}`, ...(look?.from === 'library' && look.style ? { style: look.style } : {}) })
    const img = out?.images?.[0]
    need(img?.buffer, 'NO_IMAGE', '生图服务没有返回图片，请稍后再试。')
    const media = await this.desk.addMedia(draft.id, { role: 'asset', platform, slot, data: img.buffer, mime: img.mime, source: 'AI 生图' + (out.product ? ' · ' + out.product : ''), prompt })
    return { media }
  }

  /** Where a handed-over video stands, and (for a talking head) how the recording compares with the script. */
  async jobState(input) {
    const draft = await this.desk.draft(String(input.draftId || ''))
    const platform = (input.platform ?? defaultFilmPlatform(draft)) === 'xiaohongshu' ? 'xiaohongshu' : 'douyin'
    const job = jobOf(draft, platform)
    const vw = this.video()
    if (!job?.project || !vw) return { job: job || null }
    const problem = peerProblem('video', vw)
    if (problem) return { job, reason: problem }
    if (job.studio === 'talking-head') {
      if (typeof vw.talkState !== 'function') return { job }
      const state = await vw.talkState({ project: job.project })
      const { key } = kindOf(draft, platform)
      const v = draft.versions[key]?.[draft.current[key]]
      const compare = state.status === 'ready' && v ? compareTalk(v.body.shots.map((s) => s.line).filter(Boolean), (state.sentences || []).filter((s) => !s.deleted)) : null
      const film = await collectFilm(this.desk, draft.id, vw, platform).catch(() => null)
      if (compare) {
        // For the page: which lines were said, which were missed (the page marks each line).
        const lines = v.body.shots.map((s) => s.line).filter(Boolean)
        const missed = new Set(compare.missed.map((m) => m.index)), slips = new Set(compare.slips.map((m) => m.index))
        const view = { matched: compare.matched, lines: lines.map((_, i) => ({ state: missed.has(i) ? 'missing' : slips.has(i) ? 'slip' : 'ok' })) }
        const prev = draft.compare?.[platform]
        if (!prev || prev.matched !== view.matched || JSON.stringify(prev.lines) !== JSON.stringify(view.lines)) await this.desk.noteCompare(draft.id, platform, view).catch(() => {})
      }
      return { job, talk: { status: state.status, progress: state.progress, error: state.error || '', sentences: (state.sentences || []).length, versions: state.versions || 0 }, compare, arrived: Boolean(film?.arrived) }
    }
    if (typeof vw.hypitState !== 'function') return { job }
    const state = await vw.hypitState({ project: job.project })
    const film = await collectFilm(this.desk, draft.id, vw, platform).catch(() => null)
    return { job, hypit: state, arrived: Boolean(film?.arrived) }
  }
}
