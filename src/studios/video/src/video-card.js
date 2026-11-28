import {cardText,isRead} from './shell/card-policy.js'
import {mediaDeskOrNull} from './media-desk.js'
const stages = { idle:'尚未开始', analysing:'正在分析原片', preparing:'正在准备制作文件', prepared:'制作文件已就绪', checked:'检查已通过', quoted:'已取得报价', building:'正在制作', review:'成片待看', accepted:'已采用成片', failed:'制作未完成', 'no-plan':'正在等方案', 'plan-ready':'方案待确认', 'plan-final':'方案已定稿', 'no-original':'等待原片' }

export const quoteConfirmation = '只询价时直接交付报价。用户要制作且尚未决定时，用 ask_user_question 展示本版报价，header 写实际费用和用时，question 写「开始制作？」。费用和素材放在说明或问题前的简短正文。给出「按本次报价开始」和「先不做」两个选项。收到明确的本版确认后才可以开工。没有用时依据就写暂未提供。'
export const quoteReport = '只向用户交付本次报价或说明不可报价的原因。此次询价结束，等待用户再明确提出制作。'

export function videoDecision(id, question, options, detail) {
  return { questions: [{ id, question, options, ...(detail && { detail }), multi_select: false }] }
}

export function quoteDetails(quote) {
  const requests = (quote.items || quote.groups || quote.requests || [])
  const details = Array.isArray(requests) ? requests.slice(0, 12).map(item =>
    [item.label || item.capability, item.count > 0 ? `${item.count} 次` : '', item.rate].filter(Boolean).join(' · ')) : []
  return cardText([quote.summary, ...details, quote.materials].filter(Boolean).join('\n'), quote).slice(0, 2000)
}

export function quoteDecision(quote) {
  if (!quote.canBuild || !quote.quoteId) return null
  const detail = quoteDetails(quote)
  const decision = videoDecision('video-build', '开始制作？', [
    { label: '按本次报价开始', description: detail.replace(/\n/gu, ' · ').slice(0, 420) || '按这版方案和报价提交制作' },
    { label: '先不做', description: '保留这版方案和素材' },
  ], detail)
  decision.questions[0].header = `价格：${quote.needsPayment === false || quote.status === 'free' ? '0 元' : '见本次报价明细'}｜用时：暂未提供`
  return decision
}

/** Wording for a plan that is already on the draft. A gap flag is an image slot that has not been generated. */
export function planCardCopy(draft, platform) {
  const shots = draft?.plans?.[platform]?.shots || []
  if (!shots.length) return null
  const have = new Set((draft.media || []).filter(item => item.role === 'asset' && item.platform === platform && item.path).map(item => item.slot))
  const count = { code: 0, image: 0, video: 0, upload: 0 }
  let missing = 0
  for (const [index, shot] of shots.entries()) {
    count[shot.source] = (count[shot.source] || 0) + 1
    if (shot.gap === true || (shot.source === 'upload' && !have.has(index))) missing += 1
  }
  const summary = [`我的素材 ${count.upload}`, `AI 生图 ${count.image}`, count.video ? `AI 视频 ${count.video}` : '', `代码 ${count.code}`, missing ? `缺 ${missing}` : ''].filter(Boolean).join(' · ')
  return { title: `复刻方案 · ${shots.length} 镜`, summary }
}

export function videoCard(name, args, result) {
  const op = args?.op
  if (isRead(name,args) || result.error || result.canBuild === false || (op === 'quote' && !result.quoteId && !result.jobId)) return result
  const stage = stages[result.stage]
  let title, summary
  if (result.planCopy) { title = result.planCopy.title; summary = result.planCopy.summary }
  else if (result.filledGap) { title = '第 ' + result.shot + ' 镜有了'; summary = 'AI 生图 · 照原片构图' }
  else if (name === 'video_build' && result.reused) { title = '成片 v' + (result.filmVersion || 1) + ' 好了'; summary = result.summary }
  else if (result.error && !result.stage) {
    title = '视频操作未完成'
    summary = result.error.code === 'NOT_FINAL' ? '先确认这版逐镜方案，就可以查询制作费用。' : result.error.message || '请查看处理说明。'
  } else if (name === 'video_quote' || (name === 'video_build' && op === 'quote')) {
    title = result.canBuild ? '制作报价已就绪' : result.stage === 'preparing' ? '正在准备报价' : '当前还不能制作'
    summary = result.summary || stage || '待制作文件就绪后可再查。'
  } else if (name === 'video_build') {
    title = result.started ? '开始制作' : result.accepted ? '已采用成片' : result.preview ? '成片可预览' : '制作进度'
    summary = result.started ? '在后台做，好了在这里说一声' : result.build?.summary || stage || '已更新本版成片。'
  } else if (name === 'video_shot' || (name === 'video_remake' && op === 'shot')) {
    title = '第 '+result.shot+' 镜已更新'
    summary = result.now?.mine || result.now?.line || '其余镜头保持原样。'
  } else if (name === 'video_assets') {
    title = op === 'list' ? '已核对素材' : '素材已更新'
    if (result.narration === 'none') summary = '本版使用画面和字幕，不配旁白。'
    else if (result.bgm === 'none') summary = '成片不混入伴奏。'
    else summary = result.added?.label || (result.gaps?.length ? '还需补 '+result.gaps.length+' 项素材。' : '已核对本版素材。')
  } else {
    title = stage || (op === 'start' ? '原片已交给视频工作台' : op === 'final' ? '方案已定稿' : op === 'followup' ? '已核对原项目' : '已检查视频项目')
    if (op === 'start' && result.jobId) {title='开始分析原片';summary='在后台写逐镜方案，好了在这里说一声。'}
    else if (op === 'start' && result.reference) summary = '原片已收到，正在按原镜头编写方案。'
    else if (op === 'state' && result.shots?.length) summary = result.shots.length+' 镜方案，'+(result.gaps?.length ? '还差 '+result.gaps.length+' 项素材。' : '素材已齐。')
    else summary = result.summary || stage || '已更新当前项目状态。'
  }
  const isQuote = name === 'video_quote' || (name === 'video_build' && op === 'quote')
  const objectId = result.draftId || result.show?.id
  const statusKey = objectId ? [objectId, result.platform, isQuote ? 'quote' : (name === 'video_shot' || (name === 'video_remake' && op === 'shot')) ? 'shot-'+result.shot : name === 'video_assets' ? args.role+'-'+(args.shot || '') : name].join(':') : undefined
  // Local file paths only; the receipt shows them through api/file.
  const thumbs = result.filledGap && result.image ? [result.image] : name === 'video_build' && result.reused && result.poster ? [result.poster] : null
  return { ...result, ...(isQuote && result.canBuild && (args.quoteOnly ? {next:quoteReport} : {next:quoteConfirmation, decision:quoteDecision(result)})), card:{ title, summary:cardText(summary,args,result).slice(0,360), by: result.filledGap ? '生图工作台' : '视频工作台', ...(thumbs && {thumbs}) }, ...(statusKey && {statusKey}) }
}

/** The poster the desk saved next to the film it attached for this job (local path), or ''. */
export async function filmPosterOf(job, desk) {
  const host = desk ?? mediaDeskOrNull()
  if (!job?.draftId || typeof host?.draft !== 'function') return ''
  const draft = await host.draft(job.draftId)
  const film = draft?.videos?.[job.platform + ':clone'] || Object.entries(draft?.videos || {}).find(([key]) => key.startsWith(job.platform + ':'))?.[1]
  return typeof film?.poster === 'string' ? film.poster : ''
}
