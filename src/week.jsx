import React from 'react'
import { BIcon } from './boardui/boardui-icons.jsx'

const NEW_FORMATS = [
  { icon: 'images', title: '图文笔记', desc: '小红书分页文案、统一画风封面与配图' },
  { icon: 'video', title: '口播 / 讲解视频', desc: '口播稿、实录精剪、讲解动画或一比一复刻' },
  { icon: 'file', title: '公众号长文', desc: '深度成稿、正文配图与排版发布包' },
  { icon: 'book', title: '爆款拆解', desc: '贴链接或截图，拆解钩子、节奏与证明结构' },
]

const CONTINUE_FORMATS = [
  { icon: 'sparkles', title: '接着改稿', desc: '顺着当前版本打磨标题、开头与段落衔接' },
  { icon: 'palette', title: '配图 / 封面', desc: '定画风并回填封面与正文成图' },
  { icon: 'waveform', title: '配旁白', desc: '用我的声音或音色库生成旁白音轨' },
  { icon: 'calendar', title: '打包与排期', desc: '整理多平台发布包并安排发布时间' },
]

const NEW_HINTS = ['直接说选题与受众', '拖入参考图或原片', '输入 / 查看可用技能']
const CONTINUE_HINTS = ['继续使用已保存素材', '可加做抖音 / 小红书 / 公众号版本', '输入 / 调出技能']

export function DraftWelcome({ inProject = false }) {
  const cards = inProject ? CONTINUE_FORMATS : NEW_FORMATS
  const hints = inProject ? CONTINUE_HINTS : NEW_HINTS
  return (
    <section className="vw-b-welcome md-welcome" aria-label={inProject ? '继续当前稿件' : '自媒体工作台快速开始'}>
      <h2>{inProject ? '这次想怎么继续？' : '想做图文、视频还是长文？'}</h2>
      <p>{inProject ? '可以继续使用这段对话里已保存的素材和成品。' : '告诉我你的选题。图片和视频可以直接拖进对话。'}</p>
      <div className="vw-b-welcome-grid">
        {cards.map((item) => (
          <div key={item.title} className="vw-b-welcome-card md-welcome-card">
            <span className="md-welcome-ico" aria-hidden="true"><BIcon name={item.icon} size={18} /></span>
            <span>
              <strong>{item.title}</strong>
              <small>{item.desc}</small>
            </span>
          </div>
        ))}
      </div>
      <div className="vw-b-welcome-pills">
        {hints.map((text) => (
          <span key={text} className="md-welcome-pill">{text}</span>
        ))}
      </div>
    </section>
  )
}

export function WeekContent({ week, suggest, openDraft, calendar }) {
  // 宿主给的就是 thisWeek() 的那一份；缺字段时按空的算，不拿演示内容凑。
  const waiting = Array.isArray(week?.waiting) ? week.waiting : []
  const running = Array.isArray(week?.running) ? week.running : []
  const ideas = Array.isArray(week?.ideas) ? week.ideas : []
  const due = waiting.filter((row) => row.type === 'calendar').length
  const reviews = waiting.filter((row) => row.type === 'review').length
  const voice = running.filter((row) => row.type === 'voice').length
  // 出图是后台任务：把每篇的「done / total」加起来，就是这一周的进度。
  const pictures = running.filter((row) => row.type === 'image').reduce((sum, row) => ({ done: sum.done + (Number(row.done) || 0), total: sum.total + (Number(row.total) || 0) }), { done: 0, total: 0 })
  return <article className="md-result md-week-home folio-week" aria-label="本周">
    <header className="folio-page-head"><div><h1>这周</h1><p>{week?.date || ''}</p></div></header>
    <p className="md-week-summary"><span>今天要发 <b>{due}</b> 篇</span>
      {pictures.total > 0 && <span>出图 <b>{pictures.done} / {pictures.total}</b></span>}
      {voice > 0 && <span>配音中 <b>{voice}</b> 个</span>}
      {reviews > 0 && <span><b>{reviews}</b> 篇该贴数据</span>}
    </p>
    {[[waiting,'等你处理'],[running,'进行中']].map(([items,label]) => items.length > 0 && <section key={label}><h2>{label}</h2>
      <div className="folio-tags">{items.map((row,index) => <article className="folio-tag" key={row.text + index}>
        <strong>{row.text}</strong>{row.note && <p>{row.note}</p>}
        {row.prompt && <button type="button" onClick={() => row.draftId && openDraft ? openDraft(row.draftId, {previewPlatform: row.platform}) : suggest(row.prompt)}>{row.action || '打开'}</button>}
      </article>)}</div></section>)}
    {calendar && <section><h2>本周排期</h2>{calendar}</section>}
    {ideas.length > 0 && <section><h2>攒着的选题</h2><div className="folio-topic-slips">{ideas.map(i => <button type="button" key={i.id} onClick={() => suggest('写这篇：'+i.title)}>{i.title}</button>)}</div></section>}
  </article>
}
/** How many things wait this week, for the header status 「N 件事等你」 (prototype STATUS.desk on home). */
export { weekStatus } from './week-status.js'
export const weekCount = (() => {
  let value = 0
  const listeners = new Set()
  return {
    get: () => value,
    set: next => { if (next !== value) { value = next; for (const fn of listeners) fn() } },
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
  }
})()
