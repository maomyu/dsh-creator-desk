import React, { useState } from 'react'
import { BIcon } from '../../../../boardui/boardui-icons.jsx'
import { roundAction } from '../reuse.js'
import { formatWhen, roundStatus, toSource } from './image-model.js'

const views = [
  { id: 'assets', label: '成果', icon: 'images' },
  { id: 'tasks', label: '任务', icon: 'list' },
  { id: 'source', label: '原帖', icon: 'file' },
]

const statuses = {
  running: { label: '生成中', tone: 'blue' },
  review: { label: '待核对', tone: 'yellow' },
  failed: { label: '失败', tone: 'rose' },
  ok: { label: '已完成', tone: 'lime' },
}

export function ImageStageTabs({ tab, onTab, assetCount = 0, taskCount = 0, runningCount = 0, hasSource = false }) {
  return (
    <nav className="b-tabs iw-stage-tabs" aria-label="图片成果视图">
      {views.map(item => {
        const active = item.id === tab
        return (
          <button
            key={item.id}
            type="button"
            className={`b-tab${active ? ' is-on' : ''}`}
            aria-pressed={active}
            data-testid={'image-tab-' + item.id}
            onClick={() => onTab(item.id)}
          >
            <BIcon name={item.icon} size={16} className="sm" />
            <span>{item.label}</span>
            {item.id === 'assets' && assetCount > 0 && (
              <span className="iw-tab-badge num">{assetCount}</span>
            )}
            {item.id === 'tasks' && runningCount > 0 && (
              <span className="iw-dot is-warn is-pulse" aria-hidden="true" />
            )}
            {item.id === 'tasks' && runningCount === 0 && taskCount > 0 && (
              <span className="iw-tab-badge num">{taskCount}</span>
            )}
            {item.id === 'source' && hasSource && (
              <span className="iw-dot is-ok" aria-hidden="true" />
            )}
          </button>
        )
      })}
    </nav>
  )
}

function TaskSheet({ session, actions }) {
  const [filter, setFilter] = useState('')
  const all = [...(session.generations || [])].reverse()
  const categories = Object.keys(statuses).filter(k => all.some(g => roundStatus(g) === k))
  const selected = categories.includes(filter) ? filter : ''
  const rows = selected ? all.filter(g => roundStatus(g) === selected) : all
  return (
    <section className="rs-panel iw-sheet-panel" aria-label="任务">
      <header className="iw-sheet-head">
        <div>
          <h3>任务记录</h3>
          <p className="iw-sheet-sub">{all.length ? `共 ${all.length} 条生图与放大记录` : '每次生图、改图与高清放大都会记在这里'}</p>
        </div>
        {categories.length > 1 && (
          <div className="iw-task-filters" aria-label="按任务状态筛选">
            {['', ...categories].map(key => (
              <button
                type="button"
                key={key}
                aria-pressed={key === selected}
                onClick={() => setFilter(key)}
              >
                {statuses[key]?.label || '全部'}
              </button>
            ))}
          </div>
        )}
      </header>
      {!rows.length && (
        <div className="iw-sheet-empty">
          <BIcon name="list" size={20} />
          <p>这段对话还没有生图任务。</p>
        </div>
      )}
      {rows.length > 0 && (
        <div className="iw-task-list">
          {rows.map(g => {
            const status = roundStatus(g)
            const statusMeta = statuses[status] || statuses.ok
            const action = roundAction(g)
            const task = { id: g.id, roundId: g.id, roundLabel: g.userText }
            const count = g.assets?.length || 0
            return (
              <article key={g.id} className="rs-track iw-task-card" data-testid={'task-' + g.id}>
                <div className="iw-task-top">
                  <span className={`b-status ${statusMeta.tone}`}>
                    {status === 'running' && <span className="b-spinner iw-task-spin" aria-hidden="true" />}
                    <span>{statusMeta.label}</span>
                  </span>
                  {count > 0 && <span className="iw-task-meta num">{count} 张成片</span>}
                  {g.createdAt && <small className="iw-task-time num">{formatWhen(g.createdAt)}</small>}
                </div>
                <p className="iw-task-prompt">{g.userText || g.expandedPrompt || g.providerProduct || '生图任务'}</p>
                {g.error && <p className="iw-task-error">{g.error}</p>}
                {g.taskId && (
                  <details className="iw-task-id">
                    <summary>原任务</summary>
                    <code className="mono">{g.taskId}</code>
                  </details>
                )}
                {(count > 0 || status === 'failed' || status === 'review') && (
                  <div className="iw-task-actions">
                    {count > 0 && (
                      <button type="button" className="rs-action b-btn sm secondary" onClick={() => actions.onOpenTask(task)}>
                        <BIcon name="eye" size={14} className="xs" />
                        <span>查看成果</span>
                      </button>
                    )}
                    {(status === 'failed' || status === 'review') && (
                      <button type="button" className="rs-action b-btn sm secondary" title={action.title} onClick={() => actions.onRetryTask(task)}>
                        <BIcon name="refresh" size={14} className="xs" />
                        <span>{action.label === '复用' ? '复用描述' : action.label}</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

function SourceSheet({ session, refs, actions }) {
  const source = session.source?.url ? session.source : toSource(session.generations)
  const href = /^https?:\/\//i.test(source?.url || '') ? source.url : ''
  return (
    <section className="rs-panel iw-sheet-panel" aria-label="原帖">
      <header className="iw-sheet-head">
        <div>
          <h3>原帖与要求</h3>
          <p className="iw-sheet-sub">记录参考原帖链接与画面要求，方便随时对照和延展</p>
        </div>
      </header>
      {(href || source?.note) ? (
        <div className="iw-origin-card">
          {source?.note && <p className="iw-origin-text">{source.note}</p>}
          {href && (
            <div className="iw-origin-link-row">
              <a className="rs-action b-btn sm secondary" href={href} target="_blank" rel="noreferrer">
                <BIcon name="external" size={14} className="xs" />
                <span>打开原帖</span>
              </a>
              <span className="iw-origin-url mono" title={href}>{href}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="iw-sheet-empty">
          <BIcon name="file" size={20} />
          <p>这段对话还没有登记原帖。</p>
        </div>
      )}
      {refs.length > 0 && (
        <div className="iw-origin-refs-wrap">
          <span className="iw-eyebrow">当前参考图 · {refs.length}</span>
          <div className="iw-origin-refs">
            {refs.map(ref => <img key={ref.id} src={ref.url} alt={ref.name || ref.label || '参考图'} width={28} height={36} loading="lazy" decoding="async" />)}
          </div>
        </div>
      )}
      <div className="iw-origin-actions">
        <button type="button" className="rs-action b-btn sm primary" onClick={actions.onComposeSource}>
          <BIcon name="file" size={14} className="xs" />
          <span>在对话里登记原帖</span>
        </button>
        {href && (
          <button type="button" className="rs-action b-btn sm secondary" onClick={() => actions.onUseSource(href, source.note || '')}>
            <BIcon name="sparkles" size={14} className="xs" />
            <span>照着这份出一组</span>
          </button>
        )}
        <button type="button" className="rs-action b-btn sm secondary" onClick={actions.onPickReference}>
          <BIcon name="images" size={14} className="xs" />
          <span>添加参考图</span>
        </button>
      </div>
    </section>
  )
}

export function ImageStage({ session, refs, tab, onTab, actions, assets, showTabs = true }) {
  const generations = session?.generations || []
  const assetCount = generations.reduce((sum, g) => sum + (g.status === 'ok' ? (g.assets?.length || 0) : 0), 0)
  const runningCount = generations.filter(g => roundStatus(g) === 'running').length
  const source = session?.source?.url ? session.source : toSource(generations)
  const hasSource = Boolean(source?.url || source?.note)
  return (
    <div className="stage-scope iw-canvas rs-view" data-wb="image">
      {showTabs && (
        <ImageStageTabs
          tab={tab}
          onTab={onTab}
          assetCount={assetCount}
          taskCount={generations.length}
          runningCount={runningCount}
          hasSource={hasSource}
        />
      )}
      {tab === 'assets' && assets}
      {tab === 'tasks' && <TaskSheet key={session.id} session={session} actions={actions} />}
      {tab === 'source' && <SourceSheet session={session} refs={refs} actions={actions} />}
    </div>
  )
}
export default ImageStage
