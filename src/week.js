import { resultVersions } from './result-model.js'

import { FORMS, kindOf } from './flow.js'

const formName = (draft, platform) => FORMS[kindOf(draft, platform).form] || '作品'
const dayOf = date => new Date(date.getFullYear(), date.getMonth(), date.getDate())
const dayNumber = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
const time = date => date.toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit', hour12:false})
const sameWork = (slot, work, draft) => slot.platform === work.platform &&
  (work.draftId ? slot.draftId === work.draftId : [slot.title, draft?.title].includes(work.title))

export function thisWeek(state, now = new Date()) {
  const today = dayOf(now)
  const monday = dayOf(now)
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7)
  const days = Array.from({length:7}, (_, i) => {
    const date = new Date(monday); date.setDate(date.getDate() + i)
    return {day:dayNumber(date), label:'一二三四五六日'[i] + ' ' + date.getDate(), today:+date === +today, slots:[]}
  })
  const films = [], due = [], reviews = [], running = []
  const drafts = (state.drafts || []).filter(d => !['study','desk'].includes(d.kind))
  for (const d of drafts) {
    const title = '《' + d.title + '》'
    for (const v of resultVersions(d).filter(v => v.form === 'video')) {
      const stage = d.remake?.[v.platform]?.production?.stage
      if (stage === 'review' || (v.filmVersion && stage !== 'accepted' && !v.final)) {
        films.push({type:'film', text:title+'成片好了', note:['视频',v.film?.duration && Math.floor(v.film.duration/60)+':'+String(Math.floor(v.film.duration%60)).padStart(2,'0'),'看一眼，没问题就定稿'].filter(Boolean).join(' · '), action:'去看', draftId:d.id, platform:v.platform, prompt:'看一下'+title+'的成片'})
      }
    }
    const making = d.making
    if (making && !making.error && making.done < making.total) {
      running.push({type:'image', text:title+'出图 '+making.done+' / '+making.total, note:'在生图工作台后台跑，好了会说', done:making.done, total:making.total})
    }
    for (const [platform, job] of Object.entries(d.remake || {})) {
      const phase = job.production?.stage
      if (['preparing','building'].includes(phase))
        running.push({type:'video', text:title+(phase === 'building' ? '正在制作' : '正在准备报价'), note:'视频工作台'})
    }
    // 声音工作台配旁白时写在这篇稿子上（__dshMediaDeskHost.voiceProgress）；配完或失败就清掉。
    if (d.voice?.state === 'running')
      running.push({type:'voice', text:title+'配音中…', note:[formName(d,d.voice.platform), d.voice.label, '声音工作台'].filter(Boolean).join(' · ')})
  }
  for (const slot of [...(state.schedule || [])].sort((a,b) => String(a.at).localeCompare(String(b.at)))) {
    const date = new Date(slot.at), draft = drafts.find(d => d.id === slot.draftId)
    const day = days.find(d => d.day === dayNumber(date))
    day?.slots.push({title:slot.shortTitle || slot.title, time:slot.status === 'published' || (date.getHours() === 0 && date.getMinutes() === 0) ? '' : time(date), published:slot.status === 'published'})
    const title = '《'+slot.title+'》'
    if (slot.status === 'planned' && day?.today)
      due.push({type:'calendar', text:title+'今天 '+time(date)+' 发'+formName(draft,slot.platform), note: draft?.packages?.some(pack => pack.platform === slot.platform && pack.directory) ? '只提醒，不代发 · 发布包已经导好' : '只提醒，不代发', action:'打开发布包', prompt:'查看'+title+'的'+formName(draft,slot.platform)+'发布包'})
    if (slot.status !== 'published') continue
    const age = dayNumber(now) - dayNumber(new Date(slot.publishedAt || slot.at))
    if (age >= 3 && !(state.works || []).some(w => sameWork(slot,w,draft) && [w.views,w.likes,w.comments,w.collects,w.shares].some(Number.isFinite)))
      reviews.push({type:'review', text:title+'发了 '+age+' 天', note:'贴一下数据，我来复盘', action:'贴数据', prompt:'为'+title+'录入'+formName(draft,slot.platform)+'复盘数据：'})
  }
  return {date:`${now.getMonth()+1} 月 ${now.getDate()} 日 周${'日一二三四五六'[now.getDay()]}`, waiting:[...films,...due,...reviews], running,
    ideas:(state.ideas || []).filter(i => i.status === 'open').map(i => ({id:i.id,title:i.text})),
    days:days.some(day => day.slots.length) ? days : []}
}
