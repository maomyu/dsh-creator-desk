import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { hasOriginal } from './source-link.js'
import { latestVideoTake, planNeeds, referencePlanError, referenceTime, SHOT_SOURCES } from './flow.js'
import { narrationUsable } from './narration.js'

const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Only the look fields that reach the render brief. Confirmation state, pick index and the
 * saved directions are UI state: re-saving the same look must not invalidate a quote or make
 * an otherwise reusable shot look changed. */
export function lookKey(look) {
  return look ? [look.from || '', look.style || '', look.title || '', look.note || ''] : null
}

export function referenceKey(ref) {
  return ref?.video && fingerprint([ref.at, ref.video, ref.duration, (ref.shots || []).map(({ start, end }) => [start, end])])
}

export function videoAudioSources(draft, platform) {
  if (!['xiaohongshu', 'douyin'].includes(platform)) return []
  const ref = hasOriginal(draft, platform) ? draft.refs[platform] : null
  const take = latestVideoTake(draft, platform)
  const items = [
    ref?.video && { sourceRole: 'reference', key: referenceKey(ref), file: ref.video, noAudio: ref.narrationStatus === 'no-audio' },
    take && { sourceRole: 'take', key: fingerprint(['take', take.id, take.sha256, take.path]), file: take.path, noAudio: false },
  ]
  return items.filter(Boolean).map(item => ({ ...item, draftId: draft.id, platform }))
}

export function remakeAssets(draft, platform) {
  const shots = draft.plans?.[platform]?.shots || []
  return (draft.media || []).filter(m => m.role === 'asset' && m.platform === platform && shots[m.slot]?.source === 'upload')
    .sort((a, b) => a.slot - b.slot)
}

export function remakeInputKey(draft, platform, renderTitle = draft.remake?.[platform]?.production?.renderTitle ?? draft.title) {
  const plan = draft.plans?.[platform]
  if (!plan?.final) return ''
  const { shots, seconds, keep, swap, note } = plan
  return fingerprint([referenceKey(draft.refs?.[platform]), renderTitle, seconds, keep, swap, note, shots,
    lookKey(draft.looks?.[platform]), remakeAssets(draft, platform).map(m => [m.slot, m.sha256 || m.path]), remakeAudio(draft, platform).map(a => [a.role, a.file, a.at])])
}

/** Narration and backing track of a remake (files other plugins made, kept by path), in a stable order. */
export function remakeAudio(draft, platform) {
  const audio = draft.remake?.[platform]?.audio || {}
  const keys = new Set(videoAudioSources(draft, platform).map(item => item.key))
  return ['narration', 'bgm'].filter(role => audio[role]?.file &&
    (role === 'narration' ? narrationUsable(draft, platform) : !audio[role].stale) &&
    (!audio[role].sourceKey || keys.has(audio[role].sourceKey)))
    .map(role => ({ role, ...audio[role] }))
}

export function materialKeys(draft, platform) {
  const assets = new Map(remakeAssets(draft, platform).map(m => [m.slot, m.sha256 || m.path]))
  return (draft.plans?.[platform]?.shots || []).map((shot, i) => {
    if (shot.source === 'upload') return fingerprint(['upload', assets.get(i)])
    if (shot.source === 'image' || shot.source === 'video') {
      return fingerprint([shot.source, shot.prompt, shot.mine, shot.time, lookKey(draft.looks?.[platform])])
    }
    return ''
  })
}

export async function readProjectJson(project, file, maxBytes = 256 * 1024) {
  return JSON.parse(await readProjectText(project, file, maxBytes))
}

export async function readProjectText(project, file, maxBytes = 256 * 1024) {
  const root = await realpath(project)
  const path = await realpath(resolve(root, file))
  const pathFromRoot = relative(root, path)
  if (!pathFromRoot || pathFromRoot === '..' || pathFromRoot.startsWith(`..${sep}`) || isAbsolute(pathFromRoot)) {
    throw new Error('Hypit 写回的文件不在当前项目中。')
  }
  const info = await stat(path)
  if (!info.isFile() || info.size > maxBytes) throw new Error('Hypit 写回的文件格式或大小不符合要求。')
  return readFile(path, 'utf8')
}

const boundedText = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : ''

export function parseRemakeEvidence(raw, ref) {
  const analysis = boundedText(raw.analysis, 10000)
  const treatment = boundedText(raw.treatment, 10000)
  const events = Array.isArray(raw.timeline) ? raw.timeline : []
  if (!analysis || !treatment || events.length !== ref.shots.length) {
    throw new Error('请让 Hypit 补齐原片分析、逐镜时间线和新片方案。')
  }
  const timeline = events.map((event, i) => {
    const { start, end } = ref.shots[i]
    const visual = boundedText(event?.visual, 360)
    const purpose = boundedText(event?.purpose, 240)
    if (event?.ref !== i || !visual || !purpose) throw new Error(`时间线缺少第 ${i + 1} 镜的画面或作用。`)
    const context = [['出字', event.text], ['动作与剪切', event.motion], ['声音', event.audio]]
      .map(([label, text]) => [label, boundedText(text, 180)]).filter(([, text]) => text)
      .map(([label, text]) => `${label} · ${text}`)
    return [`### 第 ${i + 1} 镜 · ${start.toFixed(2)}–${end.toFixed(2)} 秒`, visual, ...context, `作用 · ${purpose}`].join('\n')
  }).join('\n\n')
  return { ready: true, analysis, timeline, treatment }
}

/** The current draft's saved shot plan alongside the original evidence for that same request. */
export async function remakeReview(draft, platform, job) {
  const ref = draft.refs?.[platform]
  const plan = draft.plans?.[platform]
  if (!ref?.video || !ref.shots?.length || !plan?.shots?.length || referencePlanError(plan, ref)) return null
  const raw = job.manifest && await readProjectJson(job.project, job.manifest).catch(() => null)
  const timeline = raw?.requestId === job.requestId && Array.isArray(raw.timeline) ? raw.timeline : []
  const assets = (draft.media || []).filter(item => item.platform === platform && item.role === 'asset' && item.path)
  const bySlot = new Map(assets.map(item => [item.slot, item]))
  const missing = new Set(planNeeds(plan, assets).missing.map(shot => shot.i))
  return { originalDuration: referenceTime(ref.duration), plannedDuration: plan.seconds > 0 ? referenceTime(plan.seconds) : '', shots: plan.shots.map((shot, index) => {
    const original = ref.shots[shot.ref]
    const event = timeline[shot.ref]?.ref === shot.ref ? timeline[shot.ref] : null
    const asset = bySlot.get(index)
    return {
      number: index + 1, time: `${referenceTime(original.start)}–${referenceTime(original.end)}`, plannedTime: shot.time || '',
      frame: original.path, original: boundedText(event?.visual, 360) || shot.theirs,
      purpose: boundedText(event?.purpose, 240), picture: shot.mine, line: shot.line,
      source: SHOT_SOURCES[shot.source]?.label || '', material: asset?.label || asset?.source || shot.asset,
      status: missing.has(index) ? '待补素材' : asset ? '已关联素材' : ['image', 'video'].includes(shot.source) ? '待生成' : '',
    }
  }) }
}
