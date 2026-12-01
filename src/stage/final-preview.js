import { draftCollaboration } from './draft-collaboration.js'
import { filmOf, kindOf, pictureCount } from '../flow.js'
import { fileUrl, ORIGINAL_MEDIA_PATH } from '../local-file.js'
import { placeArticleImages } from '../publish/article-render.js'
import { currentVersion } from './desk-model.js'

function separatedAudio(draft, platform, audio, narration, urlFor) {
  const current = draft.previewStems?.platform === platform ? draft.previewStems : null
  const adopted = audio?.bgm
  const background = audio?.noBgm || adopted?.stale ? '' : urlFor(current?.background ?? (!adopted?.sourceKey ? adopted?.file : ''))
  const tracks = background ? [{ src: background, label: '伴奏' }] : []
  const seen = new Set([background, narration?.src])
  for (const stem of current?.tracks || []) {
    const src = urlFor(stem.file)
    if (!src || seen.has(src)) continue
    const origin = stem.sourceRole === 'take' ? '录制' : '原片'
    if (stem.role !== 'vocals' && stem.role !== 'background') continue
    tracks.push({ src, label: `${origin}分离${stem.role === 'background' ? '伴奏' : '人声'}` })
    seen.add(src)
  }
  return tracks
}

export function finalPreview(draft, platform = draft?.platform, urlFor = fileUrl) {
  if (!draft || !platform) return null
  const result = previewContent(draft, platform, urlFor)
  const collaboration = draftCollaboration(draft, platform, urlFor)
  if (!collaboration.length) return result
  return { ...(result || { form: kindOf(draft, platform).form }), collaboration }
}

function previewContent(draft, platform, urlFor) {
  const previewFile = path => urlFor(path, ORIGINAL_MEDIA_PATH)
  const previewImage = item => {
    if (!item || !(item.mime ? item.mime.startsWith('image/') : /\.(?:jpe?g|png|webp)$/iu.test(item.path))) return ''
    return previewFile(item.path)
  }
  const { form, way } = kindOf(draft, platform)
  const { body } = currentVersion(draft, platform)
  const media = (draft.media || []).filter(item => item.platform === platform && item.path)
  if (form === 'video') {
    const final = previewFile(filmOf(draft, platform)?.path)
    const audio = draft.remake?.[platform]?.audio
    // Adopted narration lives in the Voice Workbench's media directory.
    const src = audio?.noNarration ? '' : audio?.narration?.deskFile ? previewFile(audio.narration.file) : urlFor(audio?.narration?.file)
    const narration = src ? { src, stale: Boolean(audio.narration.stale) } : null
    const tracks = separatedAudio(draft, platform, audio, narration, urlFor)
    const script = (body.shots || []).map(shot => shot.line).filter(Boolean).join('\n\n')
    const copy = [script, body.body].filter(Boolean).join('\n\n')
    const slides = []
    if (!final) {
      const cover = previewImage(media.find(item => item.role === 'cover'))
      if (cover) slides.push({ src: cover, label: '封面' })
      if (way === 'clone') {
        const assets = new Map(media.filter(item => item.role === 'asset').map(item => [item.slot, item]))
        const shots = draft.plans?.[platform]?.shots || []
        for (const [slot, shot] of shots.entries()) {
          if (shot.source !== 'upload' && shot.source !== 'image') continue
          const src = previewImage(assets.get(slot))
          if (src) slides.push({ src, label: `第 ${slot + 1} 镜` })
        }
      }
    }
    return final || narration || tracks.length || slides.length || copy ? {
      form, ...(way && { way }), media: { final }, ...(narration && { narration }), ...(tracks.length && { tracks }), ...(slides.length && { slides }), copy,
    } : null
  }

  if (form === 'article') {
    if (!body.markdown?.trim()) return null
    const cover = media.find(item => item.role === 'cover')
    const inline = media.filter(item => item.role === 'inline').sort((a, b) => a.slot - b.slot)
    const articleMedia = (cover ? [cover, ...inline] : inline)
      .map(item => ({ id: item.id, mimeType: item.mime || '', file: previewFile(item.path) }))
      .filter(item => item.file)
    return {
      form, markdown: placeArticleImages(body.markdown, inline.filter(item => previewFile(item.path))),
      articleMedia, articleTheme: draft.wechatTheme, articleCover: previewFile(cover?.path),
    }
  }
  if (form !== 'note') return null

  const pageCount = body.pages?.length || 0
  const chosenCount = Number.isInteger(draft.pictures?.[platform]) ? draft.pictures[platform] : draft.pictureCounts?.[platform]
  const count = pageCount ? Math.min(pageCount, chosenCount ?? pictureCount(draft, platform, draft.prefs)) : chosenCount
  const coverSlot = Math.max(0, body.pages?.findIndex(page => page.cover) ?? 0)
  const pages = new Map([[coverSlot, previewImage(media.find(item => item.role === 'cover'))]])
  for (const item of media) {
    if (item.role !== 'page') continue
    const src = previewImage(item)
    if (src) pages.set(item.slot, src)
  }
  const slides = [...pages].filter(([slot, src]) => src && Number.isInteger(slot) && slot >= 0 && (!count || slot < count))
    .sort(([left], [right]) => left - right).map(([slot, src]) => ({ src, label: `第 ${slot + 1} 张` }))
  const pageCopy = (body.pages || []).map(page => [page.heading, page.text].filter(Boolean).join('\n'))
  const copy = [body.body, ...pageCopy].filter(Boolean).join('\n\n')
  return slides.length || copy ? { form, slides, copy } : null
}
