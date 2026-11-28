import React, { useEffect, useState } from 'react'
import VideoShelf from './stage/cinema/VideoShelf'
import { stageShelf } from './stage/video-model.js'

const fileUrl = path => typeof path === 'string' && path.startsWith('/') ? new URL('api/file?path=' + encodeURIComponent(path), document.baseURI).href : ''
export const VIDEO_PAGES = [['list', '全部视频'], ['styles', '画风库'], ['assets', '素材']]

/** 5a 第 7 项：视频工作台的三页，开在首页会话的右边。 */
export function VideoPages({ page, call, open, suggest }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [filter, setFilter] = useState('all')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    setData(null)
    setError('')
    setActionError('')
    const read = () => call({ op: 'native-pages', page }).then(r => { if (live) { setData(r); setError('') } }).catch(e => { if (live) setError(e.message) })
    read()
    const timer = page !== 'styles' && setInterval(() => { if (!document.hidden) read() }, 5000)
    return () => { live = false; clearInterval(timer) }
  }, [call, page, attempt])
  async function run(action) {
    setActionError('')
    try { await action() }
    catch (error) { setActionError(error.message) }
  }
  return <div className="stage-scope studio-stage-bg vw-pages" data-video-page={page}>
    <div className="stage-pane">
      {error && <p role="alert">{error} <button type="button" className="rs-action" onClick={() => retry(n => n + 1)}>重试</button></p>}
      {actionError && <p role="alert">{actionError}</p>}
      {!data && !error && <p className="vw-muted">正在读取…</p>}
      {page === 'list' && data?.objects && (data.objects.length
        ? <VideoShelf videos={stageShelf(data.objects)} filter={filter} onFilter={setFilter} onOpen={id => run(() => open(id))} />
        : <p className="vw-muted">将视频拖进对话，或说「新建一个视频项目」。</p>)}
      {page === 'styles' && data?.styles && <>
        <h3>画风库</h3>
        {data.styles.length === 0 && <p>还没有安装视频画风。</p>}
        {[...new Set(data.styles.map(s => s.familyName).filter(Boolean))].length > 1 && <div className="rs-style-filters" aria-label="按画风系列筛选">
          {['all', ...new Set(data.styles.map(s => s.familyName).filter(Boolean))].map(family => <button type="button" className="rs-action"
            aria-pressed={filter === family} key={family} onClick={() => setFilter(family)}>{family === 'all' ? '全部' : family}</button>)}
        </div>}
        <div className="rs-style-grid">{data.styles.filter(s => filter === 'all' || s.familyName === filter).map(style =>
          <button className="rs-style-card" type="button" data-testid={'style-' + style.id} key={style.id}
            onClick={() => run(() => suggest('这条视频的画风用「' + style.name + '」。'))}>
            {fileUrl(style.preview) && <img alt="" loading="lazy" src={fileUrl(style.preview)}/>}
            <b>{style.name}</b>{style.definition && <small>{style.definition}</small>}
          </button>)}</div>
      </>}
      {page === 'assets' && data?.assets && (data.assets.length ? <div className="vw-assetwall">
        {data.assets.map((a, i) => <figure key={i} className="vw-assetcard" data-active={a.active || undefined}>
          {a.kind === 'video' ? <video src={fileUrl(a.file)} controls playsInline preload="metadata" /> : <img alt="" loading="lazy" src={fileUrl(a.file)} />}
          <figcaption><b>{a.title}</b><small>{a.owner}{a.active ? ' · 在用' : ' · 备用'}</small></figcaption>
        </figure>)}
      </div> : <p className="vw-muted">还没有画面素材。口播里生成或复刻里添加的画面会出现在这里。</p>)}
    </div>
  </div>
}

/** 打开一条视频时的素材区：原声、原片、配乐、成片，文件在就有 ▶。 */
export function PlayableAssets({ assets }) {
  const [playing, setPlaying] = useState('')
  return <ul className="vw-assetlist">{assets.map((asset, index) => {
    const key = index + ':' + asset.title
    const src = fileUrl(asset.file)
    return <li key={key} data-asset-kind={asset.kind || undefined}>
      {src && ['video', 'audio', 'image'].includes(asset.kind)
        ? <button type="button" className="vw-asset-play" aria-pressed={playing === key} aria-label={(playing === key ? '收起' : '播放') + asset.title} onClick={() => setPlaying(p => p === key ? '' : key)}>{playing === key ? '■' : '▶'}</button>
        : <span className="vw-asset-dot" aria-hidden="true">·</span>}
      <b>{asset.title}</b><small>{asset.summary}</small>
      {playing === key && src && (asset.kind === 'audio' ? <audio controls autoPlay src={src} /> : asset.kind === 'image' ? <img alt="" src={src} /> : <video controls autoPlay playsInline src={src} />)}
    </li>
  })}</ul>
}
