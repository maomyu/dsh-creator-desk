import React, { useEffect, useState } from 'react'
import VideoShelf from './stage/cinema/VideoShelf'
import { stageShelf } from './stage/video-model.js'
import { BIcon } from './boardui-icons.jsx'
import { fileUrl } from '../../../local-file.js'

const mediaHref = path => {
  if (typeof path !== 'string' || !path) return ''
  if (/^(?:https?:|blob:|data:)/iu.test(path)) return path
  return fileUrl(path)
}

export const VIDEO_PAGES = [['list', '全部视频'], ['styles', '画风库'], ['assets', '素材']]

function StyleCard({ style, onPick }) {
  const previews = Array.isArray(style.previews) && style.previews.length > 0
    ? style.previews
    : style.preview ? [style.preview] : []
  const [idx, setIdx] = useState(0)
  const safeIdx = idx < previews.length ? idx : 0
  const coverSrc = mediaHref(previews[safeIdx])
  const note = style.summary || style.suitableFor || style.definition || ''

  return (
    <div className="vw-style-card" data-testid={'style-' + style.id}>
      <div
        className="vw-style-stage"
        role="button"
        tabIndex={0}
        aria-label={`选择画风 ${style.name}`}
        onClick={() => onPick(style)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(style) } }}
      >
        {coverSrc ? (
          <img src={coverSrc} alt={`${style.name} 竖屏样图`} width={1080} height={1920} loading="lazy" decoding="async" />
        ) : (
          <div className="vw-style-placeholder">{style.name}</div>
        )}
        {previews.length > 1 && (
          <div className="vw-style-dots" role="group" aria-label={`${style.name} 样图切换`} onClick={e => e.stopPropagation()}>
            {previews.map((_, i) => (
              <button
                key={i}
                type="button"
                className={i === safeIdx ? 'is-on' : ''}
                aria-label={`样图 ${i + 1}`}
                aria-pressed={i === safeIdx}
                onClick={() => setIdx(i)}
              />
            ))}
          </div>
        )}
      </div>
      <div className="vw-style-body">
        <b>{style.name}</b>
        {note && <small>{note}</small>}
        <button
          type="button"
          className="b-btn sm secondary vw-style-pick"
          onClick={() => onPick(style)}
        >
          选这套
        </button>
      </div>
    </div>
  )
}

/** 视频工作台的竖屏画风库、全局素材与全部视频视图。 */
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
    setFilter('all')
    const read = () => call({ op: 'native-pages', page })
      .then(r => { if (live) { setData(r); setError('') } })
      .catch(e => { if (live) setError(e.message) })
    read()
    const timer = page !== 'styles' && setInterval(() => { if (!document.hidden) read() }, 5000)
    return () => { live = false; clearInterval(timer) }
  }, [call, page, attempt])

  async function run(action) {
    setActionError('')
    try { await action() }
    catch (err) { setActionError(err.message) }
  }

  const styles = data?.styles || []
  const categories = [...new Set(styles.map(s => s.category || s.familyName).filter(Boolean))]
  const filteredStyles = filter === 'all'
    ? styles
    : styles.filter(s => (s.category || s.familyName) === filter)

  return (
    <div className="vw-styles" data-video-page={page}>
      {error && (
        <div className="b-notice err" role="alert">
          <BIcon name="alert" size={16} className="sm" />
          <span>{error}</span>
          <button type="button" className="b-notice-action" onClick={() => retry(n => n + 1)}>重试</button>
        </div>
      )}
      {actionError && (
        <div className="b-notice err" role="alert">
          <BIcon name="alert" size={16} className="sm" />
          <span>{actionError}</span>
        </div>
      )}
      {!data && !error && (
        <div className="card">
          <div className="card-head">
            <span className="b-spinner" aria-hidden="true" />
            <span>正在读取…</span>
          </div>
        </div>
      )}

      {page === 'list' && data?.objects && (data.objects.length
        ? <VideoShelf videos={stageShelf(data.objects)} filter={filter} onFilter={setFilter} onOpen={id => run(() => open(id))} />
        : <div className="card"><p className="vw-muted" style={{ margin: 0 }}>将视频拖进对话，或从左侧新建视频。</p></div>)}

      {page === 'styles' && data?.styles && (
        <>
          <div className="vw-styles-head">
            <h3>竖屏画风库</h3>
            <span className="b-status neutral num">{styles[0]?.size || '1080×1920'}</span>
          </div>

          {categories.length > 1 && (
            <div className="vw-style-filters" role="group" aria-label="按风格分类筛选">
              {['all', ...categories].map(cat => (
                <button
                  key={cat}
                  type="button"
                  className={`vw-style-filter${filter === cat ? ' is-on' : ''}`}
                  aria-pressed={filter === cat}
                  onClick={() => setFilter(cat)}
                >
                  {cat === 'all' ? '全部' : cat}
                </button>
              ))}
            </div>
          )}

          {filteredStyles.length > 0 ? (
            <div className="vw-style-grid">
              {filteredStyles.map(style => (
                <StyleCard
                  key={style.id}
                  style={style}
                  onPick={picked => run(() => suggest(`这条视频的画风用「${picked.name}」。`))}
                />
              ))}
            </div>
          ) : (
            <div className="card">
              <p className="vw-muted" style={{ margin: 0 }}>还没有可用的竖屏画风。</p>
            </div>
          )}

          <div className="vw-style-extras">
            <button
              type="button"
              className="b-btn sm secondary"
              onClick={() => run(() => suggest('我发一张参考图，帮我扒成竖屏讲解动画画风：'))}
            >
              <BIcon name="images" size={16} className="sm" />
              <span>发参考图扒画风</span>
            </button>
            <button
              type="button"
              className="b-btn sm secondary"
              onClick={() => run(() => suggest('我想用一句话探索 3 个竖屏画风方向，我想要的视觉感觉是：'))}
            >
              <BIcon name="sparkles" size={16} className="sm" />
              <span>用一句话描述探索 3 个方向</span>
            </button>
          </div>
        </>
      )}

      {page === 'assets' && data?.assets && (
        data.assets.length > 0 ? (
          <div className="as-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))' }}>
            {data.assets.map((asset, i) => {
              const src = mediaHref(asset.file)
              return (
                <figure key={i} className="as-item" data-active={asset.active || undefined}>
                  {asset.kind === 'video'
                    ? <video src={src} controls playsInline preload="metadata" />
                    : <img alt={asset.title || ''} loading="lazy" decoding="async" src={src} />}
                  <figcaption>{asset.title}{asset.owner ? ` ${asset.owner}` : ''}</figcaption>
                </figure>
              )
            })}
          </div>
        ) : (
          <div className="card">
            <p className="vw-muted" style={{ margin: 0 }}>还没有画面素材。视频制作中生成的静帧或复刻添加的画面会出现在这里。</p>
          </div>
        )
      )}
    </div>
  )
}

/** 打开一条视频时的素材区：原声、原片、配乐、成片，支持就地播放与预览。 */
export function PlayableAssets({ assets }) {
  const [playing, setPlaying] = useState('')
  return (
    <>
      {assets.map((asset, index) => {
        const key = index + ':' + asset.title
        const src = mediaHref(asset.file)
        const isPlayable = Boolean(src && ['video', 'audio', 'image'].includes(asset.kind))
        const isOpen = playing === key
        const kindIcon = asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'images' : 'film'
        return (
          <div key={key} className="file" data-asset-kind={asset.kind || undefined}>
            {isPlayable ? (
              <button
                type="button"
                className={`file-play${isOpen ? ' is-on' : ''}`}
                aria-pressed={isOpen}
                aria-label={(isOpen ? '收起' : '播放') + asset.title}
                onClick={() => setPlaying(prev => prev === key ? '' : key)}
              >
                <BIcon name={isOpen ? 'pause' : 'play'} size={14} className="xs" />
              </button>
            ) : (
              <BIcon name={kindIcon} size={18} />
            )}
            <span>{asset.title}</span>
            {asset.summary && <span className="num">{asset.summary}</span>}
            {isOpen && src && (
              asset.kind === 'audio'
                ? <audio className="file-preview is-audio" controls autoPlay src={src} />
                : asset.kind === 'image'
                  ? <img className="file-preview" alt={asset.title || ''} src={src} />
                  : <video className="file-preview" controls autoPlay playsInline src={src} />
            )}
          </div>
        )
      })}
    </>
  )
}
