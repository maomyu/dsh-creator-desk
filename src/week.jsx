import React from 'react'
import { Welcome } from './shell/pieces.jsx'

export function DraftWelcome({ inProject = false }) {
  return <Welcome accent="desk" className="md-welcome"
    title={inProject ? '这次想怎么继续？' : '想做图文、视频还是长文？'}
    description={inProject ? '可以继续使用这段对话里已保存的素材和成品。' : '告诉我你的选题。图片和视频可以直接拖进对话。'} suggestions={[]} />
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


