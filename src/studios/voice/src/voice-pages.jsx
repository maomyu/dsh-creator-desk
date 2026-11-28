/** 音频成果的试听和版本操作。 */
import React, { useState } from 'react'

export const fileUrl = path => {
  const p = String(path || '')
  if (!p.startsWith('/') || p.startsWith('//')) return ''
  try { return new URL('api/file?path=' + encodeURIComponent(p), document.baseURI).href } catch { return '' }
}
const audioUrl = rel => rel ? new URL(rel, document.baseURI).href : ''
export const clock = s => Number.isFinite(s) && s > 0 ? Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0') : ''

export function Samples({ samples, sourceLink }) {
  return <section className="vo-page" aria-label="声音样本"><h3>声音样本</h3>
    {samples.map((sample, index) => <div key={sample.id} className="rs-track" data-media={sample.id}>
      <small>样本 {index + 1} · {clock(sample.seconds)}</small>
      <audio controls preload="none" src={fileUrl(sample.file)} aria-label={'播放样本 ' + (index + 1)} />
      {sourceLink(sample.provenance)}
    </div>)}
  </section>
}

/** 一段旁白：可试听每段音频和整段版本，改稿由对话处理。 */
export function Narration({ data, call, refresh, objectId, suggest }) {
  const [error, setError] = useState('')
  if (!data?.project) return <p className="vo-empty">正在读取…</p>
  const { project, voice, segments, versions } = data
  const total = versions.find(v => v.adopted && v.exists)?.seconds
  const adopt = async n => {
    setError('')
    try { await call({ op: 'adopt', projectId: project.id, version: n }); await refresh() } catch (e) { setError(e.message) }
  }
  const counts = segments.reduce((out, seg) => { out[seg.status] = (out[seg.status] || 0) + 1; return out }, {})
  const status = [['ready', '完成'], ['running', '进行中'], ['changed', '待重读'], ['failed', '失败'], ['uncertain', '待核对'], ['pending', '待配']]
    .filter(([key]) => counts[key]).map(([key, label]) => `${counts[key]} 段${label}`).join(' · ')
  return <div className="vo-page rs-columns" data-voice-object={objectId}>
    <section className="rs-tag" data-part="versions">
      <small className="rs-kicker" data-part="voice">{[voice?.label, project.speed && project.speed + '×', clock(total)].filter(Boolean).join(' · ')}</small>
      <h3>{project.title || '整段旁白'}</h3>
      {error && <p role="alert" className="vo-error">{error}</p>}
      {versions.length ? [...versions].reverse().map(v => <div key={v.n} className="rs-track" data-media={'v' + v.n} data-adopted={v.adopted || undefined}>
        <small>旁白 v{v.n}{v.adopted ? ' · 采用中' : ''}</small>
        {v.exists ? <><audio aria-label={'播放旁白 v' + v.n} controls preload="none" src={fileUrl(v.file)}/>
          <span><a href={fileUrl(v.file)} className="rs-action" download={v.file.split('/').at(-1)}>保存旁白</a>
          {!v.adopted && <button type="button" className="rs-action" onClick={() => adopt(v.n)}>改用这版</button>}</span></>
          : <small>文件已移走</small>}
      </div>) : <p>所有段落配好后，可以在这里试听整段旁白。</p>}
    </section>
    <section className="rs-panel sec" data-part="segs"><h3>逐段旁白</h3>{status && <small>{status}</small>}
      <ol className="segs">{segments.map(seg => {
        const src = audioUrl(seg.audio)
        return <li key={seg.id + ':' + seg.revision} data-seg={seg.index} data-status={seg.status} className={seg.status === 'ready' ? '' : 'pending'}>
          <span className="n">{String(seg.index).padStart(2, '0')}</span>
          <span>{seg.text}</span>
          <span className="d">{seg.status === 'ready' ? <>{clock(seg.seconds) || ''}{seg.takes > 1 ? ' · v' + seg.takes : ''}</> : ({ running: '在配', changed: '改过 · 待重读', failed: '没配成', uncertain: '待核对', pending: '待配' })[seg.status]}
          </span>
          {src && <audio controls preload="none" aria-label={'试听第 ' + seg.index + ' 段'} src={src}/>}
          {suggest && <button type="button" className="vo-say" onClick={() => suggest('请重读第 ' + seg.index + ' 段：“' + seg.text + '”。')}>请重读</button>}
        </li>
      })}</ol>
    </section>
  </div>
}
