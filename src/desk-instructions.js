import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { filmOf, kindOf } from './flow.js'
import { referenceKey, remakeAudio } from './remake-data.js'
import { deliveryNarrationScript, narrationStale } from './narration.js'
import { join } from 'node:path'
import { filmInputDigest } from './presented-films.js'

export const deskRules = readFileSync(new URL('./instructions/creator-desk/AGENTS.md', import.meta.url), 'utf8')
export const rulesDigest = createHash('sha256').update(deskRules).digest('hex')

export async function installDeskRules(folder) {
  await mkdir(folder, { recursive: true })
  const file = join(folder, 'AGENTS.md')
  const temp = join(folder, '.desk-rules-' + randomUUID())
  await writeFile(temp, deskRules, { flag: 'wx', mode: 0o600 })
  try {
    await link(temp, file)
    return 'installed'
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    return await readFile(file, 'utf8') === deskRules ? 'current' : 'custom'
  } finally {
    await unlink(temp)
  }
}

// Build a read-only view. The queue can accept an order before its worker writes the draft.
export async function professionalView(draft, platform, making, logger) {
  if (draft.kind === 'desk' || draft.kind === 'study' || kindOf(draft,platform).form !== 'video') return draft
  async function queueStatus() {
    try { return {pending:await making.video()?.pendingRemakeAnalysis?.(draft.id,platform)} }
    catch (error) {
      logger?.warn('creator-desk: 视频队列暂不可用 (%s)',error.code || error.name)
      return {unavailable:true}
    }
  }
  const [{pending,unavailable}, {stems,tasks}] = await Promise.all([queueStatus(),making.stems(draft,platform)])
  const current = draft.remake?.[platform]
  const replaced = pending && pending.id !== current?.requestId
  let remake = replaced ? { ...draft.remake, [platform]: { ...current, requestId:pending.id,
    hypitSessionId:undefined, analysis:undefined, analysisError:undefined, referenceKey:undefined, at:pending.startedAt } } : draft.remake
  const selected = current?.audio?.narration
  if (selected?.deskFile && selected.script?.from === 'version') {
    const binding = deliveryNarrationScript(draft, platform)
    if (binding?.from === 'version') {
      const audio = { ...current.audio, narration: { ...selected, stale: narrationStale(selected, binding) } }
      remake = { ...remake, [platform]: { ...remake[platform], audio } }
    }
  }
  const fresh = Boolean(current?.referenceKey && current.referenceKey === referenceKey(draft.refs?.[platform]))
  return { ...draft, remake, ...(unavailable && {analysisStatusUnavailable:true}), previewAnalysisCurrent: replaced || Boolean(pending && !current?.analysis?.ready) || fresh,
    previewStems:{ platform, tasks, tracks:stems, background:remakeAudio(draft,platform).find(t=>t.role==='bgm')?.file || '' } }
}

export function draftContext(draft, sessionId) {
  if (draft.kind === 'desk') return '自媒体首页，尚未绑定稿件。写入前需建立或指明目标。'
  if (draft.kind === 'study') return '当前对象是选题拆解，稿件制作须先确认目标。'
  const platform = draft.platform
  const { key } = kindOf(draft, platform)
  const remake = draft.remake?.[platform]
  const audio = remake?.audio
  const film = filmOf(draft, platform)
  const tasks = []
  for (const [field, specialist] of [['voiceDelegations', '声音'], ['imageDelegations', '生图'], ['videoDelegations', '视频']]) {
    const jobs = draft[field] || []
    let count = 0
    for (let i = jobs.length - 1; i >= 0 && count < 3; i--) {
      const job = jobs[i]
      if (job.platform !== platform) continue
      tasks.push({ specialist, task: job.childId, state: job.status, accepted: Boolean(job.acceptedAt),
        role: job.role || (field === 'videoDelegations' ? 'video' : 'narration'), slot: job.slot ?? 0,
        originalSession: job.sessionId === sessionId, input: typeof job.base === 'string' ? createHash('sha256').update(job.base).digest('hex') : undefined, delivery: '已有文件' })
      count++
    }
  }
  for (const [field,specialist] of [['voiceProduction','声音工作台'],['imageProduction','生图工作台']]) {
    const recent = Object.entries(draft[field] || {}).filter(([,job])=>job.platform===platform)
      .sort((a,b)=>(Date.parse(b[1].at)||0)-(Date.parse(a[1].at)||0)).slice(0,3)
    for (const [task,job] of recent) tasks.push({ specialist,task,state:job.state,
      role:job.role || 'narration',slots:job.slots,done:job.done,total:job.total })
  }
  if (draft.previewStems?.platform===platform) {
    for (const job of (draft.previewStems.tasks || []).slice(-3)) tasks.push({specialist:'声音工作台',task:job.id,
      state:job.status,role:'separation',sourceRole:job.sourceRole,
      available:Boolean(draft.previewStems.tracks?.some(track=>track.sourceRole===job.sourceRole && track.file))})
  }
  const state = { draft: draft.id, session: sessionId, platform, version: (draft.current?.[key] ?? -1) + 1,
    ...(draft.analysisStatusUnavailable && {analysisStatusUnavailable:true}),
    tasks, analysis: remake?.requestId && { task: remake.requestId, worker: remake.hypitSessionId,
      ready: Boolean(!draft.analysisStatusUnavailable && remake.analysis?.ready && remake.referenceKey && remake.referenceKey === referenceKey(draft.refs?.[platform])),
      shots: remake.analysis?.ready ? draft.plans?.[platform]?.shots?.length || 0 : 0, error: Boolean(remake.analysisError) },
    narrationRegistered: Boolean(audio?.narration?.file && !audio.noNarration && !audio.narration.stale),
    filmRegistered: Boolean(film?.path), filmVersion:film?.version ?? (film?.path ? 1 : 0), filmWay: kindOf(draft,platform).way, filmInput:filmInputDigest(draft,platform) }
  return '当前稿件记录（每类最近三单）。交付前回查原单；登记的成品须核对文件可用。\n' + JSON.stringify(state)
}
