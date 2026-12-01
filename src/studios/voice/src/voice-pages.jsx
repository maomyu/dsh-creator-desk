/** 音频成果的试听和版本操作。 */
import React, { useState } from 'react'
import { BIcon } from '../../../boardui/boardui-icons.jsx'

export const fileUrl = path => {
  const p = String(path || '')
  if (!p.startsWith('/') || p.startsWith('//')) return ''
  try { return new URL('api/file?path=' + encodeURIComponent(p), document.baseURI).href } catch { return '' }
}
const audioUrl = rel => rel ? new URL(rel, document.baseURI).href : ''
export const clock = s => Number.isFinite(s) && s > 0 ? Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0') : ''

const SEG_STATUS = {
  running: { label: '在配', tone: 'blue', spin: true },
  changed: { label: '改过 · 待重读', tone: 'yellow' },
  failed: { label: '没配成', tone: 'rose' },
  uncertain: { label: '待核对', tone: 'yellow' },
  pending: { label: '待配', tone: 'neutral' },
}

export function Samples({ samples, sourceLink }) {
  return (
    <section className="vo-card vo-page" aria-label="声音样本">
      <div className="vo-card-head">
        <h3>声音样本</h3>
        <span className="b-status neutral num">{samples.length}</span>
      </div>
      <div className="vo-track-list">
        {samples.map((sample, index) => (
          <div key={sample.id} className="vo-track-card" data-media={sample.id}>
            <div className="vo-track-head">
              <div className="vo-track-title">
                <b>样本 {index + 1}</b>
                {clock(sample.seconds) && <span className="vo-track-dur num">{clock(sample.seconds)}</span>}
              </div>
              {sourceLink(sample.provenance)}
            </div>
            <audio controls preload="none" src={fileUrl(sample.file)} aria-label={'播放样本 ' + (index + 1)} />
          </div>
        ))}
      </div>
    </section>
  )
}

/** 一段旁白：可试听每段音频和整段版本，改稿由对话处理。 */
export function Narration({ data, call, refresh, objectId, suggest }) {
  const [error, setError] = useState('')
  const [adopting, setAdopting] = useState(null)
  if (!data?.project) {
    return (
      <div className="vo-card vo-loading" role="status">
        <span className="b-spinner" aria-hidden="true" />
        <span className="vo-empty">正在读取…</span>
      </div>
    )
  }
  const { project, voice, segments, versions } = data
  const total = versions.find(v => v.adopted && v.exists)?.seconds
  const adopt = async n => {
    setError('')
    setAdopting(n)
    try {
      await call({ op: 'adopt', projectId: project.id, version: n })
      await refresh()
    } catch (e) {
      setError(e.message)
    } finally {
      setAdopting(null)
    }
  }
  const counts = segments.reduce((out, seg) => { out[seg.status] = (out[seg.status] || 0) + 1; return out }, {})
  const status = [['ready', '完成'], ['running', '进行中'], ['changed', '待重读'], ['failed', '失败'], ['uncertain', '待核对'], ['pending', '待配']]
    .filter(([key]) => counts[key]).map(([key, label]) => `${counts[key]} 段${label}`).join(' · ')
  const totalClock = clock(total)

  return (
    <div className="vo-page vo-split" data-voice-object={objectId}>
      <section className="vo-card vo-versions-card" data-part="versions">
        <div className="vo-card-head vo-card-head-stack">
          <div className="vo-card-title-row">
            <h3>{project.title || '整段旁白'}</h3>
            {versions.length > 0 && <span className="b-status neutral num">{versions.length} 版</span>}
          </div>
          {(voice?.label || project.speed || totalClock) && (
            <div className="vo-meta-row" data-part="voice">
              {voice?.label && (
                <span className="vo-meta-pill">
                  <BIcon name="mic" size={12} className="xs" />
                  <span>{voice.label}</span>
                </span>
              )}
              {project.speed && <span className="vo-meta-pill num">{project.speed}×</span>}
              {totalClock && <span className="vo-meta-pill num">{totalClock}</span>}
            </div>
          )}
        </div>

        {error && (
          <div role="alert" className="b-notice err vo-error">
            <BIcon name="alert" size={16} className="sm" />
            <span>{error}</span>
          </div>
        )}

        {versions.length ? (
          <div className="vo-track-list">
            {[...versions].reverse().map(v => {
              const dur = clock(v.seconds)
              const href = fileUrl(v.file)
              return (
                <div
                  key={v.n}
                  className={`vo-track-card${v.adopted ? ' is-adopted' : ''}`}
                  data-media={'v' + v.n}
                  data-adopted={v.adopted || undefined}
                >
                  <div className="vo-track-head">
                    <div className="vo-track-title">
                      <b className="num">旁白 v{v.n}</b>
                      {v.adopted && <span className="b-status lime">采用中</span>}
                      {dur && <span className="vo-track-dur num">{dur}</span>}
                    </div>
                    {v.exists && (
                      <div className="vo-track-actions">
                        <a href={href} className="b-btn sm secondary vo-action-link" download={v.file.split('/').at(-1)}>
                          <BIcon name="download" size={14} className="xs" />
                          <span>保存旁白</span>
                        </a>
                        {!v.adopted && (
                          <button
                            type="button"
                            className="b-btn sm primary vo-adopt-btn"
                            disabled={adopting === v.n}
                            onClick={() => adopt(v.n)}
                          >
                            {adopting === v.n ? '切换中…' : '改用这版'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {v.exists ? (
                    <audio aria-label={'播放旁白 v' + v.n} controls preload="none" src={href} />
                  ) : (
                    <small className="vo-muted">文件已移走</small>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <p className="vo-muted">所有段落配好后，可以在这里试听整段旁白。</p>
        )}
      </section>

      <section className="vo-card vo-segs-card sec" data-part="segs">
        <div className="vo-card-head">
          <h3>逐段旁白</h3>
          {status && <span className="vo-seg-summary num">{status}</span>}
        </div>
        <ol className="segs">
          {segments.map(seg => {
            const src = audioUrl(seg.audio)
            const badge = seg.status !== 'ready' ? SEG_STATUS[seg.status] : null
            return (
              <li
                key={seg.id + ':' + seg.revision}
                data-seg={seg.index}
                data-status={seg.status}
                className={seg.status === 'ready' ? '' : 'pending'}
              >
                <div className="vo-seg-top">
                  <span className="n num">{String(seg.index).padStart(2, '0')}</span>
                  <span className="vo-seg-text">{seg.text}</span>
                  <span className="d">
                    {seg.status === 'ready' ? (
                      <span className="num">
                        {clock(seg.seconds) || ''}
                        {seg.takes > 1 ? ' · v' + seg.takes : ''}
                      </span>
                    ) : badge ? (
                      <span className={`b-status ${badge.tone}`}>
                        {badge.spin && <span className="b-spinner vo-mini-spin" aria-hidden="true" />}
                        <span>{badge.label}</span>
                      </span>
                    ) : null}
                  </span>
                </div>
                {(src || suggest) && (
                  <div className="vo-seg-foot">
                    {src && <audio controls preload="none" aria-label={'试听第 ' + seg.index + ' 段'} src={src} />}
                    {suggest && (
                      <button
                        type="button"
                        className="vo-say"
                        onClick={() => suggest('请重读第 ' + seg.index + ' 段：“' + seg.text + '”。')}
                      >
                        <BIcon name="refresh" size={13} className="xs" />
                        <span>请重读</span>
                      </button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}
