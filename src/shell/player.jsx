import React, { useRef, useState } from 'react'
import { chapterTarget } from './screening.js'
import { ShellIcon } from './pieces.jsx'

const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')

export function ResultPlayer({ src, poster, tag, caption, chapters = [], screening, download, downloadUrl, onChapter, state = '', onError, onLoadedMetadata }) {
  const stage = useRef(null)
  const video = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const seek = seconds => {
    if (!video.current || !duration) return
    video.current.currentTime = Math.max(0, Math.min(duration, seconds))
    setTime(video.current.currentTime)
  }
  const toggle = () => {
    if (!video.current || !src) return
    if (video.current.paused) void video.current.play().catch(() => {})
    else video.current.pause()
  }
  const fullscreen = () => {
    if (document.fullscreenElement === stage.current) void document.exitFullscreen()
    else if (stage.current?.requestFullscreen) void stage.current.requestFullscreen().catch(() => {})
  }
  const onKey = event => {
    if (event.target !== stage.current || event.metaKey || event.ctrlKey || event.altKey) return
    const key = event.key.toLowerCase()
    if (![' ', 'j', 'l', 'f', 'arrowleft', 'arrowright'].includes(key)) return
    event.preventDefault()
    if (key === ' ') toggle()
    if (key === 'f') fullscreen()
    if (key === 'arrowleft' || key === 'arrowright') seek(time + (key === 'arrowleft' ? -5 : 5))
    if ((key === 'j' || key === 'l') && chapters.length) seek(chapterTarget(chapters, time, key))
  }
  const percent = duration ? time / duration * 100 : 0
  return <>
    <div className="wb-player" data-empty={!src && !poster || undefined} tabIndex={src ? 0 : undefined} ref={stage} onKeyDown={onKey} aria-label={tag || '视频播放器'}>
      {(src || poster) && <video ref={video} src={src || undefined} poster={poster} playsInline preload="metadata"
        onClick={toggle} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
        onError={onError} onLoadedMetadata={event => { onLoadedMetadata?.(event.currentTarget); setDuration(event.currentTarget.duration || 0) }} />}
      {tag && <span className="wb-player-tag">{tag}</span>}
      {src && !playing && <button className="wb-player-play" type="button" aria-label="播放" onClick={toggle}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
      </button>}
      {screening && src && <div className="wb-player-controls">
        {download && <a href={downloadUrl || src} download={download} aria-label="下载 MP4"><ShellIcon name="download" size={13}/></a>}
        <button type="button" onClick={fullscreen} aria-label="全屏"><ShellIcon name="fullscreen" size={13}/></button>
      </div>}
      {caption && <span className="wb-player-caption">{caption}</span>}
      {src && <div className={'wb-player-progress'+(screening && chapters.length ? ' wb-player-segments' : '')} style={{ '--wb-played': percent+'%' }}>
        {screening && chapters.map(chapter => <i key={chapter.start} aria-hidden="true"
          data-current={time >= chapter.start && time < chapter.end || undefined} style={{flex:chapter.end - chapter.start}} />)}
        <input type="range" min="0" max={duration || 1} step=".01" value={time} onChange={event => seek(Number(event.target.value))} aria-label="播放进度" />
      </div>}
      {state && <span className="wb-player-state" role="status">{state}</span>}
    </div>
    {screening && src && <>
      {chapters.length > 0 && <ol className="wb-chapters" aria-label="章节">{chapters.map((chapter,index) => <li key={chapter.start}>
        <button type="button" onClick={() => { seek(chapter.start); onChapter?.('第 '+(index+1)+' 章（'+chapter.title+'）：') }}
          aria-current={time >= chapter.start && time < chapter.end || undefined}>
          <time>{clock(chapter.start)}</time>{chapter.title}
        </button>
      </li>)}</ol>}
      <p className="wb-screening-keys">空格 播放 · ←/→ 5 秒 · J/L 章节 · F 全屏</p>
    </>}
  </>
}
