/**
 * 旁白与台词版本绑定：一段旁白记下它是从哪一版台词念出来的内容指纹。
 *
 * 绑定存的是「要念出来的那几行字」的指纹，不是版本时间。改稿后指纹变了，
 * 旁白就标成「文案已更新，待重新配音」；把稿子撤回、或改回原来那几行，
 * 指纹又对上了，同一段旁白重新有效，不必重配。旧的旁白一直留在历史里。
 *
 * 声音工作台读稿时按同一套规则取行、同一个算法算指纹（sha256(JSON(lines))），
 * 所以它记下的 linesHash 可以直接当绑定用；旧版声音工作台没带绑定，
 * 由这里按采用时的当前台词补记。
 */
import { createHash } from 'node:crypto'
import { bodyKey, versionMark } from './flow.js'

const fingerprint = (lines) => createHash('sha256').update(JSON.stringify(lines)).digest('hex')
const shotLines = (shots) => (shots || []).map((shot) => shot.line).filter(Boolean)

/**
 * 要念出来的几行：复刻方案有台词就用方案的，否则用视频版当前这一版的台词。
 * 与声音工作台 linesOf 的取行顺序一致，两边的指纹才能对上。
 */
export function narrationLines(draft, platform) {
  const plan = draft?.plans?.[platform]
  if (draft?.kinds?.[platform]?.way !== 'talk' && plan?.shots?.some((shot) => shot.line)) {
    return shotLines(plan.shots)
  }
  const key = bodyKey(platform, 'video')
  const versions = draft?.versions?.[key] || []
  const version = versions[draft?.current?.[key] ?? versions.length - 1]
  return shotLines(version?.body?.shots)
}

/** 当前台词的绑定：指纹、行数、字数、来自方案还是第几版；没有台词就没有绑定。 */
export function narrationScript(draft, platform) {
  const lines = narrationLines(draft, platform)
  if (!lines.length) return null
  const plan = draft?.plans?.[platform]
  const fromPlan = draft?.kinds?.[platform]?.way !== 'talk' && Boolean(plan?.shots?.some((shot) => shot.line))
  const key = bodyKey(platform, 'video')
  const version = fromPlan ? null : draft?.versions?.[key]?.[draft?.current?.[key]]
  return {
    fingerprint: fingerprint(lines),
    lines: lines.length,
    words: [...lines.join('').replace(/\s/g, '')].length,
    from: fromPlan ? 'plan' : 'version',
    ...(fromPlan ? { planAt: String(plan?.at || '') } : version ? { version: versionMark(version) } : {}),
  }
}

// The plan's general timestamp also changes for camera edits and repeated confirmations.
// Remember which written copy was current when the spoken plan last changed.
export function planVoiceBasis(draft, platform, plan, at, previous) {
  const versions = draft.versions?.[bodyKey(platform, 'video')] || []
  const selected = versions[draft.current?.[bodyKey(platform, 'video')] ?? versions.length - 1]
  const text = shots => shotLines(shots).join('')
  if (previous && text(previous.shots) === text(plan.shots)) {
    if (previous.voiceBasis) return previous.voiceBasis
    const before = versions.findLast(v => Date.parse(v.at) <= Date.parse(previous.at))
    return { at: previous.at, copy: before ? fingerprint(text(before.body?.shots)) : null }
  }
  return { at, copy: fingerprint(text(selected?.body?.shots)) }
}

export function deliveryNarrationScript(draft, platform) {
  const production = narrationScript(draft, platform)
  if (production?.from !== 'plan') return production
  const key = bodyKey(platform, 'video')
  const versions = draft.versions?.[key] || []
  const version = versions[draft.current?.[key] ?? versions.length - 1]
  const plan = draft.plans[platform]
  const basis = plan.voiceBasis || planVoiceBasis(draft, platform, plan, plan.at, plan)
  if (!basis.copy || !(Date.parse(version?.at) >= Date.parse(basis.at))) return production
  const lines = shotLines(version.body?.shots)
  if (!lines.length || fingerprint(lines.join('')) === basis.copy) return production
  return { from: 'version', version: versionMark(version), fingerprint: fingerprint(lines),
    lines: lines.length, words: [...lines.join('').replace(/\s/g, '')].length }
}

/** 声音工作台带来的绑定：只收指纹和几个说明字段，不把整段台词再存一份。 */
export function cleanScriptBinding(script) {
  if (!script || typeof script !== 'object') return null
  const value = typeof script.fingerprint === 'string' ? script.fingerprint.trim() : ''
  if (!/^[a-f0-9]{64}$/i.test(value)) return null
  const lines = Number(script.lines)
  const words = Number(script.words)
  return {
    fingerprint: value,
    ...(Number.isFinite(lines) && lines > 0 ? { lines: Math.round(lines) } : {}),
    ...(Number.isFinite(words) && words > 0 ? { words: Math.round(words) } : {}),
    ...(script.from === 'plan' || script.from === 'version' ? { from: script.from } : {}),
    ...(typeof script.version === 'string' && script.version ? { version: script.version.slice(0, 80) } : {}),
  }
}

/** 这一段旁白是不是还对得上现在的台词：绑定了就比指纹，老数据没绑定只能认旧标记。 */
export function narrationStale(entry, script) {
  const bound = cleanScriptBinding(entry?.script)
  if (bound) return bound.fingerprint !== (script?.fingerprint || '')
  return Boolean(entry?.stale)
}

function staleForDraft(draft, platform) {
  const script = narrationScript(draft, platform)
  const matchingVersions = new Set()
  if (script?.from === 'plan') {
    // A remake may redistribute the saved narration across shots without changing a single character.
    // The original version's line hash still proves what the selected recording actually says.
    const text = narrationLines(draft, platform).join('')
    for (const version of draft.versions?.[bodyKey(platform, 'video')] || []) {
      const lines = shotLines(version?.body?.shots)
      if (lines.join('') === text) matchingVersions.add(fingerprint(lines))
    }
  }
  return (entry) => narrationStale(entry, script) && !matchingVersions.has(cleanScriptBinding(entry?.script)?.fingerprint)
}

export function narrationUsable(draft, platform) {
  const audio = draft?.remake?.[platform]?.audio
  return Boolean(audio?.narration?.file && !audio.noNarration && !staleForDraft(draft, platform)(audio.narration))
}

/**
 * 按当前台词重算这一篇的旁白：对得上的有效，改过的标记待重新配音。
 * 只动旁白条目上的 stale 标记，文件和旧版本一条都不删。
 */
export function syncNarration(draft, platform) {
  const audio = draft?.remake?.[platform]?.audio
  if (!audio || typeof audio !== 'object') return
  const isStale = staleForDraft(draft, platform)
  const entries = [audio.narration, ...(Array.isArray(audio.narrations) ? audio.narrations : [])]
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || !entry.file) continue
    if (isStale(entry)) entry.stale = true
    else delete entry.stale
  }
}

/**
 * 读给页面的一份：每个平台的旁白状态都按指纹重算，不依赖旧数据里留下的标记。
 * 返回浅拷贝，原状态不动。
 */
export function narrationView(draft) {
  if (!draft?.remake || typeof draft.remake !== 'object') return draft
  const remake = { ...draft.remake }
  for (const [platform, job] of Object.entries(draft.remake)) {
    if (!job?.audio || typeof job.audio !== 'object') continue
    const audio = { ...job.audio }
    if (audio.narration && typeof audio.narration === 'object') audio.narration = { ...audio.narration }
    if (Array.isArray(audio.narrations)) audio.narrations = audio.narrations.map((item) => (item && typeof item === 'object' ? { ...item } : item))
    remake[platform] = { ...job, audio }
    syncNarration({ ...draft, remake }, platform)
  }
  return { ...draft, remake }
}
