/**
 * Receipts for the radar's tools (照 dsh-creator-desk/src/response-card.js): a write gets a card in
 * the conversation, a read gets none. The card's show part is a part of the evidence board.
 */
import { cardText, isRead } from '../shell/card-policy.js'

const PLATFORM = { douyin: '抖音', xiaohongshu: '小红书', wechat: '公众号' }
const OP = { status: '看证据板', read: '读样本资料', export: '导出资料库', handoff: '交给自媒体工作台' }

/** What the tool call itself is called in the conversation: short, about the work, never the raw id. */
export function callTitle(name, args = {}) {
  const a = args && typeof args === 'object' ? args : {}
  if (name === 'radar_collect') {
    const where = PLATFORM[a.platform] || '平台'
    const what = a.kind === 'detail' ? '一条详情' : a.url && !a.keyword ? '链接' : a.keyword ? '「' + String(a.keyword).slice(0, 16) + '」' : ''
    const suffix = what ? (what.startsWith('「') ? what : ' ' + what) : ''
    return '取数 · ' + where + suffix
  }
  if (name === 'radar_library') return OP[a.op] || '查资料库'
  if (name === 'radar_save') return a.kind === 'account' ? '存对标账号' : '存调研报告'
  return '爆款雷达'
}

export function withRadarCard(name, args = {}, result) {
  if (!result || Array.isArray(result) || typeof result !== 'object') return result
  if (name === 'radar_library') {
    // Handing rows over is a write: it leaves a card that jumps to the desk. Reading never does.
    // The desk tools that follow carry their own receipts.
    if (args?.op !== 'handoff' || result.error) return result
    const ranks = Array.isArray(args.ranks) ? args.ranks.filter(Number.isInteger) : []
    const topics = args.for === 'topics'
    const summary = cardText([ranks.length ? '第 ' + ranks.join('、') + ' 条' : '', topics ? '去工作台出选题' : '去工作台拆解'].filter(Boolean).join(' · '), args, result)
    return { ...result, card: { title: '已交给自媒体工作台', summary },
      ...(result.draftId && { show: { kind: 'desk', id: result.draftId, part: topics ? 'inbox' : 'breakdown' } }) }
  }
  if (name !== 'radar_collect' && name !== 'radar_save') return result
  if (isRead(name, args)) return result
  if (result.error) {
    const code = result.error.code
    if (name === 'radar_collect' && (code === 'BUDGET_REACHED' || code === 'BUDGET_NOT_CONFIRMED')) {
      return { ...result, card: { title: '额度不够，没有取数', summary: cardText(result.error.message, args) } }
    }
    return result
  }
  if (name === 'radar_collect') {
    const n = result.total ?? result.count ?? 0
    const where = PLATFORM[result.platform] || PLATFORM[args.platform] || ''
    const what = result.kind === 'detail' ? (result.items?.[0]?.title ? '收进 1 条：' + String(result.items[0].title).slice(0, 24) : '收进 1 条') : `${where}「${String(args.keyword || '').slice(0, 16)}」${n} 条`
    const hot = (result.items || []).filter((x) => x.heat?.tags?.includes('超常')).length
    const s = result.study
    const summary = [what, hot ? `${hot} 条超常` : '', result.cached ? '用的已有快照，没花额度' : s ? `已用 ${s.used} / ${s.budget} 次` : ''].filter(Boolean).join(' · ')
    const title = s ? `${s.samples} 条样本` : result.kind === 'detail' ? '收进 1 条样本' : `${n} 条样本`
    return { ...result, card: { title, summary: cardText(summary, args, result) },
      ...(s && { statusKey: s.id + ':samples', show: { kind: 'study', id: s.id, part: 'samples' } }) }
  }
  // radar_save
  const account = args.kind === 'account'
  const title = account ? '对标账号已保存' : '调研报告已保存'
  const summary = account ? (result.account?.name ? '@' + result.account.name : result.title || '') : result.title || ''
  const studyId = args.studyId || result.studyId
  return { ...result, card: { title: result.duplicate ? title.replace('已保存', '已在资料库') : title, summary: cardText(summary, args, result) },
    ...(studyId && { statusKey: studyId + ':' + (account ? 'accounts' : 'report'), show: { kind: 'study', id: studyId, part: account ? 'accounts' : 'samples' } }) }
}
