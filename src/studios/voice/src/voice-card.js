/**
 * Receipt cards for the voice tools (same shape as 自媒体工作台 src/response-card.js): the shared
 * shell draws `card.title` / `card.summary` / `card.by`; a result that starts background work
 * carries `jobId` and a title beginning with 「开始」, so the shell shows a running row until the
 * finishing notice replaces it.
 */
import { cardText } from './shell/card-policy.js'

const clock = (s) => Number.isFinite(s) && s > 0 ? Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0') : ''
const BY = '声音工作台'
export const publicVoiceText = (value, fallback = '') => String(value || fallback)
  .replace(/https?:\/\/[^\s<>"，。；）]+|\/(?:Users|Volumes|home|private|var|tmp|opt)\/[^\s<>"，。；）]+/gu, '本机或服务资源')

export function withVoiceCard(name, args = {}, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result) || result.error) return result
  const op = args.op
  let title = ''
  let summary = ''
  let details
  if (name === 'voice_narrate') {
    switch (op) {
      case 'voices': {
        const list = result.candidates || []
        title = '候选音色'
        summary = [list.length + ' 个', list.filter((v) => v.preview).length ? list.filter((v) => v.preview).length + ' 个可试听' : ''].filter(Boolean).join(' · ')
        break
      }
      case 'quote':
        title = '配音报价'
        summary = [result.segments ? result.segments + ' 段' : '', result.characters ? result.characters + ' 字' : '', result.voice].filter(Boolean).join(' · ')
        break
      case 'start':
      case 'redo':
        title = op === 'redo' ? '开始重读' : '开始配旁白'
        summary = [result.jobs ? result.jobs + ' 段' : '', result.voice].filter(Boolean).join(' · ')
        break
      case 'preview':
        title = result.preview ? '试听已就绪' : '开始做试听'
        summary = result.label || ''
        break
      case 'adopt':
        title = '已改用这一版'
        summary = result.label || ''
        break
      case 'edit':
        title = '已更新旁白'
        break
      case 'state':
        if (result.done) {
          title = '旁白 ' + clock(result.seconds)
          summary = [result.segments?.length ? result.segments.length + ' 段' : '', result.version ? '第 ' + result.version + ' 版' : '', result.placed ? '已放回稿子' : ''].filter(Boolean).join(' · ')
        } else {
          title = '配音进度'
          const total = result.segments?.length || 0
          const done = (result.segments || []).filter((s) => s.status === 'succeeded').length
          summary = total ? done + ' / ' + total + ' 段' : ''
        }
        break
    }
  } else if (name === 'voice_separate') {
    switch (op) {
      case 'start':
        title = result.status === 'running' ? '开始分离人声' : '分离人声'
        summary = result.status === 'running' ? '在本机后台分离' : statusText(result)
        break
      case 'import':
        title = '已导入人声'
        summary = clock(result.seconds)
        break
      case 'cancel':
        title = '已停止分离'
        break
      default:
        title = result.status === 'done' ? '人声和伴奏已分开' : '分离进度'
        summary = result.status === 'done' ? [clock(result.seconds), '人声 · 去人声'].filter(Boolean).join(' · ') : statusText(result)
    }
  } else if (name === 'voice_clone') {
    switch (op) {
      case 'sample': title = '样本已截好'; summary = clock(result.seconds); break
      case 'consent': title = '授权已记下'; break
      case 'create': title = result.state === 'trained' ? '我的声音已建好' : '我的声音在训练'; summary = result.label || ''; break
      case 'import': title = '已导入私有音色'; summary = result.label || ''; break
      case 'state': title = '我的声音'; summary = [result.label, stateText(result.state)].filter(Boolean).join(' · '); break
      case 'list': title = '我的声音'; summary = (result.voices?.length || 0) + ' 个'; break
      case 'ab': title = '对比已做好'; summary = clock(result.seconds); break
    }
  }
  if (!title) return result
  if (result.preview) details = { ...(details || {}) }
  return { ...result, card: { title, summary: cardText(summary, args, result), by: BY, ...details } }
}

export const stateText = (state) => ({ trained: '可以用了', training: '训练中', failed: '训练失败', invalid: '已停用', 'account-changed': '账号已变更' })[state] || (state ? '待核对' : '')
const statusText = (r) => ({ running: '还在分离', cancelling: '正在停止', cancelled: '已取消', failed: '没有分开', interrupted: '中断了' })[r.status] || ''

export function separationReceipt(result) {
  if (result.status === 'done') return withVoiceCard('voice_separate', { op: result.imported ? 'import' : 'state' }, result).card
  const title = { cancelled: '已停止分离', failed: '分离失败', interrupted: '分离已中断' }[result.status]
  return title && { title, summary: publicVoiceText(result.error), by: BY, failed: result.status !== 'cancelled' }
}
