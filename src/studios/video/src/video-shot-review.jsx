import React, { useState } from 'react'

export function VideoShotReview({ review, suggest }) {
  const [expanded, setExpanded] = useState(false)
  const shots = review?.shots || []
  return <div className="wb-receipt vw-plan-card">
    <div className="vw-plan-heading">
      <b role="status">{shots.length ? '逐镜方案已写好' : '等待逐镜方案写回'}</b>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>逐镜方案</button>
    </div>
    {expanded && <div className="vw-plan-details">
      {!shots.length && <p role="status">方案写回后会显示在这里。</p>}
      {(review?.originalDuration || review?.plannedDuration) && <div className="vw-plan-times">
        {review.originalDuration && <span>原片 {review.originalDuration}</span>}
        {review.plannedDuration && <span>新片 {review.plannedDuration}</span>}
      </div>}
      {!!shots.length && <ol className="vw-plan-list" aria-label="逐镜方案">
        {shots.map(shot => {
          const file = typeof shot.thumbnail === 'string' && shot.thumbnail.startsWith('/') && !shot.thumbnail.startsWith('//') ? shot.thumbnail : ''
          const frame = file ? new URL('api/media-desk/original?path='+encodeURIComponent(file), document.baseURI).href : ''
          const original = frame || shot.original || shot.originalTime
          return <li key={shot.number}>
            <header>{suggest
              ? <button type="button" aria-label={'在对话中修改第 '+shot.number+' 镜'} onClick={() => suggest(shot.prompt)}>第 {shot.number} 镜</button>
              : <b>第 {shot.number} 镜</b>}</header>
            <div className="vw-plan-compare" data-has-original={Boolean(original)}>
              {original && <section aria-label="原片" className="vw-plan-original">
                {frame && <img src={frame} alt={'原片第 '+shot.number+' 镜'} loading="lazy" decoding="async" />}
                <div><strong>原片</strong> <time>{shot.originalTime}</time>{shot.original && <p>{shot.original}</p>}</div>
              </section>}
              <section aria-label="新片">
                <strong>新片</strong> <time>{shot.plannedTime}</time>
                {shot.picture && <p>{shot.picture}</p>}
                {shot.line && <p><small>口播</small> {shot.line}</p>}
                {[shot.source,shot.material,shot.status].some(Boolean) && <small>{[shot.source,shot.material,shot.status].filter(Boolean).join(' · ')}</small>}
              </section>
            </div>
          </li>
        })}
      </ol>}
    </div>}
  </div>
}
