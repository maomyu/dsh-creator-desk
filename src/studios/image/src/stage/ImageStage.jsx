import React, { useState } from 'react'
import { ResultTabs } from '../../../ResultTabs.jsx'
import { roundAction } from '../reuse.js'
import { formatWhen, roundStatus, toSource } from './image-model.js'

const views = [['assets', '成果'], ['tasks', '任务'], ['source', '原帖']]
const statuses = { running:'生成中', review:'待核对', failed:'失败', ok:'已完成' }

function TaskSheet({ session, actions }) {
  const [filter, setFilter] = useState('')
  const all = [...(session.generations || [])].reverse()
  const categories = Object.keys(statuses).filter(k => all.some(g => roundStatus(g) === k))
  const selected = categories.includes(filter) ? filter : ''
  const rows = selected ? all.filter(g => roundStatus(g) === selected) : all
  return <section className="rs-panel" aria-label="任务"><h3>任务记录</h3>
    {categories.length > 1 && <div className="iw-task-filters" aria-label="按任务状态筛选">
      {['', ...categories].map(key => <button type="button" key={key} aria-pressed={key === selected}
        onClick={() => setFilter(key)}>{statuses[key] || '全部'}</button>)}</div>}
    {!rows.length && <p>这段对话还没有生图任务。</p>}
    {rows.map(g => {
      const status = roundStatus(g), action = roundAction(g), task = {id:g.id, roundId:g.id, roundLabel:g.userText}
      return <article key={g.id} className="rs-track" data-testid={'task-' + g.id}>
        <small>{statuses[status]}{g.createdAt ? ' · ' + formatWhen(g.createdAt) : ''}</small>
        <p>{g.userText || g.expandedPrompt || g.providerProduct || '生图任务'}</p>
        {g.error && <p>{g.error}</p>}
        {g.taskId && <details><summary>原任务</summary><code>{g.taskId}</code></details>}
        {g.assets?.length > 0 && <span><button type="button" className="rs-action" onClick={() => actions.onOpenTask(task)}>查看成果</button></span>}
        {(status === 'failed' || status === 'review') && <span><button type="button" className="rs-action" title={action.title} onClick={() => actions.onRetryTask(task)}>
          {action.label === '复用' ? '复用描述' : action.label}</button></span>}
      </article>
    })}
  </section>
}

function SourceSheet({ session, refs, actions }) {
  const source = session.source?.url ? session.source : toSource(session.generations)
  const href = /^https?:\/\//i.test(source?.url || '') ? source.url : ''
  return <section className="rs-panel" aria-label="原帖"><h3>原帖与要求</h3>
    {source?.note && <p className="iw-origin-text">{source.note}</p>}
    {href && <p><a className="rs-action" href={href} target="_blank" rel="noreferrer">打开原帖</a></p>}
    {!href && !source?.note && <p>这段对话还没有登记原帖。</p>}
    {refs.length > 0 && <div className="iw-origin-refs">{refs.map(ref => <img key={ref.id} src={ref.url} alt={ref.name || ref.label || '参考图'} />)}</div>}
    <div className="iw-origin-actions">
      <button type="button" className="rs-action" onClick={actions.onComposeSource}>在对话里登记原帖</button>
      {href && <button type="button" className="rs-action" onClick={() => actions.onUseSource(href, source.note || '')}>照着这份出一组</button>}
      <button type="button" className="rs-action" onClick={actions.onPickReference}>添加参考图</button>
    </div>
  </section>
}

export function ImageStage({ session, refs, tab, onTab, actions, assets }) {
  return <div className="stage-scope iw-canvas rs-view" data-wb="image">
    <ResultTabs label="图片成果视图" items={views} active={tab} onChange={onTab} testPrefix="image-tab-"/>
    {tab === 'assets' && assets}
    {tab === 'tasks' && <TaskSheet key={session.id} session={session} actions={actions}/>}
    {tab === 'source' && <SourceSheet session={session} refs={refs} actions={actions}/>}
  </div>
}
export default ImageStage
