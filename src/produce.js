/**
 * 成稿的素材制作：封面、图文页、正文配图、分镜画面；一键备好三平台发布包；
 * 一键存到公众号草稿。
 *
 * Pictures are made by the 生图工作台 (the `image` host registered in hosts.js), so
 * they use the same model choice and appear in a project per deliverable.
 * The draft identity separately links the work back to its source.
 * Without the workbench, the shared key service is used
 * directly. Results are copied into the draft, never referenced elsewhere.
 */
import { relative } from 'node:path'
import { PLATFORMS } from './desk.js'
import { FORMS, filmOf, jobOf, kindOf, pictureCount, polledFilmJob } from './flow.js'
import { peerProblem, requirePeer } from './peers.js'
import { hostApi } from './hosts.js'
import { placeArticleImages } from './publish/article-render.js'

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra })

/** Picture shape per use. Ratios the image service understands. */
export const SHAPES = {
  douyin: { cover: '3:4', shot: '9:16', page: '3:4' },
  xiaohongshu: { cover: '3:4', page: '3:4', shot: '9:16' },
  wechat: { cover: '21:9', inline: '16:9' },
}

/** One prompt for one picture, built from the draft so the user does not have to write it. */
export function promptFor(draft, version, { role, slot = 0, platform, note = '', look = null }) {
  const b = version.body
  // The look decides the style words: a library style brings its own; following the original
  // leans on the reference pictures; otherwise the assistant's note or a plain default.
  const style = look?.from === 'library' ? '画面风格按所选风格执行'
    : look?.from === 'source' ? '配色、构图、字体气质参考所附的参考图，只学风格，不复制参考图里的文字、人物和内容'
      : look?.note || '真实摄影质感，干净背景，自然光，构图留白，适合中文自媒体'
  const extra = note ? `。${note}` : ''
  if (role === 'cover') {
    const words = (b.coverText || b.title).replace(/\n/g, ' ')
    if (platform === 'wechat') return `公众号头图，横版 21:9，主题「${b.title}」，${style}，画面中间留出标题位置，不要出现任何文字${extra}`
    return `${PLATFORMS[platform]}封面，竖版 3:4，主题「${b.title}」，画面上方大字「${words}」，字要清楚好读，${style}${extra}`
  }
  if (role === 'page') {
    const p = b.pages?.[slot] || {}
    return `${platform === 'douyin' ? '抖音图文（按视频播放）' : '小红书图文'}第 ${slot + 1} 页，竖版 3:4，大字「${p.heading || b.title}」${p.text ? `，小字说明「${p.text}」` : ''}，排版简洁，同一套视觉风格，${style}${extra}`
  }
  if (role === 'shot') {
    const s = b.shots?.[slot] || {}
    return `短视频分镜画面，竖版 9:16，${s.frame || '中景'}，${s.visual || s.line || b.title}，${style}，不要文字${extra}`
  }
  return `公众号正文配图，横版 16:9，配合「${b.title}」第 ${slot + 1} 段内容，${style}，不要文字${extra}`
}

/** Generate pictures for one role and keep them on the draft. */
/**
 * Reference pictures for a look, as data URLs, kept in memory only.
 *   source  user-supplied style references, original pictures, or video frames stored by the draft
 *   any     once a cover is confirmed, later pictures also take it as a reference so the set matches
 */
export async function referencesFor({ desk, draft, platform, role, slot, look }) {
  const refs = []
  const own = (draft.media || []).filter((m) => m.role === 'lookref' && m.platform === platform).sort((a, b) => a.slot - b.slot)
  if (look?.from === 'source') {
    for (const m of own.slice(0, 3)) {
      try { const b = await desk.mediaBytes(draft.id, m.id); refs.push(`data:${b.mime};base64,${b.data.toString('base64')}`) } catch {}
    }
  }
  // 跟对标：这一篇自己已经收下的原图（或原片的镜头帧）就是对标，本机就有，不用再经过雷达。
  if (look?.from === 'source' && !own.length) {
    const { readFile } = await import('node:fs/promises')
    const { sniffMedia } = await import('./desk.js')
    for (const shot of (draft.refs?.[platform]?.shots || []).filter((x) => x?.path).slice(0, 3)) {
      try { const buf = await readFile(shot.path); const mime = sniffMedia(buf); if (mime?.startsWith('image/')) refs.push(`data:${mime};base64,${buf.toString('base64')}`) } catch {}
    }
  }
  const first = role === 'page' ? (draft.media || []).find((m) => m.role === 'page' && m.platform === platform && m.slot === 0) : null
  if (look?.confirmed && first && slot !== 0) {
    try { const m = await desk.mediaBytes(draft.id, first.id); refs.unshift(`data:${m.mime};base64,${m.data.toString('base64')}`) } catch {}
  }
  // 跟对标 with nothing to follow would be a made-up style: say so instead of drawing it.
  if (look?.from === 'source' && !refs.length) {
    throw fail('NO_SOURCE_PICTURES', '「跟对标」还没有参考图。请把原图发到当前对话，或改用其他画风。')
  }
  return refs.slice(0, 4)
}

/** 用户在对话里给的素材照片（role=asset）：要原样放进画面，不是画风参考。 */
export async function materialsFor({ desk, draft, platform }) {
  const out = []
  for (const m of (draft.media || []).filter((x) => x.role === 'asset' && x.platform === platform && /^image\//.test(x.mime || '')).sort((a, b) => a.slot - b.slot).slice(0, 2)) {
    try { const b = await desk.mediaBytes(draft.id, m.id); out.push(`data:${b.mime};base64,${b.data.toString('base64')}`) } catch {}
  }
  return out
}

export async function makePictures({ desk, hub, studio = hostApi('image'), draftId, platform, role, slots = [0], note = '', signal, sourceSessionId, onActivity }) {
  // 生图工作台在但版本不够新：直接说清楚，不把旧接口当成 hub 的替代品。
  if (studio) requirePeer('image', studio)
  const viaStudio = typeof studio?.generate === 'function'
  if (!viaStudio && !hub?.generateImage) throw fail('NO_IMAGE_SERVICE', '内置生图服务尚未就绪。请检查「自媒体工作台」已启用，并在「接口与密钥」中选择可用的生图模型。')
  const draft = await desk.draft(draftId)
  const p = PLATFORMS[platform] ? platform : draft.platform
  const { key, form } = kindOf(draft, p)
  const version = draft.versions[key]?.[draft.current[key]]
  if (!version) throw fail('NO_VERSION', `还没有${PLATFORMS[p]}版，先写稿再做图。`)
  const look = draft.looks?.[p] || null
  const ratio = SHAPES[p]?.[role] || '3:4'
  const done = []
  for (const slot of slots.slice(0, 18)) {
    signal?.throwIfAborted?.()
    const fresh = await desk.draft(draftId)
    const styleRefs = viaStudio && look ? await referencesFor({ desk, draft: fresh, platform: p, role, slot, look }) : []
    const materials = viaStudio ? await materialsFor({ desk, draft: fresh, platform: p }) : []
    // 素材放在风格参考后面：提示词按位置告诉模型哪几张是要原样放进去的照片。
    const referenceImages = [...styleRefs.slice(0, 4 - materials.length), ...materials]
    const keep = materials.length ? `。参考图里最后 ${materials.length} 张是用户给的真实照片，要原样放进画面（人物、场景、文字都照旧，不要重画）` : ''
    const prompt = promptFor(draft, version, { role, slot, platform: p, note, look }) + keep
    const report = event => onActivity?.({ slot, ...event })
    const handoff = { from: '自媒体工作台', to: viaStudio ? '生图工作台' : '生图服务', text: prompt,
      attachments: referenceImages.map((_, index) => `参考图 ${index + 1}`) }
    const request = { prompt, ratio, projectId: draftId, projectKey: key, sourceTitle: draft.title,
        project: `自媒体 · ${String(draft.title || '').slice(0, 30)} · ${FORMS[form]}配图`,
        caller: '自媒体工作台', ref: `${draftId}/${role}/${slot}`, signal,
        ...(sourceSessionId ? { sourceSessionId } : {}),
        ...(look?.from === 'library' && look.style ? { style: look.style } : {}), ...(referenceImages.length ? { referenceImages } : {}),
        ...(onActivity && { onProgress: report }) }
    await report({ stage: 'sending', handoff })
    try {
      const out = viaStudio ? await studio.generate(request) : await hub.generateImage({ prompt, ratio, count: 1, caller: '自媒体工作台', signal })
      const img = out.images?.[0]
      if (!img?.buffer) throw fail('NO_IMAGE', '生图服务没有返回图片，请稍后再试。')
      done.push(await desk.addMedia(draftId, { role, platform: p, slot, data: img.buffer, mime: img.mime, source: (viaStudio ? '生图工作台 · ' : '') + (out.product || out.provider || ''), prompt }))
      await report({ stage: 'returned' })
    } catch (error) {
      await report({ stage: error.uncertain ? 'uncertain' : 'failed', detail: error.message })
      throw error
    }
  }
  return done
}

/**
 * Everything a WeChat draft needs, from the draft itself: title, digest,
 * Markdown with images placed by slot, and the cover. The user only confirms.
 */
export function wechatPackage(draft) {
  const v = draft.versions.wechat?.[draft.current.wechat]
  if (!v) throw fail('NO_VERSION', '还没有公众号版。')
  const cover = (draft.media || []).find((m) => m.role === 'cover' && m.platform === 'wechat')
  if (!cover) throw fail('COVER_REQUIRED', '公众号草稿需要一张头图。先在头图上点「生成」或上传一张。')
  const inline = (draft.media || []).filter((m) => m.role === 'inline' && m.platform === 'wechat').sort((a, b) => a.slot - b.slot)
  const body = placeArticleImages(v.body.markdown, inline)
  const media = [{ id: cover.id, path: cover.path, mimeType: cover.mime, role: 'cover' }, ...inline.filter((m) => body.includes(`media:${m.id}`)).map((m) => ({ id: m.id, path: m.path, mimeType: m.mime, role: 'body' }))]
  return { platform: 'wechat', title: v.body.title, digest: v.body.digest || '', bodyMarkdown: body, media, author: '', theme: draft.wechatTheme || 'warm' }
}

/** Douyin / Xiaohongshu package from the draft (only for manual upload). */
export function platformPackage(draft, platform) {
  const { key, form } = kindOf(draft, platform)
  const v = draft.versions[key]?.[draft.current[key]]
  if (!v) throw fail('NO_VERSION', `还没有${PLATFORMS[platform]}版。`)
  const b = v.body
  const pick = (role) => (draft.media || []).filter((m) => m.role === role && m.platform === platform).sort((a, c) => a.slot - c.slot)
  const cover = pick('cover')[0]
  // The post has one picture count. Pictures past it belong to an earlier count: they stay on the
  // draft (so they can be restored) but do not go into this package; never more pages than the copy.
  const count = Number.isInteger(draft?.pictures?.[platform]) ? draft.pictures[platform] : pictureCount(draft, platform, draft?.prefs)
  const wanted = (b.pages || []).length ? Math.min(b.pages.length, count) : count
  const pages = form === 'note' ? pick('page').filter((m) => m.slot < wanted) : []
  const mine = form === 'video' ? filmOf(draft, platform) : null
  const video = mine ? (draft.media || []).find((m) => m.role === 'video' && m.platform === platform && (m.id === mine.mediaId || m.path === mine.path)) : null
  const bodyMarkdown = form === 'video'
    ? [b.body, b.shots.map((s) => s.line).join('\n\n')].filter(Boolean).join('\n\n')
    : [b.body, ...b.pages.map((p, i) => `**${i + 1}. ${p.heading}**\n${p.text}`)].filter(Boolean).join('\n\n')
  const media = [
    ...(cover ? [{ id: cover.id, path: cover.path, mimeType: cover.mime, role: 'cover' }] : []),
    ...pages.map((m) => ({ id: m.id, path: m.path, mimeType: m.mime, role: 'attachment' })),
    ...(video ? [{ id: video.id, path: video.path, mimeType: video.mime, role: 'attachment' }] : []),
  ]
  return {
    platform, title: b.title, titleOptions: (b.headlines || []).filter((h) => h !== b.title).slice(0, 5), bodyMarkdown,
    hashtags: b.hashtags || [], coverText: (b.coverText || '').replace(/\n/g, ' '), media,
    mediaOrder: pages.map((m, i) => `第 ${i + 1} 张：${b.pages?.[m.slot]?.heading || ''}`),
    checklist: draft.check?.items || [], unknowns: b.notes || [],
  }
}

export function defaultFilmPlatform(draft) {
  return draft.platform === 'xiaohongshu' && kindOf(draft, 'xiaohongshu').form === 'video' ? 'xiaohongshu' : 'douyin'
}

/**
 * The video workbench made a film for this draft: copy the newest one in, so
 * the Douyin phone plays it and the package carries it. Does nothing until a
 * film exists, and copies each film once.
 */
export async function collectFilm(desk, draftId, vw = hostApi('video'), requestedPlatform) {
  const draft = await desk.draft(draftId)
  const platform = requestedPlatform ?? defaultFilmPlatform(draft)
  const have = filmOf(draft, platform)
  // 视频工作台缺失或太旧：成片暂时取不回来，给调用方一句原因，不继续调 latestFilm。
  const problem = peerProblem('video', vw)
  if (problem) return { video: have, waiting: Boolean(jobOf(draft, platform)), reason: problem }
  const ordinaryJob = polledFilmJob(draft, platform, typeof vw?.remakeResult === 'function')
  const recorded = jobOf(draft, platform)
  const remake = draft.remake?.[platform]
  // An explicitly started legacy production has no managed review job to deliver its film.
  const legacyJob = !ordinaryJob && recorded?.production === true && recorded.studio === 'hypit'
    && !remake?.workflow && !remake?.production ? recorded : null
  const job = ordinaryJob || legacyJob
  if (!job?.project || !vw?.latestFilm) return { video: have, waiting: Boolean(job) }
  if (legacyJob && have?.path && !have.film) return { video: have, waiting: false }
  let film = await vw.latestFilm({ studio: job.studio, project: job.project })
  if (legacyJob && film?.file && !film.generated && !film.localAnimation) {
    // A generic preview may be a shot. Resolve the producing build's exact final target.
    const match = /^\.hypit[/\\]results[/\\]\d{4}-\d{2}-\d{2}[/\\](bld_[\w-]+)[/\\]/u.exec(relative(job.project, film.file))
    film = match ? await vw.remakeResult({ project: job.project, buildId: match[1], output: 'final.video' }).catch(error => {
      if (error.code === 'missing-result') return null
      throw error
    }) : null
    if (film?.output !== 'final.video' || film.buildId !== match?.[1]) film = null
  }
  if (!film?.file) return { video: have, waiting: true }
  const mark = film.file + '@' + (film.createdAt || '')
  if (have?.film === mark) return { video: have, waiting: false }
  if (film.bytes > 500 * 1024 * 1024) throw fail('TOO_LARGE', '成片超过 500 MB，请在视频工作台导出一个小一点的版本。')
  const { readFile } = await import('node:fs/promises')
  const item = await desk.addMedia(draftId, { role: 'video', platform, slot: 0, data: await readFile(film.file),
    source: (job.studio === 'hypit' ? 'Hypit · ' : '实录剪辑 · ') + (film.label || '成片'),
    ...(legacyJob && { legacyFilm: { project: job.project, at: job.at, previous: have?.film, mark } }) })
  if (legacyJob) return { video: filmOf(await desk.draft(draftId), platform), waiting: false, arrived: Boolean(item) }
  const next = await desk.noteFilm(draftId, mark, platform)
  return { video: filmOf(next, platform), waiting: false, arrived: true }
}
