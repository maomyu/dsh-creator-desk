import React, { useEffect, useState } from 'react'
import { loadMediaParts } from './talking-head/media.js'
import { ResultPlayer } from './shell/player.jsx'
import { ShellIcon } from './shell/pieces.jsx'
import { ResultTabs } from '../../ResultTabs.jsx'
import { selectionAfterClick } from './sentence-selection.js'
import { PlayableAssets, VideoPages } from './video-pages.jsx'
import { fileUrl, ORIGINAL_MEDIA_PATH } from '../../../local-file.js'

export const timecode = n => Number.isFinite(n) ? Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0') : ''
const views = [['review','审片'], ['styles','画风库'], ['assets','素材']]
const sentenceTime = n => timecode(n).padStart(5, '0')

export function VideoResult({ object, sessionId, result, call, refresh, suggest }) {
  const project = result?.project
  const versions = result?.versions || []
  const [choice, select] = useState('')
  const [source, setSource] = useState(null)
  const [error, setError] = useState('')
  const [mediaError, setMediaError] = useState('')
  const [failedStream, setFailedStream] = useState('')
  const [progress, setProgress] = useState(0)
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [page, setPage] = useState('review')
  const [selection, setSelection] = useState({indices:[], anchor:null})
  const current = versions.find(version => version.id === choice) || versions.find(version => version.id === result?.activeVersion) || versions.at(-1)
  const generated = current?.id?.startsWith('magi2-')
  const versionId = current?.id
  const original = object.kind === 'remake' && versionId === 'original'
  const streamUrl = fileUrl(current?.file, original ? ORIGINAL_MEDIA_PATH : undefined)
  const stream = streamUrl !== failedStream ? streamUrl : ''
  useEffect(() => {
    setSource(null)
    setProgress(0)
    setMediaError('')
    if (!versionId || stream) return
    const abort = new AbortController()
    let url
    const input = object.kind === 'clip' && !generated
      ? { op:'th_media', projectId:project.id, version:versionId === 'original' ? 'source' : versionId }
      : { op:'native-media', id:object.id, ...(sessionId && {sessionId}), version:versionId }
    loadMediaParts(offset => call({ ...input, offset }), abort.signal, value => { if (!abort.signal.aborted) setProgress(value) }).then(({ parts, mime }) => {
      if (abort.signal.aborted) return
      url = URL.createObjectURL(new Blob(parts, { type:mime }))
      setSource({ url, mime, versionId })
    }).catch(error => {
      if (abort.signal.aborted) return
      setMediaError(error.message)
      abort.abort()
    })
    return () => { abort.abort(); if (url) URL.revokeObjectURL(url) }
  }, [call, object.id, sessionId, versionId, generated, retry, stream])
  const edit = async (i, action) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const indices = selection.indices.includes(i) ? selection.indices : [i]
      await call({ op:'native-edit', id:object.id, ...(sessionId && {sessionId}), indices, action, revision:project.revision, operationId:crypto.randomUUID() })
      await refresh()
      setSelection({indices:[], anchor:i})
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  const sentences = project?.transcript || []
  const name = object.title
  const meta = [result?.form, project?.duration ? timecode(project.duration) : '', project?.width ? project.width+'×'+project.height : '',
    sentences.length ? sentences.length+' 句' : ''].filter(Boolean)
  const film = current?.full ? current : versions.find(version => version.adopted)
  const style = current?.full ? film?.style : project?.visualPreferences?.style?.name || film?.style
  const chapters = film?.chapters || []
  const quality = film?.verified ? '通过' : ''
  const details = [style && '画风 '+style, chapters.length > 0 && '编排 '+chapters.length+' 章', quality && '质检 '+quality].filter(Boolean)
  const media = source?.versionId === versionId ? source : null
  const src = stream || media?.url
  const tag = current ? [current.label, current.duration ? timecode(current.duration) : ''].filter(Boolean).join(' · ') : '还没有原片'
  const assets = result?.assets || []
  return <article className="vw-sheet rs-view" data-video-object={object.id}>
    <ResultTabs label="视频成果视图" items={views} active={page} onChange={setPage} parts={{
      review:[current && 'player strip', sentences.length > 0 && 'sentences'].filter(Boolean).join(' '),
      assets: assets.length ? 'assets' : '', styles:'style',
    }}/>
    {page === 'styles' && <section className="rs-panel" data-part="style"><VideoPages page="styles" call={call} suggest={suggest}/></section>}
    {page === 'assets' && <section className="rs-panel" data-part="assets"><h3>本次对话的素材</h3>
      {assets.length ? <PlayableAssets assets={assets}/> : <p>这段对话还没有关联的视频、声音或图片素材。</p>}</section>}
    {page === 'review' && <>
    {result?.environment && <p role="status" className="vw-warning"><ShellIcon name="alert" />{result.environment}</p>}
    {versions.length > 0 && <nav className="vw-versions" aria-label="视频版本" data-part="strip">{versions.map(version =>
      <button type="button" key={version.id} aria-pressed={version.id === versionId} onClick={() => select(version.id)}>
        {version.label}{version.adopted && <small>采用中</small>}
      </button>)}</nav>}
    {error && <p role="alert">{error}</p>}
    {mediaError && <p role="alert" className="vw-warning">{mediaError} <button type="button" onClick={() => {
      setFailedStream(''); setRetry(value => value + 1)
    }}>重试</button></p>}
    {(object.kind !== 'home' || current) && <div className="rs-columns" data-transcript={sentences.length > 0 || undefined}>
      <div data-part={current ? 'player' : undefined} className="rs-screen"><h3>{name}</h3>
        <ResultPlayer key={versionId || 'empty'} src={src} tag={tag} caption={current && (current.full ? current.hook : sentences[0]?.text?.replace(/[，,]$/u,''))}
          chapters={current?.chapters} screening={current?.full} onChapter={suggest}
          downloadUrl={generated ? src : current?.file && /\.mp4$/i.test(current.file) &&
            new URL('api/file?path='+encodeURIComponent(current.file), document.baseURI).href}
          download={src && (media?.mime === 'video/mp4' || /\.mp4$/i.test(current?.file)) ? name+'-'+current.label+'.mp4' : ''}
          state={current && !src && !mediaError ? '正在读取视频 '+progress+'%' : ''}
          onError={() => {
            if (stream) setFailedStream(stream)
            else { setSource(null); setMediaError('暂时无法播放这段视频。') }
          }} />
      </div>
      <aside className="rs-panel"><h3>审片记录</h3>
        {meta.length > 0 && <p>{meta.join(' · ')}</p>}
        {result.status && <p>{result.status}</p>}
        {details.length > 0 && <p>{details.join(' · ')}</p>}
        {chapters.length > 0 && <details><summary>章节编排</summary><ol>{chapters.map((ch,i) => <li key={i}>{ch.title}</li>)}</ol></details>}
        {result.review?.shots?.length > 0 && <ol className="rs-shot-list">{result.review.shots.map(shot =>
          <li key={shot.number}><small>第 {shot.number} 镜 {shot.plannedTime}</small><p>{shot.picture || shot.original || shot.line}</p>
            <button type="button" className="rs-action" onClick={() => suggest(shot.prompt)}>在对话里改这一镜</button></li>)}</ol>}
        {!meta.length && !details.length && !result.status && !result.review?.shots?.length && <p>{current ? current.label : '等待原片或成片。'}</p>}
      {!!sentences.length && <section className="vw-section" data-part="sentences">
          <h3>逐句 <em>· 点一句删掉 / 恢复，说「出剪辑版」生成</em></h3>
          <ol className="vw-lines">{sentences.map((line, i) => {
            const cut = project.deleted.includes(i)
            return <li key={i} data-cut={cut} data-selected={selection.indices.includes(i) || undefined}><button type="button" className="vw-sentence" aria-pressed={cut}
              aria-label={'第 '+(i+1)+' 句：'+line.text} onClick={event => {
                if (event.shiftKey || event.metaKey || event.ctrlKey) {
                  setSelection(previous => selectionAfterClick(previous, i, event.shiftKey))
                } else void edit(i, cut ? 'restore' : 'cut')
              }} onKeyDown={event => {
                if (event.key === 'Escape') { setSelection({indices:[],anchor:i}); return }
                if (event.key.toLowerCase() === 'q') { event.preventDefault(); suggest('第 '+(i+1)+' 句：'+line.text) }
                if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); edit(i,event.shiftKey ? 'restore' : 'cut') }
              }}><time>{sentenceTime(line.start)}</time><span>{line.text}</span></button></li>
          })}</ol>
      </section>}
      </aside>
    </div>}
    {object.kind === 'home' && !current && <section className="rs-panel"><h3>审片</h3><p role={result?.status ? 'status' : undefined}>
      {result?.status || '把原片拖进对话，剪好的版本会出现在这里。'}</p></section>}
    </>}
  </article>
}
