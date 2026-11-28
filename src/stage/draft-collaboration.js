import { ORIGINAL_MEDIA_PATH } from '../local-file.js'

const position = (role, slot) => ({
  narration: '旁白', cover: '封面', page: `第 ${slot + 1} 页`, inline: `正文配图 ${slot + 1}`, asset: `第 ${slot + 1} 镜`, video: '成片', analysis: '逐镜方案', separation: slot === 0 ? '原片分轨' : '录制分轨',
})[role]

export function draftCollaboration(draft, platform, urlFor) {
  const groups = new Map()
  function group(role, slot, agent) {
    const key = role + ':' + slot
    if (!groups.has(key)) groups.set(key, { key, label: position(role, slot), agent, tasks: [] })
    return groups.get(key)
  }
  for (const [field, agent, fallback] of [['voiceDelegations', '声音 Agent', 'narration'], ['imageDelegations', '生图 Agent', 'cover'], ['videoDelegations', '视频 Agent', 'video']]) {
    for (const job of draft[field] || []) {
      if (job.platform !== platform) continue
      const g = group(job.role || fallback, job.slot || 0, agent)
      const state = { pending: job.acceptedAt ? '已接单，正在交付' : '已派单', delivered: '已回填', history: '已存入历史', failed: '交付失败' }[job.status]
      g.tasks.push({ id: job.childId, name: job.name, state, error: job.error, time: job.startedAt })
    }
  }
  function production(row, id, job, name, state) {
    row.tasks.push({ id, name, state, time: Date.parse(job.at) || 0 })
  }
  for (const [id, job] of Object.entries(draft.voiceProduction || {})) {
    if (job.platform === platform) production(group('narration', 0, '声音 Agent'), id, job, '声音工作台',
      job.label || ({ running: '正在配音', failed: '配音失败', done: '配音任务已结束' })[job.state])
  }
  for (const [id, job] of Object.entries(draft.imageProduction || {})) {
    if (job.platform !== platform) continue
    for (const slot of job.slots || []) production(group(job.role, slot, '生图 Agent'), id, job, '生图工作台',
      job.state === 'failed' ? job.error : job.state === 'done' ? '已回填' : `正在配图 · ${job.done} / ${job.total} 张`)
  }
  const remake = draft.remake?.[platform]
  if (remake?.requestId) {
    const shots = draft.plans?.[platform]?.shots?.length || 0
    const state = remake.analysisError ? '分析失败' : draft.previewAnalysisCurrent === false ? '原片已更新' :
      remake.analysis?.ready && shots && draft.previewAnalysisCurrent ? `已写回 ${shots} 镜方案` :
      remake.hypitSessionId ? '已交给视频工作台' : '已提交分析'
    production(group('analysis', 0, '视频工作台'), remake.requestId, remake, '视频工作台', state)
  }
  if (draft.previewStems?.platform === platform) {
    for (const task of draft.previewStems.tasks || []) {
      const slot = task.sourceRole === 'take' ? 1 : 0
      const hasTrack = draft.previewStems.tracks?.some(track => track.sourceRole === task.sourceRole && track.file)
      const state = { running: '正在分轨', queued: '已提交分轨', cancelling: '正在取消', cancelled: '已取消',
        interrupted: '分轨已中断', failed: '分轨失败', done: hasTrack ? '分轨已完成' : '未找到可用分轨' }[task.status]
      group('separation', slot, '声音工作台').tasks.push({ id: task.id, name: '声音工作台', state: state || task.status, error: task.error, time: 0 })
    }
  }
  const making = draft.making
  if (making?.platform === platform) {
    for (const slot of making.slots || []) group(making.role, slot, '生图 Agent').production =
      making.error || `生图工作台正在配图 · ${making.done || 0} / ${making.total} 张`
  }
  if (draft.voice?.platform === platform) group('narration', 0, '声音 Agent').production = '声音工作台正在配音 ' + (draft.voice.label || '')
  const audio = draft.remake?.[platform]?.audio
  const voiceUrl = v => urlFor(v.file, v.deskFile ? ORIGINAL_MEDIA_PATH : undefined)
  const oldAudio = (audio?.narrations || []).filter(v => v.file && v.file !== audio.narration?.file)
  if (oldAudio.length) group('narration', 0, '声音 Agent').history = oldAudio.map(v => ({ src: voiceUrl(v), name: v.label || '旁白', kind: 'audio' }))
  const visiblyCurrent = (role, slot) => draft.media?.find(m => m.platform === platform && m.role === role && m.slot === slot)
  const mediaView = v => ({ src: urlFor(v.path, ORIGINAL_MEDIA_PATH), name: v.source || v.file || '配图',
    kind: v.mime?.startsWith('video/') || /\.(mp4|mov|m4v)$/i.test(v.path) ? 'video' : 'image' })
  for (const [key, versions] of Object.entries(draft.pictureHistory || {})) {
    const [p, role, i] = key.split(':')
    if (p !== platform) continue
    const current = visiblyCurrent(role, Number(i))
    const entries = versions.filter(v => v.path !== current?.path)
    if (entries.length) group(role, Number(i), '生图 Agent').history = entries.map(mediaView)
  }
  for (const g of groups.values()) {
    g.tasks.sort((a, b) => a.time - b.time)
    const [role, i] = g.key.split(':')
    if (role === 'narration' && audio?.narration?.file && !audio.noNarration) g.currentName = audio.narration.label
    if (['cover', 'page', 'inline', 'asset'].includes(role)) {
      const current = visiblyCurrent(role, Number(i))
      if (current) g.current = mediaView(current)
    }
  }
  return Array.from(groups.values())
}
