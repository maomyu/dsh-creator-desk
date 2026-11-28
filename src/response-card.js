import { cardText, isRead } from './shell/card-policy.js'
import { PLATFORMS as platforms } from './platforms.js'
import { DEFAULT_FORM, FORMS } from './flow.js'
const titles = {
  desk_draft: '稿件已更新', desk_write: '文案已保存', desk_origin: '原素材',
  desk_look: '画风已更新', desk_pictures: '配图已提交', desk_export: '发布包已导出',
  desk_breakdown: '拆解已保存', desk_topic: '选题卡已保存', desk_schedule: '排期已添加',
  desk_study: '拆解已保存', desk_week: '本周已更新',
}

export function savedCopySummary(result, args) {
  const form = result.form || args.form || DEFAULT_FORM[result.platform || args.platform]
  return [FORMS[form], result.pages > 0 ? `${result.pages} 页` : '', result.version > 0 ? `第 ${result.version} 版` : ''].filter(Boolean).join(' · ')
}

export function withResponseCard(name, args, result) {
  if (!titles[name] || !result || Array.isArray(result) || typeof result !== 'object') return result
  if (result.error || isRead(name,args) || result.pending || result.started === false || result.cached || result.available === false) return result
  let title = titles[name]
  let summary = ''
  let details
  switch (name) {
    case 'desk_draft':
      title = result.created ? '新稿已建立' : result.drafts ? '已查找稿件' : args.op === 'get' ? '已打开稿件' : title
      summary = result.drafts ? `${result.drafts.length} 篇` : result.title || ''
      break
    case 'desk_write':
      summary = savedCopySummary(result, args)
      break
    case 'desk_origin':
      if (result.role === 'film') {
        title = '成片已回到成稿'
        summary = result.version > 0 ? `第 ${result.version} 版` : ''
      } else if (result.available && result.kind === 'video') {
        title = '取到原片'
        const seconds = Math.floor(result.duration)
        const clock = Number.isFinite(seconds) ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') : ''
        const narration = result.narration?.status === 'ready' ? '旁白已识别' : ''
        summary = [clock, result.count ? result.count + ' 镜' : '', narration].filter(Boolean).join(' · ')
      } else {
        title = result.pending ? '还在获取原素材' : result.available === false || result.url === '' && args.op === 'refresh' ? '未取得原素材' : '原素材已就绪'
        summary = result.available === false && !result.pending ? (result.kind === 'images' ? '请把原图拖进对话。' : '请把原片拖进对话。') : ''
      }
      if (Array.isArray(result.frames)) details = { thumbs: result.frames.map(frame => frame.path).filter(Boolean).slice(0, 3) }
      break
    case 'desk_look':
      title = args.op === 'styles' ? '已查看风格库' : result.confirmed ? '画风已确认' : title
      summary = result.using || result.look?.title || ''
      break
    case 'desk_pictures':
      title = result.started === false ? '配图已齐' : title
      summary = result.slots?.length ? `${result.slots.length} 张在后台生成` : ''
      break
    case 'desk_export':
      title = args.op === 'wechat' ? '已保存到公众号草稿' : args.op === 'theme' ? '公众号排版已更新' : title
      summary = result.missing?.length ? `草稿包 · 待补 ${result.missing.join('、')}` : platforms[result.platform] || result.label || ''
      break
    case 'desk_breakdown':
      title = args.op === 'read' ? '已读样本资料' : args.op === 'transcript' ? '已取得逐字稿' : title
      break
    case 'desk_topic':
      summary = result.title || ''
      break
    case 'desk_schedule':
      summary = result.at || ''
      break
    case 'desk_study':
      title = args.op === 'read' ? '已读样本资料' : args.op === 'transcript' ? '已取得逐字稿' : String(args.op || '').startsWith('from_') ? '选题卡已保存' : title
      summary = result.title || ''
      break
    case 'desk_week':
      title = ({ list: '已查看选题箱', add: '选题已记下', schedule: '排期已添加', unschedule: '已取消排期', published: '已记成发布', works: '已查看作品数据', add_work: '作品数据已录入', rule: '规则已记下' })[args.op] || title
      summary = result.at || result.text || ''
      break
  }
  const target = result.show?.id || result.draftId || result.id || args.draftId
  return { ...result, card: { title, summary: cardText(summary, args, result), ...details },
    ...(target && { statusKey: [target, result.platform || args.platform || '', result.show?.part || name].join(':') }) }
}
