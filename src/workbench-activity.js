import { cardText } from './shell/card-policy.js'

export function activityText(value, ...context) {
  if (typeof value !== 'string') return ''
  return cardText(value, ...context)
    .replace(/https?:\/\/[^\s<>"，。；）]+/gu, text => {
      try {
        const url = new URL(text)
        const secretKeys = [...url.searchParams.keys()].filter(key => /token|secret|api[-_]?key|signature|credential|password|auth/iu.test(key))
        if (!url.username && !url.password && !secretKeys.length) return text
        url.username = url.password = ''
        for (const key of secretKeys) url.searchParams.delete(key)
        return url.href
      } catch { return text }
    })
    .replace(/\bBearer\s+[\w./+~=-]+/giu, 'Bearer [已隐藏]')
    .replace(/(["']?(?:api[-_ ]?key|access[-_ ]?token|password|authorization|secret)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s，。；,}\]]+)/giu, '$1[已隐藏]')
    .replace(/(?:\/(?:Users|private|home|tmp|var)\/|[A-Za-z]:\\)[^\s<>"，。；）]+/gu, '[本地文件]')
    .replace(/data:[^\s,]+;base64,[A-Za-z0-9+/=]+/giu, '[附件]')
    .trim()
}

export function collaboration({ from, to, text, attachments = [], attachmentCount }, ...context) {
  const body = activityText(text, ...context)
  const files = Array.isArray(attachments) ? attachments.map(file => activityText(file, ...context)).filter(Boolean) : []
  const count = Number.isSafeInteger(attachmentCount) && attachmentCount > 0 ? attachmentCount : files.length
  return body || count ? { from, to, text: body, attachments: files, attachmentCount: count } : undefined
}

const imageFailures = new Set(['failed', 'uncertain', 'rejected'])

/** Keep one record per picture. Repeated observations update the same row. */
export function recordPictureActivity(run, { slot, stage, handoff, detail = '' }) {
  const existing = run.items.find(item => item.slot === slot)
  const item = existing || { slot, stages: [] }
  if (!item.stages.includes(stage)) item.stages.push(stage)
  item.stage = stage
  if (handoff) item.handoff = collaboration(handoff)
  if (imageFailures.has(stage)) item.error = activityText(detail)
  if (!existing) run.items.push(item)
}
