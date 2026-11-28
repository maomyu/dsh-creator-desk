const time = value => {
  if (!Number.isFinite(value) || value < 0) return ''
  const centiseconds = Math.round(value * 100)
  const minutes = Math.floor(centiseconds / 6000)
  const seconds = (centiseconds % 6000 / 100).toFixed(2).padStart(5, '0')
  return minutes + ':' + seconds
}

const sources = { code:'代码', upload:'本地素材', image:'AI 图', video:'AI 视频' }
const text = value => typeof value === 'string' ? value : ''

export function videoShotReview(plan, reference, media = [], platform) {
  if (!Array.isArray(plan?.shots) || !plan.shots.length) return null
  const assets = new Map((media || []).filter(item => item?.role === 'asset' && item.platform === platform && item.path).map(item => [item.slot, item]))
  const shots = plan.shots.flatMap((shot, i) => {
    if (!shot || typeof shot !== 'object' || Array.isArray(shot)) return []
    const original = reference?.shots?.[Number.isInteger(shot.ref) ? shot.ref : i]
    const start = time(original?.start), end = time(original?.end)
    const asset = assets.get(i)
    const missing = shot.gap === true || (shot.source === 'upload' && !asset)
    const picture = text(shot.mine), previous = text(shot.theirs)
    const label = (picture || previous).trim().split(/[。；，、\n]/u)[0]
    const description = [...label].slice(0,12).join('')
    return [{
      number: i + 1, thumbnail: original?.path, originalTime: start && end ? start + '–' + end : '',
      original: previous, plannedTime: text(shot.time), picture, line: text(shot.line),
      source: text(sources[shot.source]), material: text(asset?.label || asset?.source || shot.asset),
      status: missing ? '待补素材' : asset ? '已关联素材' : ['image','video'].includes(shot.source) ? '待生成' : '',
      prompt: description ? '第 '+(i + 1)+' 镜（'+description+'）：' : '第 '+(i + 1)+' 镜：',
    }]
  })
  return shots.length ? { originalDuration: time(reference?.duration), plannedDuration: plan.seconds > 0 ? time(plan.seconds) : '', shots } : null
}
