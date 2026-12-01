import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { loadMediaParts } from './media-chunks.js'
import { selectionAfterClick } from './sentence-selection.js'
import { PlayableAssets, VideoPages } from './video-pages.jsx'
import { BIcon } from './boardui-icons.jsx'
import { fileUrl, ORIGINAL_MEDIA_PATH } from '../../../local-file.js'

export const timecode = n => Number.isFinite(n) ? Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0') : ''

const f1 = x => (Math.round((Number(x) || 0) * 10) / 10).toFixed(1)
const clock = (t, dec = true) => {
  const safe = Math.max(0, Number(t) || 0)
  const m = Math.floor(safe / 60)
  const s = safe - m * 60
  return m + ':' + (dec ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0'))
}
const bare = text => String(text || '').replace(/[,，。.、]+$/u, '')

function mergeRanges(ranges) {
  const sorted = ranges
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .sort((x, y) => x[0] - y[0])
  const out = []
  for (const [a, b] of sorted) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + 0.05) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

function cutDurationOf(ranges) {
  return ranges.reduce((sum, [a, b]) => sum + (b - a), 0)
}

function toEditedTime(t, ranges) {
  let e = t
  for (const [a, b] of ranges) {
    if (t >= b) e -= b - a
    else if (t > a) e -= t - a
  }
  return Math.max(0, e)
}

function toOriginalTime(e, ranges) {
  let t = e
  for (const [a, b] of ranges) {
    if (t >= a) t += b - a
    else break
  }
  return Math.max(0, t)
}

function sentenceIndexAt(sentences, t) {
  if (!sentences.length) return -1
  let cur = 0
  for (let i = 0; i < sentences.length; i++) {
    if (t >= (sentences[i].start || 0) - 0.05) cur = i
    else break
  }
  return cur
}

function resolveMediaHref(path) {
  if (!path) return ''
  if (/^(?:https?:|blob:|data:)/iu.test(path)) return path
  return fileUrl(path)
}

const RP_TABS = [
  { id: 'review', label: '审片', icon: 'eye', parts: 'player strip' },
  { id: 'lines', label: '逐句', icon: 'list', parts: 'sentences' },
  { id: 'qa', label: '验片', icon: 'activity', parts: 'qa' },
  { id: 'assets', label: '素材', icon: 'images', parts: 'assets' },
]

export function VideoResult({
  object,
  sessionId,
  result,
  call,
  refresh,
  suggest,
  activeTab,
  onTabChange,
  expanded = false,
  onToggleExpand,
  narrow = false,
  onShowChat,
}) {
  const project = result?.project
  const rawVersions = result?.versions || []
  const sentences = project?.transcript || []
  const serverDeleted = project?.deleted || []

  const [internalTab, setInternalTab] = useState('review')
  const tab = activeTab || internalTab
  const setTab = next => {
    if (onTabChange) onTabChange(next)
    else setInternalTab(next)
  }

  const [choice, setChoice] = useState('')
  const [source, setSource] = useState(null)
  const [error, setError] = useState('')
  const [mediaError, setMediaError] = useState('')
  const [failedStream, setFailedStream] = useState('')
  const [progress, setProgress] = useState(0)
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [optimisticDeleted, setOptimisticDeleted] = useState(null)
  const [selection, setSelection] = useState({ indices: [], anchor: null })
  const [focusIdx, setFocusIdx] = useState(null)

  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [mediaDuration, setMediaDuration] = useState(0)
  const [skipBanner, setSkipBanner] = useState('')
  const [toastMsg, setToastMsg] = useState('')
  const [lightboxSrc, setLightboxSrc] = useState('')
  const [qaScanning, setQaScanning] = useState(false)
  const [qaScanResult, setQaScanResult] = useState(null)
  const [qaScanError, setQaScanError] = useState('')

  const videoRef = useRef(null)
  const linesRef = useRef(null)
  const scrubRef = useRef(null)
  const scrubFillRef = useRef(null)
  const playheadRef = useRef(null)
  const curTimeTextRef = useRef(null)
  const playbackMetaRef = useRef(null)
  const ribbonTrackRef = useRef(null)
  const draggingScrub = useRef(false)
  const lastWheelAt = useRef(0)
  const skipTimerRef = useRef(0)
  const lastSkipStartRef = useRef(null)
  const toastTimerRef = useRef(0)
  const pendingSeekRef = useRef(null)

  // 当服务端 revision 变化时同步清掉本地乐观删句状态
  useEffect(() => {
    setOptimisticDeleted(null)
  }, [project?.revision, serverDeleted.join(',')])

  const deletedSet = useMemo(
    () => new Set(optimisticDeleted ?? serverDeleted),
    [optimisticDeleted, serverDeleted],
  )

  const showToast = useCallback(msg => {
    setToastMsg(msg)
    clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToastMsg(''), 1900)
  }, [])

  useEffect(() => () => {
    clearTimeout(skipTimerRef.current)
    clearTimeout(toastTimerRef.current)
  }, [])

  // 计算原片时长与实时删句区间
  const originalVersion = useMemo(
    () => rawVersions.find(v => v.id === 'original'),
    [rawVersions],
  )
  const origDur = useMemo(() => {
    const candidate = Number(result?.editSummary?.origDuration)
      || Number(project?.duration)
      || Number(originalVersion?.duration)
      || (sentences.length ? Number(sentences[sentences.length - 1]?.end) : 0)
      || 0
    return candidate > 0 ? candidate : 0
  }, [result?.editSummary?.origDuration, project?.duration, originalVersion?.duration, sentences])

  const liveSkipRanges = useMemo(() => {
    if (!sentences.length) return []
    const ranges = []
    sentences.forEach((line, idx) => {
      if (deletedSet.has(idx)) {
        ranges.push([Number(line.start) || 0, Number(line.end) || 0])
      } else if (line.tighten && Number.isFinite(line.tighten.from) && Number.isFinite(line.tighten.to)) {
        ranges.push([line.tighten.from, line.tighten.to])
      }
    })
    return mergeRanges(ranges)
  }, [sentences, deletedSet])

  const liveCutSeconds = useMemo(() => {
    if (sentences.length) return cutDurationOf(liveSkipRanges)
    return Number(result?.editSummary?.cutSeconds) || 0
  }, [sentences.length, liveSkipRanges, result?.editSummary?.cutSeconds])

  const liveEditedDur = Math.max(0, origDur - liveCutSeconds)

  // 组装版本胶囊列表（原片 / 剪辑预览 / 已出剪辑版 / 成片 / 处理中）
  const displayVersions = useMemo(() => {
    const list = []
    const hasVirtualPreview = Boolean(originalVersion && sentences.length > 0 && deletedSet.size > 0)
    for (const v of rawVersions) {
      list.push(v)
      if (v.id === 'original' && hasVirtualPreview) {
        list.push({
          id: 'preview-cut',
          label: '剪辑预览',
          shortLabel: '预览',
          virtualPreview: true,
          file: originalVersion.file,
          sourceVersionId: 'original',
          duration: liveEditedDur,
        })
      }
    }
    if (result?.phase === 'processing') {
      const steps = result?.progressSteps || []
      const doneCount = steps.filter(s => s.status === 'done').length
      list.push({
        id: '__processing__',
        label: (result?.status || '处理中').replace(/^正在/u, ''),
        processing: true,
        progressLabel: steps.length ? `${doneCount}/${steps.length}` : '',
      })
    }
    return list
  }, [rawVersions, originalVersion, sentences.length, deletedSet.size, liveEditedDur, result?.phase, result?.status, result?.progressSteps])

  // 默认版本选择
  const current = useMemo(() => {
    if (choice) {
      const found = displayVersions.find(v => v.id === choice)
      if (found) return found
    }
    if (result?.activeVersion) {
      const activeVer = displayVersions.find(v => v.id === result.activeVersion)
      if (activeVer && !(activeVer.id === 'original' && deletedSet.size > 0 && displayVersions.some(v => v.id === 'preview-cut'))) {
        return activeVer
      }
    }
    const previewVer = displayVersions.find(v => v.id === 'preview-cut')
    if (previewVer && rawVersions.length <= 1) return previewVer
    return rawVersions.at(-1) || displayVersions[0] || null
  }, [choice, displayVersions, result?.activeVersion, deletedSet.size, rawVersions])

  const isPreviewCut = Boolean(current?.virtualPreview)
  const isOriginalTimeline = Boolean(current && (current.id === 'original' || current.virtualPreview))
  const activeSkipRanges = isPreviewCut ? liveSkipRanges : []
  const mediaVersionId = current?.processing ? '' : (current?.sourceVersionId || current?.id || '')
  const generated = mediaVersionId.startsWith('magi2-')
  const isRemakeOriginal = object.kind === 'remake' && mediaVersionId === 'original'
  const streamUrl = current?.processing ? '' : fileUrl(current?.file, isRemakeOriginal ? ORIGINAL_MEDIA_PATH : undefined)
  const stream = streamUrl && streamUrl !== failedStream ? streamUrl : ''

  // 分块回退读取（使用 ./media-chunks.js）
  useEffect(() => {
    setSource(null)
    setProgress(0)
    setMediaError('')
    if (!mediaVersionId || stream) return
    const abort = new AbortController()
    let objectUrl
    const input = object.kind === 'clip' && !generated
      ? { op: 'th_media', projectId: project.id, version: mediaVersionId === 'original' ? 'source' : mediaVersionId }
      : { op: 'native-media', id: object.id, ...(sessionId && { sessionId }), version: mediaVersionId }
    loadMediaParts(
      offset => call({ ...input, offset }),
      abort.signal,
      value => { if (!abort.signal.aborted) setProgress(value) },
    ).then(({ parts, mime }) => {
      if (abort.signal.aborted) return
      objectUrl = URL.createObjectURL(new Blob(parts, { type: mime }))
      setSource({ url: objectUrl, mime, versionId: mediaVersionId })
    }).catch(err => {
      if (abort.signal.aborted) return
      setMediaError(err.message)
      abort.abort()
    })
    return () => {
      abort.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [call, object.id, object.kind, project?.id, sessionId, mediaVersionId, generated, retry, stream])

  const media = source?.versionId === mediaVersionId ? source : null
  const src = stream || media?.url || ''

  // 当切换版本后需要跳转到挂起时间点
  useEffect(() => {
    const v = videoRef.current
    if (!v || !src) return
    if (pendingSeekRef.current != null) {
      const target = pendingSeekRef.current
      pendingSeekRef.current = null
      const applySeek = () => {
        if (!videoRef.current) return
        videoRef.current.currentTime = Math.min(target.time, Math.max(0, (videoRef.current.duration || origDur || target.time) - 0.05))
        if (target.autoplay) videoRef.current.play().catch(() => {})
      }
      if (v.readyState >= 1) applySeek()
      else v.addEventListener('loadedmetadata', applySeek, { once: true })
    }
  }, [src, origDur])

  // 播放时实时跳过已删句段 + 刷新时间码
  const flashSkip = useCallback((a, b) => {
    const gone = sentences
      .map((s, idx) => ({ s, no: idx + 1 }))
      .filter(({ s }) => (s.start || 0) >= a - 0.05 && (s.end || 0) <= b + 0.05)
      .map(({ no }) => no)
    setSkipBanner(gone.length ? `跳过第 ${gone.join('、')} 句` : `跳过 ${f1(b - a)} 秒`)
    clearTimeout(skipTimerRef.current)
    skipTimerRef.current = setTimeout(() => setSkipBanner(''), 1300)
  }, [sentences])

  useEffect(() => {
    if (!playing) return
    let rafId = 0
    let lastReactSync = 0
    let lastShownSec = -1
    const tick = now => {
      const v = videoRef.current
      if (!v || v.paused || v.ended) return
      let t = v.currentTime || 0
      if (activeSkipRanges.length) {
        for (const [a, b] of activeSkipRanges) {
          if (t >= a && t < b - 0.02) {
            v.currentTime = b + 0.01
            t = b + 0.01
            if (lastSkipStartRef.current !== a) flashSkip(a, b)
            lastSkipStartRef.current = a
            break
          }
        }
        if (t > 0.3 && lastSkipStartRef.current !== null && Math.abs(t - lastSkipStartRef.current) > 3) {
          lastSkipStartRef.current = null
        }
      }
      const meta = playbackMetaRef.current
      if (meta) {
        const displayCur = meta.isPreviewCut
          ? Math.min(toEditedTime(t, activeSkipRanges), meta.displayTotalDur)
          : Math.min(t, meta.displayTotalDur || t)
        const nextScrubPct = meta.displayTotalDur > 0 ? Math.min(100, Math.max(0, (displayCur / meta.displayTotalDur) * 100)) : 0
        const nextPlayheadPct = meta.origDur > 0 ? Math.min(100, Math.max(0, (t / meta.origDur) * 100)) : nextScrubPct
        if (scrubFillRef.current) scrubFillRef.current.style.width = nextScrubPct.toFixed(2) + '%'
        if (playheadRef.current) playheadRef.current.style.left = nextPlayheadPct.toFixed(3) + '%'
        if (curTimeTextRef.current) curTimeTextRef.current.textContent = clock(displayCur)
        const sec = Math.round(displayCur)
        if (sec !== lastShownSec && scrubRef.current) {
          lastShownSec = sec
          scrubRef.current.setAttribute('aria-valuenow', String(sec))
        }
        const nextSentenceIdx = meta.isOriginalTimeline ? sentenceIndexAt(meta.sentences, t) : -1
        const nextSentence = nextSentenceIdx >= 0 ? meta.sentences[nextSentenceIdx] : null
        const nextInSpeech = Boolean(nextSentence && t >= (nextSentence.start || 0) - 0.1 && t <= (nextSentence.end || 0) + 0.3)
        if (nextSentenceIdx !== meta.curSentenceIdx || nextInSpeech !== meta.inSpeech || now - lastReactSync >= 250) {
          lastReactSync = now
          setCurrentTime(t)
        }
      } else {
        setCurrentTime(t)
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [playing, activeSkipRanges, flashSkip])

  // 计算当前播放句、时间条百分比、编辑后时长
  const rawTotalDur = isOriginalTimeline
    ? (origDur || mediaDuration || current?.duration || 0)
    : (mediaDuration || current?.duration || 0)
  const displayTotalDur = isPreviewCut
    ? Math.max(0.1, rawTotalDur - cutDurationOf(activeSkipRanges))
    : Math.max(0, rawTotalDur)
  const displayCurTime = isPreviewCut
    ? Math.min(toEditedTime(currentTime, activeSkipRanges), displayTotalDur)
    : Math.min(currentTime, displayTotalDur || currentTime)
  const scrubPct = displayTotalDur > 0 ? Math.min(100, Math.max(0, (displayCurTime / displayTotalDur) * 100)) : 0
  const playheadPct = origDur > 0 ? Math.min(100, Math.max(0, (currentTime / origDur) * 100)) : scrubPct

  const curSentenceIdx = isOriginalTimeline ? sentenceIndexAt(sentences, currentTime) : -1
  const curSentence = curSentenceIdx >= 0 ? sentences[curSentenceIdx] : null
  const inSpeech = Boolean(curSentence && currentTime >= (curSentence.start || 0) - 0.1 && currentTime <= (curSentence.end || 0) + 0.3)
  playbackMetaRef.current = { isOriginalTimeline, isPreviewCut, displayTotalDur, origDur, sentences, curSentenceIdx, inSpeech }

  // 播放时自动滚动逐句列表跟随
  const scrollRowIntoView = useCallback(idx => {
    const container = linesRef.current
    if (!container || !container.offsetParent || idx < 0) return
    if (Date.now() - lastWheelAt.current < 2000) return
    const row = container.querySelector(`[data-line-idx="${idx}"]`)
    if (!row) return
    const top = row.offsetTop
    const h = container.clientHeight
    if (top < container.scrollTop + 8 || top + row.offsetHeight > container.scrollTop + h - 8) {
      container.scrollTo({ top: Math.max(0, top - h / 2 + row.offsetHeight / 2), behavior: 'smooth' })
    }
  }, [])

  useEffect(() => {
    if (curSentenceIdx >= 0 && (tab === 'review' || tab === 'lines')) {
      scrollRowIntoView(curSentenceIdx)
    }
  }, [curSentenceIdx, tab, scrollRowIntoView])

  const seekToOriginal = useCallback((seconds, autoplay = false, allowDeleted = false) => {
    if (current?.processing) {
      showToast('当前版本仍在处理中')
      return
    }
    let target = Math.max(0, Number(seconds) || 0)
    if (!allowDeleted && activeSkipRanges.length) {
      for (const [a, b] of activeSkipRanges) {
        if (target >= a && target < b) target = b + 0.01
      }
    }
    const v = videoRef.current
    if (v && v.readyState >= 1) {
      const cap = Math.max(0, (v.duration || rawTotalDur || target) - 0.05)
      v.currentTime = Math.min(target, cap)
      setCurrentTime(v.currentTime)
      if (autoplay) v.play().catch(() => showToast('暂时无法播放这段视频'))
    } else {
      pendingSeekRef.current = { time: target, autoplay }
      setCurrentTime(target)
    }
  }, [current?.processing, activeSkipRanges, rawTotalDur, showToast])

  const togglePlay = useCallback(() => {
    if (current?.processing) {
      showToast('处理完成后即可播放')
      return
    }
    const v = videoRef.current
    if (!v || !src) return
    if (v.paused || v.ended) {
      if (v.ended || (displayTotalDur > 0 && displayCurTime >= displayTotalDur - 0.08)) {
        v.currentTime = 0
      }
      v.play().catch(() => showToast('暂时无法播放这段视频'))
    } else {
      v.pause()
    }
  }, [current?.processing, src, displayTotalDur, displayCurTime, showToast])

  const playFromSentence = useCallback(idx => {
    const line = sentences[idx]
    if (!line) return
    const isDel = deletedSet.has(idx)
    if (!isOriginalTimeline || current?.processing) {
      const targetVersion = isDel ? 'original' : (displayVersions.some(v => v.id === 'preview-cut') ? 'preview-cut' : 'original')
      pendingSeekRef.current = { time: line.start || 0, autoplay: true }
      setChoice(targetVersion)
      return
    }
    if (isDel && isPreviewCut) {
      pendingSeekRef.current = { time: line.start || 0, autoplay: true }
      setChoice('original')
      return
    }
    seekToOriginal(line.start || 0, true, isDel)
  }, [sentences, deletedSet, isOriginalTimeline, current?.processing, displayVersions, isPreviewCut, seekToOriginal])

  // 逐句删 / 恢复（乐观更新 + native-edit RPC）
  const applyEdit = useCallback(async (indices, action) => {
    if (busy || !project || !indices.length) return
    const unique = [...new Set(indices)].filter(i => i >= 0 && i < sentences.length).sort((a, b) => a - b)
    if (!unique.length) return
    const nextDeleted = new Set(deletedSet)
    for (const i of unique) {
      if (action === 'cut') nextDeleted.add(i)
      else nextDeleted.delete(i)
    }
    if (nextDeleted.size >= sentences.length) {
      showToast('至少要保留一句')
      return
    }
    setBusy(true)
    setError('')
    setOptimisticDeleted([...nextDeleted])
    try {
      await call({
        op: 'native-edit',
        id: object.id,
        ...(sessionId && { sessionId }),
        indices: unique,
        action,
        revision: project.revision,
        operationId: crypto.randomUUID(),
      })
      await refresh()
      setSelection({ indices: [], anchor: unique[unique.length - 1] })
    } catch (err) {
      setOptimisticDeleted(null)
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }, [busy, project, sentences.length, deletedSet, call, object.id, sessionId, refresh, showToast])

  const targetIndices = useCallback(() => {
    if (selection.indices.length) return selection.indices
    if (focusIdx != null) return [focusIdx]
    return []
  }, [selection.indices, focusIdx])

  const quoteLines = useCallback(() => {
    const ids = targetIndices().length ? [...targetIndices()].sort((a, b) => a - b) : (curSentenceIdx >= 0 ? [curSentenceIdx] : [])
    if (!ids.length) return
    const text = ids.map(i => `第 ${i + 1} 句「${bare(sentences[i]?.text)}」`).join(' ')
    suggest(text)
    showToast('已写进对话输入框')
  }, [targetIndices, curSentenceIdx, sentences, suggest, showToast])

  // 逐句列表键盘交互（与 dir-1.html 1:1 对齐）
  const onLinesKeyDown = event => {
    if (event.isComposing) return
    const key = event.key
    if (key === 'Escape') {
      event.preventDefault()
      setSelection({ indices: [], anchor: focusIdx })
      return
    }
    if (key === 'Backspace' || key === 'Delete') {
      event.preventDefault()
      const ids = targetIndices()
      if (ids.length) void applyEdit(ids, event.shiftKey ? 'restore' : 'cut')
      return
    }
    if ((key === 'q' || key === 'Q') && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      quoteLines()
      return
    }
    if (key === ' ') {
      if (event.target?.tagName === 'BUTTON') return
      event.preventDefault()
      togglePlay()
      return
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!sentences.length) return
      event.preventDefault()
      const base = focusIdx ?? (curSentenceIdx >= 0 ? curSentenceIdx : -1)
      const next = Math.max(0, Math.min(sentences.length - 1, base + (key === 'ArrowDown' ? 1 : -1)))
      if (event.shiftKey) {
        const anchor = selection.anchor ?? focusIdx ?? next
        const lo = Math.min(anchor, next)
        const hi = Math.max(anchor, next)
        setSelection({ anchor, indices: Array.from({ length: hi - lo + 1 }, (_, k) => lo + k) })
      } else {
        setSelection(prev => ({ indices: prev.indices, anchor: next }))
      }
      setFocusIdx(next)
      scrollRowIntoView(next)
      return
    }
    if (key === 'Enter' && focusIdx != null) {
      event.preventDefault()
      playFromSentence(focusIdx)
    }
  }

  // 进度条拖动
  const scrubAtClientX = useCallback(clientX => {
    const el = scrubRef.current
    if (!el || !displayTotalDur || current?.processing) return
    const rect = el.getBoundingClientRect()
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const edited = pct * displayTotalDur
    const rawSec = isPreviewCut ? toOriginalTime(edited, activeSkipRanges) : edited
    seekToOriginal(rawSec, false, !isPreviewCut)
  }, [displayTotalDur, current?.processing, isPreviewCut, activeSkipRanges, seekToOriginal])

  // 句段缩略条点击跳转
  const onRibbonClick = event => {
    const track = ribbonTrackRef.current
    if (!track || !origDur) return
    const rect = track.getBoundingClientRect()
    const pct = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const sec = pct * origDur
    if (!isOriginalTimeline) {
      const targetVer = displayVersions.some(v => v.id === 'preview-cut') ? 'preview-cut' : 'original'
      pendingSeekRef.current = { time: sec, autoplay: false }
      setChoice(targetVer)
      return
    }
    seekToOriginal(sec, false, !isPreviewCut)
  }

  // 按需验片扫描 RPC
  const runQaScan = async () => {
    if (qaScanning) return
    setQaScanning(true)
    setQaScanError('')
    try {
      const res = await call({ op: 'native-qa-scan', id: object.id, ...(sessionId && { sessionId }) })
      if (res?.qa) setQaScanResult(res.qa)
      else if (res && (res.richness || res.phoneCheck || res.conclusion || res.stills || res.shots)) setQaScanResult(res)
      await refresh().catch(() => {})
    } catch (err) {
      setQaScanError(err.message || '暂时无法完成验片扫描。')
    } finally {
      setQaScanning(false)
    }
  }

  // 验片数据
  const qa = qaScanResult || result?.qa || null
  const richnessRows = qa?.richness?.rows || []
  const richnessWindow = Number(qa?.richness?.window) || 2.5
  const richnessStats = useMemo(() => {
    if (!richnessRows.length) return null
    const vals = richnessRows.map(r => Number(r.change) || 0)
    const mean = qa.richness.mean != null ? Number(qa.richness.mean) : vals.reduce((a, b) => a + b, 0) / vals.length
    const maxVal = qa.richness.max != null ? Number(qa.richness.max) : Math.max(...vals)
    const maxIdx = vals.indexOf(Math.max(...vals))
    const maxRow = richnessRows[maxIdx]
    const maxRange = qa.richness.maxRange || (maxRow ? `${maxRow.start}–${maxRow.end} 秒` : '')
    const yMax = Math.max(2, Math.ceil(maxVal))
    return { mean, maxVal, maxRange, yMax }
  }, [qa, richnessRows])

  const activeBarIdx = richnessRows.length
    ? Math.min(richnessRows.length - 1, Math.max(0, Math.floor(currentTime / richnessWindow)))
    : -1

  // 关键帧 / 素材数据
  const assets = result?.assets || []
  const stills = qa?.stills || []
  const qaFrames = qa?.shots || qa?.marks || []
  const imageThumbs = useMemo(() => {
    const items = []
    for (const s of stills) {
      const img = resolveMediaHref(s.image || s.file || s.path)
      if (img) items.push({ src: img, label: s.label || s.title || '静帧' })
    }
    for (const a of assets) {
      if (a.kind === 'image' && a.file) {
        const img = resolveMediaHref(a.file)
        if (img) items.push({ src: img, label: a.title || '画面' })
      }
    }
    if (qa?.phoneCheck?.image) {
      const img = resolveMediaHref(qa.phoneCheck.image)
      if (img && !items.some(item => item.src === img)) {
        items.unshift({ src: img, label: '封面' })
      }
    }
    return items.slice(0, 8)
  }, [stills, assets, qa?.phoneCheck?.image])

  const fixCount = useMemo(() => sentences.filter((s, idx) => !deletedSet.has(idx) && (s.fixed || s.originalText)).length, [sentences, deletedSet])
  const pendCount = useMemo(() => sentences.filter((s, idx) => !deletedSet.has(idx) && s.suggestion).length, [sentences, deletedSet])

  const downloadHref = generated
    ? src
    : current?.file && /\.mp4$/iu.test(current.file)
      ? fileUrl(current.file)
      : ''
  const downloadName = src && current && (media?.mime === 'video/mp4' || /\.mp4$/iu.test(current.file || ''))
    ? `${object.title || '视频'}-${current.label}.mp4`
    : ''

  const showDiffCard = (tab === 'review' || tab === 'lines') && (sentences.length > 0 || Boolean(result?.editSummary))
  const showPlayer = (tab === 'review' || tab === 'lines') && (displayVersions.length > 0 || object.kind !== 'home')
  const showLinesList = (tab === 'review' || tab === 'lines') && sentences.length > 0

  return (
    <article
      className={`vw-sheet vw-rp-inner${playing ? ' is-playing' : ''}`}
      data-video-object={object.id}
      data-tab={tab}
    >
      {/* 顶栏：4 胶囊页签 + 放大按钮 */}
      <div className="rp-head">
        <div className="b-tabs" role="tablist" aria-label="视频成果页签">
          {RP_TABS.map(item => {
            const on = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                className={`b-tab${on ? ' is-on' : ''}`}
                aria-selected={on}
                data-tab={item.id}
                data-result-parts={item.parts}
                onClick={() => setTab(item.id)}
              >
                <BIcon name={item.icon} size={18} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
        <span className="grow" />
        {narrow && onShowChat && (
          <button type="button" className="b-btn sm secondary" onClick={onShowChat}>对话</button>
        )}
        {onToggleExpand && (
          <button
            type="button"
            className="b-icon-btn"
            title={expanded ? '还原三栏' : '放大'}
            aria-label={expanded ? '还原三栏' : '放大'}
            onClick={onToggleExpand}
          >
            <BIcon name={expanded ? 'shrink' : 'expand'} size={18} />
          </button>
        )}
      </div>

      {/* 环境与报错提示 */}
      {result?.environment && (
        <div className="b-notice info" role="status">
          <BIcon name="alert" size={16} className="sm" />
          <span>{result.environment}</span>
        </div>
      )}
      {error && (
        <div className="b-notice err" role="alert">
          <BIcon name="alert" size={16} className="sm" />
          <span>{error}</span>
        </div>
      )}
      {mediaError && (
        <div className="b-notice err" role="alert">
          <BIcon name="alert" size={16} className="sm" />
          <span>{mediaError}</span>
          <button
            type="button"
            className="b-notice-action"
            onClick={() => { setFailedStream(''); setRetry(v => v + 1) }}
          >
            重试
          </button>
        </div>
      )}

      {/* 改动摘要卡（实录剪辑核心亮点） */}
      {showDiffCard && (
        <div className="dc" aria-label="改动摘要">
          <div className="dc-top">
            <b>{current?.label || '当前剪辑'}</b>
            {origDur > 0 && <span>相对原片 <span className="num">{f1(origDur)}</span> 秒</span>}
          </div>
          <div className="dc-stat">
            <span className="b-stat num">
              <span>{f1(liveEditedDur)}</span>
              <small>秒</small>
            </span>
            {liveCutSeconds > 0.05 && (
              <span className="b-delta down num">−{f1(liveCutSeconds)} 秒</span>
            )}
            <span className="grow" />
            <button
              type="button"
              className="b-btn sm secondary"
              onClick={() => suggest('出剪辑版')}
            >
              出片
            </button>
          </div>
          {sentences.length > 0 && origDur > 0 && (
            <div className="ribbon" onClick={onRibbonClick} title="点击跳转到对应位置">
              <div className="rb-track" ref={ribbonTrackRef}>
                {sentences.map((s, idx) => {
                  const del = deletedSet.has(idx)
                  const isCur = idx === curSentenceIdx
                  const isFix = !del && Boolean(s.fixed || s.originalText)
                  const isPend = !del && Boolean(s.suggestion)
                  const leftPct = Math.max(0, Math.min(100, ((Number(s.start) || 0) / origDur) * 100))
                  const dur = Math.max(0.08, (Number(s.end) || 0) - (Number(s.start) || 0))
                  const widthPct = Math.max(0.5, Math.min(100 - leftPct, (dur / origDur) * 100))
                  const cls = ['seg', del && 'is-del', isFix && 'is-fix', isPend && 'is-pend', isCur && 'is-cur'].filter(Boolean).join(' ')
                  return (
                    <div
                      key={idx}
                      className={cls}
                      style={{ left: leftPct.toFixed(3) + '%', width: `calc(${widthPct.toFixed(3)}% - 1.5px)` }}
                      title={`第 ${idx + 1} 句${del ? ' 已删' : isFix ? ' 已改字' : isPend ? ' 待确认' : ''}`}
                    />
                  )
                })}
                {sentences.map((s, idx) => {
                  if (deletedSet.has(idx) || !s.tighten) return null
                  const leftPct = ((s.tighten.from || 0) / origDur) * 100
                  const widthPct = (((s.tighten.to || 0) - (s.tighten.from || 0)) / origDur) * 100
                  if (widthPct <= 0) return null
                  return (
                    <div
                      key={`cut-${idx}`}
                      className="cut"
                      style={{ left: leftPct.toFixed(3) + '%', width: widthPct.toFixed(3) + '%' }}
                      title={`第 ${idx + 1} 句收紧停顿 ${f1(s.tighten.to - s.tighten.from)} 秒`}
                    />
                  )
                })}
                <div ref={playheadRef} className="playhead" style={{ left: playheadPct.toFixed(3) + '%' }} />
              </div>
            </div>
          )}
          {sentences.length > 0 && (
            <div className="legend">
              <span><i className="sw hatch" />删 {deletedSet.size} 句</span>
              <span><i className="sw" style={{ background: 'var(--bg-tertiary)' }} />留 {sentences.length - deletedSet.size} 句</span>
              {fixCount > 0 && <span><i className="sw" style={{ background: 'var(--chart-2-on)' }} />改 {fixCount} 字</span>}
              {pendCount > 0 && <span><i className="sw" style={{ background: 'var(--chart-8)' }} />待确认 {pendCount}</span>}
            </div>
          )}
        </div>
      )}

      {/* 竖屏 9:16 播放器（审片大画幅 / 逐句紧凑条） */}
      {showPlayer && (
        <div
          className={`player${current?.processing ? ' is-fine' : ''}`}
          data-part={current ? 'player' : undefined}
        >
          <div
            className={`screen${playing ? ' is-playing' : ''}`}
            onClick={togglePlay}
            role="button"
            tabIndex={0}
            aria-label={playing ? '暂停播放' : '开始播放'}
            onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); togglePlay() } }}
          >
            {src ? (
              <video
                ref={videoRef}
                key={mediaVersionId + ':' + (stream ? 'stream' : 'blob')}
                src={src}
                preload="auto"
                playsInline
                onPlay={() => setPlaying(true)}
                onPause={e => { setPlaying(false); setCurrentTime(e.currentTarget.currentTime || 0) }}
                onEnded={e => { setPlaying(false); setCurrentTime(e.currentTarget.currentTime || 0) }}
                onLoadedMetadata={e => {
                  const dur = e.currentTarget.duration || 0
                  if (Number.isFinite(dur) && dur > 0) setMediaDuration(dur)
                  setCurrentTime(e.currentTarget.currentTime || 0)
                }}
                onTimeUpdate={e => {
                  if (!playing) setCurrentTime(e.currentTarget.currentTime || 0)
                }}
                onSeeked={e => setCurrentTime(e.currentTarget.currentTime || 0)}
                onError={() => {
                  if (stream) setFailedStream(stream)
                  else { setSource(null); setMediaError('暂时无法播放这段视频。') }
                }}
              />
            ) : (
              <div className="screen-empty">
                {current && !current.processing && !mediaError ? (
                  <>
                    <span className="b-spinner" aria-hidden="true" />
                    <span>读取视频 {progress}%</span>
                  </>
                ) : (
                  <>
                    <BIcon name="film" size={24} />
                    <span>{current ? current.label : '等待视频'}</span>
                  </>
                )}
              </div>
            )}

            {inSpeech && !current?.processing && (
              <div className="sub">{bare(curSentence.fixed || curSentence.text)}</div>
            )}

            <span className={`b-status rose skip${skipBanner ? ' is-on' : ''}`}>{skipBanner}</span>

            {src && !current?.processing && (
              <button
                type="button"
                className="big-play"
                aria-label="播放"
                onClick={e => { e.stopPropagation(); togglePlay() }}
              >
                <BIcon name="play" size={22} />
              </button>
            )}

            {current?.processing && (
              <div className="fine-cover">
                <span className="b-spinner" aria-hidden="true" />
                <span className="t">{current.label}<br />{result?.progressSteps?.find(s => s.status === 'active')?.label || '后台处理中'}</span>
              </div>
            )}
          </div>

          <div className="pcol">
            {displayVersions.length > 0 && (
              <div className="vers" role="radiogroup" aria-label="视频版本" data-part="strip">
                {displayVersions.map(ver => {
                  const on = current?.id === ver.id
                  const durText = ver.processing
                    ? ver.progressLabel
                    : ver.duration
                      ? `${f1(ver.duration)} 秒`
                      : ''
                  return (
                    <button
                      key={ver.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className={`ver${on ? ' is-on' : ''}`}
                      onClick={() => {
                        if (ver.processing) videoRef.current?.pause()
                        setChoice(ver.id)
                      }}
                    >
                      {ver.processing && <span className="b-spinner" aria-hidden="true" />}
                      <span>{ver.label}</span>
                      {ver.adopted && <span className="b-status lime" style={{ padding: '0 6px', fontSize: 12 }}>采用</span>}
                      {durText && <span className="vd num">{durText}</span>}
                    </button>
                  )
                })}
              </div>
            )}

            {/* 当前句改动状态或视频元信息 */}
            <div className="now">
              {curSentence ? (
                <>
                  <span className="k">第 {curSentenceIdx + 1} 句</span>
                  {deletedSet.has(curSentenceIdx) ? (
                    <span className="it"><span className="b-status rose">删</span><span>剪辑版跳过</span></span>
                  ) : (
                    <>
                      {curSentence.tighten && (
                        <span className="it"><span className="b-status rose">收紧</span><span>停顿 −{f1(curSentence.tighten.to - curSentence.tighten.from)} 秒</span></span>
                      )}
                      {curSentence.originalText && (
                        <span className="it">
                          <span className="b-status lime">改字</span>
                          <s>{curSentence.originalText}</s>
                          <BIcon name="arrow-r" size={14} className="xs" />
                          <span>{curSentence.fixed || curSentence.text}</span>
                        </span>
                      )}
                      {curSentence.suggestion && (
                        <span className="it">
                          <span className="b-status yellow">待定</span>
                          <span>{curSentence.suggestion.to}？</span>
                        </span>
                      )}
                      {!curSentence.tighten && !curSentence.originalText && !curSentence.suggestion && (
                        <span className="none">没有改动</span>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <span className="k">{result?.status || current?.label || '待处理'}</span>
                  <span className="none">
                    {[
                      project?.width && project?.height ? `${project.width}×${project.height}` : '',
                      sentences.length ? `${sentences.length} 句` : '',
                    ].filter(Boolean).join(' ') || '拖入视频或对话驱动剪辑'}
                  </span>
                </>
              )}
            </div>

            {/* 播放控制与进度条 */}
            <div className="tbar">
              <div className="tport">
                <button
                  type="button"
                  className="b-round send"
                  aria-label={playing ? '暂停' : '播放'}
                  disabled={!src || current?.processing}
                  onClick={togglePlay}
                >
                  <BIcon name={playing ? 'pause' : 'play'} size={18} />
                </button>
                <span className="tm num">
                  <span ref={curTimeTextRef}>{clock(displayCurTime)}</span>
                  <span className="tt"> / {clock(displayTotalDur)}</span>
                </span>
                {downloadHref && downloadName && (
                  <a
                    href={downloadHref}
                    download={downloadName}
                    className="b-icon-btn"
                    style={{ marginLeft: 'auto' }}
                    title="下载 MP4"
                    aria-label="下载 MP4"
                  >
                    <BIcon name="download" size={16} className="sm" />
                  </a>
                )}
              </div>
              <div
                ref={scrubRef}
                className="scrub"
                role="slider"
                tabIndex={0}
                aria-label="播放进度"
                aria-valuemin={0}
                aria-valuemax={Math.round(displayTotalDur)}
                aria-valuenow={Math.round(displayCurTime)}
                onPointerDown={e => {
                  if (current?.processing || !src) return
                  draggingScrub.current = true
                  e.currentTarget.setPointerCapture(e.pointerId)
                  scrubAtClientX(e.clientX)
                }}
                onPointerMove={e => { if (draggingScrub.current) scrubAtClientX(e.clientX) }}
                onPointerUp={() => { draggingScrub.current = false }}
                onPointerCancel={() => { draggingScrub.current = false }}
                onKeyDown={e => {
                  if (e.key === 'ArrowLeft') { e.preventDefault(); seekToOriginal(currentTime - 3, false, !isPreviewCut) }
                  if (e.key === 'ArrowRight') { e.preventDefault(); seekToOriginal(currentTime + 3, false, !isPreviewCut) }
                }}
              >
                <div ref={scrubFillRef} className="scrub-fill" style={{ width: scrubPct.toFixed(2) + '%' }} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 页签 1 & 2：逐句列表（有转写）或 审片卡片（复刻/讲解动画/空项目） */}
      {(tab === 'review' || tab === 'lines') && (
        <div className="pane p-lines">
          {showLinesList ? (
            <>
              <div
                ref={linesRef}
                className="lines scroll"
                tabIndex={0}
                role="listbox"
                aria-multiselectable="true"
                aria-label="逐句文稿"
                data-part="sentences"
                onWheel={() => { lastWheelAt.current = Date.now() }}
                onKeyDown={onLinesKeyDown}
              >
                {sentences.map((line, idx) => {
                  const del = deletedSet.has(idx)
                  const sel = selection.indices.includes(idx)
                  const isCur = idx === curSentenceIdx
                  const isFoc = idx === focusIdx
                  const rowCls = ['ln', del && 'is-del', sel && 'is-sel', isCur && 'is-cur', isFoc && 'is-focus'].filter(Boolean).join(' ')
                  const lineDur = Math.max(0, (Number(line.end) || 0) - (Number(line.start) || 0))
                  const displayTime = isPreviewCut
                    ? clock(toEditedTime(Number(line.start) || 0, activeSkipRanges), false)
                    : clock(Number(line.start) || 0, false)
                  const shownText = line.fixed || line.text
                  return (
                    <div
                      key={idx}
                      data-line-idx={idx}
                      className={rowCls}
                      role="option"
                      aria-selected={sel}
                      onClick={event => {
                        if (event.target.closest('button')) return
                        setFocusIdx(idx)
                        linesRef.current?.focus({ preventScroll: true })
                        if (event.shiftKey || event.metaKey || event.ctrlKey) {
                          setSelection(prev => selectionAfterClick(prev, idx, event.shiftKey))
                        } else {
                          const ids = selection.indices.includes(idx) ? selection.indices : [idx]
                          void applyEdit(ids, del ? 'restore' : 'cut')
                        }
                      }}
                    >
                      <span className="ln-no">
                        <span className="n">{idx + 1}</span>
                        <span className="eq" aria-hidden="true"><i /><i /><i /></span>
                        <span className="hv" aria-hidden="true">
                          <BIcon name="scissors" size={14} className="xs s" />
                          <BIcon name="undo" size={14} className="xs r" />
                        </span>
                      </span>
                      <span className="ln-tx">
                        {line.originalText ? (
                          <span className="fix" title={`原文：${line.originalText}`}>
                            {shownText}
                            <BIcon name="check" size={12} className="xs" />
                          </span>
                        ) : (
                          <span>{shownText}</span>
                        )}
                        {line.suggestion && (
                          <button
                            type="button"
                            className="chip"
                            title="写进对话"
                            onClick={e => {
                              e.stopPropagation()
                              suggest(`第 ${idx + 1} 句「${line.suggestion.from}」改成「${line.suggestion.to}」`)
                            }}
                          >
                            {line.suggestion.to}？
                          </button>
                        )}
                      </span>
                      <span className="ln-meta">
                        <span className={`mv num${del || line.tighten ? ' cutv' : ''}`}>
                          {del
                            ? `−${f1(lineDur)} 秒`
                            : line.tighten
                              ? `停顿 −${f1(line.tighten.to - line.tighten.from)} 秒`
                              : displayTime}
                        </span>
                        <button
                          type="button"
                          className="ln-play"
                          title="从这句播"
                          aria-label={`从第 ${idx + 1} 句播`}
                          onClick={e => {
                            e.stopPropagation()
                            playFromSentence(idx)
                          }}
                        >
                          <BIcon name="play" size={12} className="xs" />
                        </button>
                      </span>
                    </div>
                  )
                })}
              </div>
              {tab === 'lines' && (
                <div className="keys">
                  <span><span className="b-kbd">单击</span>删 / 恢复</span>
                  <span><span className="b-kbd">⇧</span>连选</span>
                  <span><span className="b-kbd">⌘</span>多选</span>
                  <span><span className="b-kbd">⌫</span>删</span>
                  <span><span className="b-kbd">⇧⌫</span>恢复</span>
                  <span><span className="b-kbd">Esc</span>取消</span>
                  <span><span className="b-kbd">Q</span>写进对话</span>
                </div>
              )}
            </>
          ) : tab === 'lines' ? (
            <div className="card">
              <div className="card-head">还没有逐句文稿</div>
              <p className="vw-muted" style={{ margin: '6px 0 12px' }}>
                {object.kind === 'clip'
                  ? '把口播或录屏转成带时间戳的逐句文稿后，可以直接点句删减。'
                  : '当前视频还没有逐句转写记录。'}
              </p>
              {object.kind === 'clip' && (
                <button type="button" className="b-btn sm primary" onClick={() => suggest('帮我把这条视频转成逐句文稿')}>
                  开始识别逐句
                </button>
              )}
            </div>
          ) : (
            <div className="pane scroll">
              {/* 讲解动画静帧在审片页直接给快捷确认入口 */}
              {stills.length > 0 && (
                <div className="card">
                  <div className="card-head">
                    <span>静帧比选</span>
                    <span className="sub2">{stills.length} 张竖屏样帧</span>
                  </div>
                  <div className="vw-stills-grid">
                    {stills.slice(0, 3).map((item, idx) => {
                      const img = resolveMediaHref(item.image || item.file || item.path)
                      return (
                        <figure key={idx} className="vw-still-item" onClick={() => img && setLightboxSrc(img)}>
                          {img && <img src={img} alt={item.label || `静帧 ${idx + 1}`} loading="lazy" decoding="async" />}
                          <figcaption>{item.label || `静帧 ${idx + 1}`}</figcaption>
                        </figure>
                      )
                    })}
                  </div>
                  <div className="vw-stills-actions">
                    <button
                      type="button"
                      className="b-btn sm primary"
                      onClick={() => suggest('这版静帧确认了，按这个风格渲染整片。')}
                    >
                      确认这版静帧，渲染整片
                    </button>
                    <button
                      type="button"
                      className="b-btn sm secondary"
                      onClick={() => suggest('静帧我想调整一下：')}
                    >
                      我要调整
                    </button>
                  </div>
                </div>
              )}

              {/* 复刻逐镜清单 */}
              {result?.review?.shots?.length > 0 && (
                <div className="card">
                  <div className="card-head">
                    <span>逐镜方案</span>
                    <span className="sub2">{result.review.shots.length} 镜</span>
                  </div>
                  <ol className="vw-shot-cards" style={{ marginTop: 10 }}>
                    {result.review.shots.map(shot => (
                      <li key={shot.number} className="vw-shot-card">
                        <div className="vw-shot-card-head">
                          <span>第 {shot.number} 镜 {shot.plannedTime}</span>
                          <button type="button" className="b-btn sm secondary" onClick={() => suggest(shot.prompt)}>
                            改这一镜
                          </button>
                        </div>
                        <p>{shot.picture || shot.original || shot.line}</p>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* 章节列表 */}
              {current?.chapters?.length > 0 && (
                <div className="card">
                  <div className="card-head">
                    <span>章节编排</span>
                    <span className="sub2">{current.chapters.length} 章</span>
                  </div>
                  <div className="files" style={{ marginTop: 6, padding: 0 }}>
                    {current.chapters.map((ch, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="file"
                        style={{ textAlign: 'left', width: '100%' }}
                        onClick={() => seekToOriginal(ch.start || 0, true, true)}
                      >
                        <span className="num" style={{ marginLeft: 0 }}>{clock(ch.start || 0, false)}</span>
                        <span>{ch.title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 空状态卡片 */}
              {!stills.length && !result?.review?.shots?.length && !current?.chapters?.length && (
                <div className="card">
                  <div className="card-head">{result?.status || (current ? current.label : '准备开始')}</div>
                  <p className="vw-muted" style={{ margin: '6px 0 0' }}>
                    {object.kind === 'home'
                      ? '把原片拖进对话，或从左侧选一条管线开始制作，结果会实时显示在这里。'
                      : '可以在对话里直接提出修改意见，或切到「验片」查看画面检查。'}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 页签 3：验片（四条管线共用验片记录） */}
      {tab === 'qa' && (
        <div className="pane p-qa scroll" data-part="qa">
          {qa?.conclusion && (
            <div className={`b-notice ${qa.status === 'pass' || qa.status === 'ok' ? 'ok' : qa.status === 'fail' || qa.status === 'error' ? 'err' : 'info'}`}>
              <BIcon name={qa.status === 'pass' || qa.status === 'ok' ? 'check' : 'activity'} size={18} />
              <span>{qa.conclusion}</span>
            </div>
          )}

          {qaScanError && (
            <div className="b-notice err" role="alert">
              <BIcon name="alert" size={16} className="sm" />
              <span>{qaScanError}</span>
            </div>
          )}

          {/* 画面变化柱状图 */}
          {richnessRows.length > 0 && richnessStats && (
            <div className="card">
              <div className="card-head">
                <span>画面变化</span>
                <span className="sub2">每 {richnessWindow} 秒</span>
              </div>
              <div className="qa-stat">
                <span className="b-stat num">{richnessStats.mean.toFixed(2)}</span>
                <span>均值，最高 {richnessStats.maxVal.toFixed(2)}{richnessStats.maxRange ? `（${richnessStats.maxRange}）` : ''}</span>
              </div>
              <div className="chart">
                <div className="yax num">
                  <span>{richnessStats.yMax}</span>
                  <span>{richnessStats.yMax / 2}</span>
                  <span>0</span>
                </div>
                <div className="bars" style={{ gridTemplateColumns: `repeat(${richnessRows.length}, 1fr)` }}>
                  {richnessRows.map((row, idx) => {
                    const pct = Math.max(4, Math.min(100, ((Number(row.change) || 0) / richnessStats.yMax) * 100))
                    return (
                      <div
                        key={idx}
                        className={`bar${idx === activeBarIdx ? ' is-cur' : ''}`}
                        title={`${row.start}–${row.end} 秒  ${Number(row.change).toFixed(2)}`}
                        onClick={() => {
                          setTab('review')
                          requestAnimationFrame(() => seekToOriginal(row.start, false, !isPreviewCut))
                        }}
                      >
                        <i style={{ height: pct.toFixed(1) + '%' }} />
                      </div>
                    )
                  })}
                </div>
              </div>
              <div className="xax num">
                <span>0 秒</span>
                <span>{Math.round((richnessRows[richnessRows.length - 1]?.end || 0) / 3)}</span>
                <span>{Math.round((richnessRows[richnessRows.length - 1]?.end || 0) * 2 / 3)}</span>
                <span>{Math.round(richnessRows[richnessRows.length - 1]?.end || 0)}</span>
              </div>
            </div>
          )}

          {/* 390px 手机小屏检查 */}
          {qa?.phoneCheck && (
            <div className="card phone-row">
              <div className="phone" onClick={() => { const img = resolveMediaHref(qa.phoneCheck.image); if (img) setLightboxSrc(img) }} style={{ cursor: 'pointer' }}>
                {resolveMediaHref(qa.phoneCheck.image) && (
                  <img src={resolveMediaHref(qa.phoneCheck.image)} alt={`封面缩到 ${qa.phoneCheck.width || 390} 宽`} loading="lazy" decoding="async" />
                )}
              </div>
              <div className="phone-info">
                <b>手机小屏检查</b>
                <span>缩到 {qa.phoneCheck.width || 390} 宽实看</span>
                <span className={`b-status ${qa.phoneCheck.passed === false ? 'rose' : 'lime'}`}>
                  <BIcon name={qa.phoneCheck.passed === false ? 'alert' : 'check'} size={14} className="xs" />
                  <span>{qa.phoneCheck.label || (qa.phoneCheck.passed === false ? '字幕字号偏小' : '字幕字号够大')}</span>
                </span>
              </div>
            </div>
          )}

          {/* 讲解动画 3 张静帧比选 */}
          {stills.length > 0 && (
            <div className="card">
              <div className="card-head">
                <span>静帧比选</span>
                <span className="sub2">{stills.length} 张</span>
              </div>
              <div className="vw-stills-grid">
                {stills.map((item, idx) => {
                  const img = resolveMediaHref(item.image || item.file || item.path)
                  return (
                    <figure key={idx} className="vw-still-item" onClick={() => img && setLightboxSrc(img)}>
                      {img && <img src={img} alt={item.label || `静帧 ${idx + 1}`} loading="lazy" decoding="async" />}
                      <figcaption>{item.label || `静帧 ${idx + 1}`}</figcaption>
                    </figure>
                  )
                })}
              </div>
              <div className="vw-stills-actions">
                <button
                  type="button"
                  className="b-btn sm primary"
                  onClick={() => suggest('这版静帧确认了，请按这个风格渲染整片。')}
                >
                  确认这版静帧，渲染整片
                </button>
                <button
                  type="button"
                  className="b-btn sm secondary"
                  onClick={() => suggest('静帧我想调整一下：')}
                >
                  我要调整
                </button>
              </div>
            </div>
          )}

          {/* 逐镜 / 卡点核验帧 */}
          {qaFrames.length > 0 && (
            <div className="card">
              <div className="card-head">
                <span>逐镜与卡点核验</span>
                <span className="sub2">{qaFrames.length} 帧</span>
              </div>
              <div className="vw-qa-frames">
                {qaFrames.map((frame, idx) => {
                  const img = resolveMediaHref(frame.image || frame.file || frame.path)
                  const label = frame.label || frame.word || `第 ${idx + 1} 帧`
                  const at = frame.time != null ? `${f1(frame.time)} 秒` : (frame.at || '')
                  return (
                    <button
                      key={idx}
                      type="button"
                      className="vw-qa-frame"
                      onClick={() => suggest(`${label}${at ? `（${at}）` : ''}我想微调：`)}
                    >
                      {img && <img src={img} alt={label} loading="lazy" decoding="async" />}
                      <span>{label}</span>
                      {at && <span className="num">{at}</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* 无验片数据时的按需验片入口 */}
          {!richnessRows.length && !qa?.phoneCheck && !stills.length && !qaFrames.length && (
            <div className="card">
              <div className="card-head">验片检查</div>
              <p className="vw-muted" style={{ margin: '6px 0 12px' }}>
                检查画面变化停滞、390 宽手机小屏字幕清晰度与卡点帧。
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {current && !current.processing && (
                  <button
                    type="button"
                    className="b-btn sm primary"
                    disabled={qaScanning}
                    onClick={runQaScan}
                  >
                    {qaScanning ? <span className="b-spinner" aria-hidden="true" /> : <BIcon name="activity" size={16} className="sm" />}
                    <span>{qaScanning ? '正在扫描…' : '开始验片扫描'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="b-btn sm secondary"
                  onClick={() => suggest('帮我对当前视频做一次验片检查')}
                >
                  在对话里验片
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 页签 4：素材 */}
      {tab === 'assets' && (
        <div className="pane p-assets scroll" data-part="assets">
          {imageThumbs.length > 0 && (
            <div className="as-grid">
              {imageThumbs.map((item, idx) => (
                <figure key={idx} className="as-item" onClick={() => setLightboxSrc(item.src)} style={{ cursor: 'pointer' }}>
                  <img src={item.src} alt={item.label} loading="lazy" decoding="async" />
                  <figcaption>{item.label}</figcaption>
                </figure>
              ))}
            </div>
          )}

          {(origDur > 0 || sentences.length > 0 || richnessRows.length > 0) && (
            <div className="card files">
              {origDur > 0 && (
                <div className="file">
                  <BIcon name="film" size={18} />
                  <span>原片</span>
                  <span className="num">
                    {f1(origDur)} 秒{project?.width && project?.height ? ` ${project.width}×${project.height}` : ''}
                  </span>
                </div>
              )}
              {sentences.length > 0 && (
                <div className="file">
                  <BIcon name="file" size={18} />
                  <span>转写文稿</span>
                  <span className="num">{sentences.length} 句</span>
                </div>
              )}
              {richnessRows.length > 0 && (
                <div className="file">
                  <BIcon name="activity" size={18} />
                  <span>画面变化采样</span>
                  <span className="num">{richnessRows.length} 个值</span>
                </div>
              )}
            </div>
          )}

          {assets.length > 0 ? (
            <div className="card files">
              <PlayableAssets assets={assets} />
            </div>
          ) : object.kind === 'home' ? (
            <VideoPages page="assets" call={call} suggest={suggest} />
          ) : (
            !imageThumbs.length && !origDur && (
              <div className="card">
                <p className="vw-muted" style={{ margin: 0 }}>这段对话还没有关联的视频、声音或图片素材。</p>
              </div>
            )
          )}
        </div>
      )}

      {/* 侧栏入口：竖屏画风库 */}
      {tab === 'styles' && (
        <section className="pane scroll" data-part="style">
          <VideoPages page="styles" call={call} suggest={suggest} />
        </section>
      )}

      {/* 静帧放大预览 */}
      {lightboxSrc && (
        <div className="vw-lightbox" role="dialog" aria-modal="true" aria-label="画面预览" onClick={() => setLightboxSrc('')}>
          <img src={lightboxSrc} alt="放大预览" />
        </div>
      )}

      {/* 轻反馈胶囊 */}
      {toastMsg && <div className="vw-toast" role="status" aria-live="polite">{toastMsg}</div>}
    </article>
  )
}
