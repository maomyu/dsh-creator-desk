import { BODY_KEYS, FORMS, filmOf, formOfKey, isVersionFinal, latestVideoTake, platformOfKey, planNeeds } from './flow.js'
import { hasOriginal } from './source-link.js'

const platforms = { douyin:'抖音', xiaohongshu:'小红书', wechat:'公众号' }
const shotSources = { code:'代码', upload:'我的', image:'AI 图', video:'AI 视频' }

export function resultVersions(draft) {
  return BODY_KEYS.flatMap(key => {
    const platform = platformOfKey(key), form = formOfKey(key)
    const entries = draft.versions?.[key] || []
    const index = draft.current?.[key] ?? entries.length - 1
    const current = entries[index] || entries.at(-1)
    const video = form === 'video'
    const ref = video && hasOriginal(draft, platform) && draft.refs[platform].kind !== 'images' ? draft.refs[platform] : null
    const view = video ? { ...draft, kinds: { ...draft.kinds, [platform]: { ...draft.kinds?.[platform], form } } } : null
    const film = view && filmOf(view, platform)
    const plan = video && draft.plans?.[platform]
    const take = video && latestVideoTake(draft, platform)
    if (!current && !plan && !film?.path && !ref?.video && !take) return []
    const final = isVersionFinal(draft, key)
    const films = (draft.media || []).filter(item => item.platform === platform && item.role === 'video')
    const filmVersion = film?.path ? Number(film.version) || new Set([film.path, ...films.map(item => item.path)]).size : 0
    const status = filmVersion ? `成片 v${filmVersion}`
      : plan ? '方案中' : video && ref ? '原片已取到'
      : video && !current?.body?.shots?.some(shot => shot.line?.trim()) ? '还没开始'
      : current ? `第 ${Math.max(0, entries.indexOf(current)) + 1} 版` : '原片已取到'
    return [{ key, platform, form, current, index: entries.indexOf(current), ref, plan, film, take, filmVersion,
      final, status, label: `${platforms[platform]} · ${FORMS[form]}` }]
  })
}

export function draftProgress(draft) {
  if (!draft) return '还没开始'
  const versions = resultVersions(draft)
  const videos = versions.filter(version => version.form === 'video')
  if (videos.some(version => version.filmVersion && !version.film?.review && (version.final || draft.remake?.[version.platform]?.production?.stage === 'accepted'))) return '已定稿'
  if (videos.some(version => version.filmVersion || draft.remake?.[version.platform]?.production?.stage === 'review')) return '成片待你看'
  if (videos.some(version => draft.remake?.[version.platform]?.production?.stage === 'building')) return '制作中'
  if (videos.some(version => version.plan?.final)) return '方案已定稿'
  if (videos.some(version => version.plan)) return '方案待确认'
  if (versions.some(version => version.final)) return '已定稿'
  if (versions.some(version => version.current)) return '文案已保存'
  if (videos.some(version => version.take)) return '录制已上传'
  return videos.some(version => version.ref?.video) ? '原片已取到' : '还没开始'
}

export function resultShots(draft, version) {
  const uploads = (draft.media || []).filter(item => item.platform === version.platform && item.role === 'asset' && item.path)
  const missing = new Set(planNeeds(version.plan, uploads).missing.map(shot => shot.i))
  return (version.plan?.shots || []).map((shot, i) => {
    const names = [shot.mine, shot.theirs].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim())
    const short = names.find(value => Array.from(value).length <= 12) || names[0]?.split(/[。；，、\n]/u)[0] || `镜头 ${i+1}`
    const description = Array.from(short).slice(0,12).join('')
    const detail = [...new Set([shot.mine,shot.theirs,shot.prompt].filter(Boolean))].join('\n')
    const input = uploads.find(item => item.slot === i)
    const ref = version.ref?.shots?.[Number.isInteger(shot.ref) ? shot.ref : i]
    const path = input && /^image\//i.test(input.mime || '') ? input.path : ref?.path
    return { index: i, description, detail, path, missing: missing.has(i), source: shotSources[shot.source] || '',
      prompt: `第 ${i + 1} 镜（${description}）：` }
  })
}

export const partAliases = { pictures:'pages', count:'pages', origin:'assets', audio:'assets', music:'assets', take:'player', remake:'shots',film:'player',plan:'shots', video:'player' }
