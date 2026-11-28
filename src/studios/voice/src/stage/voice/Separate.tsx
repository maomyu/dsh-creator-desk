/**
 * 声音 · 分离。
 *
 * 一条原片进去，两条轨出来：人声、伴奏。各自一条波形、一个入混音开关、一个试听键。
 * 试听自己管：有文件就放真的，没有就只走进度；点一次放、再点一次暂停，换一轨前一条自己停。
 *
 * 界面文字里不出现仪器黑话；波形只是波形，不叫别的。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { Headphones, Mic2, Music2, Pause, Play, X } from 'lucide-react'
import { createPreviewPlayer } from '../preview-player.js'
import { mediaUrl } from '../voice-model.js'

/* ── 形状 ─────────────────────────────────────────────────────── */

export type TrackId = 'vocal' | 'bgm'
export type SeparateStatus = 'idle' | 'running' | 'ready'

export interface SeparateTrack {
  id: TrackId
  /** 人声 / 伴奏 */
  label: string
  /** 一行说明，例如「从抖音原片里分出来的」。 */
  note?: string
  durationSec?: number
  /** 是否进混音。 */
  inMix?: boolean
  /** 峰值电平，dB。 */
  peakDb?: number
  sizeBytes?: number
  format?: string
  /** 本机文件；有它就能真的放出来。 */
  file?: string
  /** 波形的种子；换一条素材就换一个种子。 */
  seed?: string
}

export interface SeparateSource {
  title?: string
  fileName?: string
  platform?: string
  durationSec?: number
}

export interface SeparateState {
  status?: SeparateStatus
  /** 分开进行中，0–1。 */
  progress?: number
  eta?: string
  source?: SeparateSource
  tracks?: SeparateTrack[]
  separatedAt?: string
  note?: string
  stageLabel?: string
}

export interface SeparateActions {
  /** 正在分开的前半段，叫停。 */
  onCancel?: () => void
}

export interface SeparateProps {
  state?: SeparateState
  actions?: SeparateActions
  className?: string
  style?: CSSProperties
}

/* ── 默认内容 ─────────────────────────────────────────────────── */

const DEMO: Required<Pick<SeparateState, 'source' | 'tracks'>> = {
  source: {
    title: '下班后 30 秒复习法',
    fileName: '下班后30秒复习法_1117.mp4',
    platform: '抖音',
    durationSec: 52,
  },
  tracks: [
    {
      id: 'vocal',
      label: '人声',
      note: '从抖音原片里分出来的',
      durationSec: 52,
      inMix: true,
      peakDb: -5.8,
      sizeBytes: 24.1 * 1024 * 1024,
      format: 'wav · 48kHz',
      seed: 'vocal-1117',
    },
    {
      id: 'bgm',
      label: '伴奏',
      note: '去掉了人声，可以直接当伴奏用',
      durationSec: 52,
      inMix: true,
      peakDb: -12.4,
      sizeBytes: 24.1 * 1024 * 1024,
      format: 'wav · 48kHz',
      seed: 'bgm-1117',
    },
  ],
}

/* ── 试听 ─────────────────────────────────────────────────────── */

/** 没有文件时，走一遍波形用多久，秒。 */
const PREVIEW_SEC: Record<TrackId, number> = { vocal: 5.3, bgm: 5.1 }

type Phase = 'idle' | 'playing' | 'paused'
interface PreviewState {
  track: string | null
  phase: Phase
  pos: number
  src: string
}

const IDLE: PreviewState = { track: null, phase: 'idle', pos: 0, src: '' }

/** 有帧就借用浏览器的帧，没有就退到定时器。 */
const nextFrame = (fn: () => void): number =>
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(fn)
    : (setTimeout(fn, 16) as unknown as number)

const dropFrame = (id: number) => {
  if (typeof requestAnimationFrame === 'function') cancelAnimationFrame(id)
  else clearTimeout(id as unknown as ReturnType<typeof setTimeout>)
}

/* ── 波形 ─────────────────────────────────────────────────────── */

function rng(seed: string): () => number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const BARS = 118

function waveform(id: TrackId, seed: string): number[] {
  const rand = rng(seed + id)
  const out: number[] = []
  for (let i = 0; i < BARS; i++) {
    const t = i / BARS
    let env =
      id === 'vocal'
        ? // 人声：一句一句的，句子之间落下去
          0.34 +
          0.66 *
            (0.5 + 0.5 * Math.sin(t * Math.PI * 5.2 - 1.2)) *
            (0.55 + 0.45 * Math.sin(t * Math.PI * 2.1))
        : // 伴奏：一直铺着，只在开头和收尾轻一点
          0.5 + 0.5 * Math.sin(Math.min(1, t * 1.15) * Math.PI)
    if (id === 'vocal' && (t > 0.31 && t < 0.37)) env = 0.05
    if (id === 'vocal' && (t > 0.66 && t < 0.7)) env = 0.05
    const h = 0.14 + env * 0.86 * (0.45 + rand() * 0.55)
    out.push(Math.min(1, Math.max(0.05, h)))
  }
  return out
}

/* ── 小工具 ───────────────────────────────────────────────────── */

const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' }

function clock(sec?: number): string {
  if (sec == null || !isFinite(sec) || sec <= 0) return '—'
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function megabytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—'
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function pct(v?: number): string {
  return `${Math.round(Math.min(1, Math.max(0, v ?? 0)) * 100)}%`
}

/** 试听到哪儿了：有整条时长就按秒说，没有就说百分比。 */
function previewLine(pos: number, durationSec?: number): string {
  const total = Number(durationSec) || 0
  if (total <= 0) return pct(pos)
  return `${clock(pos * total)} / ${clock(total)}`
}

/* ── 组件 ─────────────────────────────────────────────────────── */

export default function Separate({ state, actions, className, style }: SeparateProps) {
  const status = state?.status ?? 'ready'
  const source = state?.source ?? DEMO.source
  const tracks = state?.tracks ?? DEMO.tracks

  // 试听只截这一小段：按钮、波形、那一行字都按这个状态画
  const [preview, setPreview] = useState<PreviewState>(IDLE)
  const [player] = useState(() => createPreviewPlayer({ onChange: setPreview }))

  // 播放中每帧推一次，让播放头跟着真的声音走
  useEffect(() => {
    if (preview.phase !== 'playing') return
    let live = true
    let id = 0
    const step = () => {
      if (!live) return
      player.tick()
      id = nextFrame(step)
    }
    id = nextFrame(step)
    return () => {
      live = false
      dropFrame(id)
    }
  }, [preview.phase, player])

  // 换素材（重新分开）或者离开画布，声音都要停，不能留在背后响
  const trackSig = tracks.map((t) => `${t.id}:${t.file || ''}`).join('|')
  useEffect(() => { player.stop() }, [trackSig, player])
  useEffect(() => () => player.destroy(), [player])

  const togglePlay = useCallback(
    (track: SeparateTrack) => {
      const file = mediaUrl(track.file)
      const seconds = file ? track.durationSec || PREVIEW_SEC[track.id] : PREVIEW_SEC[track.id]
      player.toggle({ id: track.id, src: file, seconds })
    },
    [player],
  )

  const phaseOf = (id: TrackId): Phase => (preview.track === id ? preview.phase : 'idle')
  const posOf = (id: TrackId): number => (preview.track === id ? preview.pos : 0)

  const accent = 'var(--stage-c-accent)'

  return (
    <div
      className={className}
      data-testid="bench-voice-separate"
      style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0, minHeight: 0, ...style }}
    >
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <h3>人声和伴奏</h3>
        </div>
      </header>

      {/* ── 素材条 ───────────────────────────────────────── */}
      <div style={sourceBar} data-testid="separate-source">
        <span style={sourceIcon}>
          <Mic2 size={14} />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--stage-c-ink)', lineHeight: 1.4 }}>
            《{source.title ?? '这一段'}》
          </div>
          <div style={{ ...num, fontSize: 10.5, color: 'var(--stage-c-ink-3)', marginTop: 2, lineHeight: 1.5 }}>
            {source.fileName ? `原片 · ${clock(source.durationSec)}` : '请把音频或视频发到左边对话'}
            {status === 'ready' && state?.separatedAt ? ` · ${state.separatedAt}分开` : ''}
          </div>
        </div>
      </div>

      {status === 'running' && (
        <div data-testid="separate-progress" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ ...num, fontSize: 11.5, fontWeight: 600 }}>{state?.stageLabel || '正在分离'}</span>
            {actions?.onCancel && <button type="button" data-testid="separate-cancel" onClick={actions.onCancel} style={ghostBtn}>
              <X size={12} />
              停止分离
            </button>}
          </div>
          <progress aria-label={state?.stageLabel || '正在分离'} />
        </div>
      )}

      {status === 'idle' && (
        <div data-testid="separate-idle" style={idleCard}>
          <Headphones size={16} style={{ color: 'var(--stage-c-ink-3)' }} />
          <div>
            <strong style={{ fontSize: 12, fontWeight: 600 }}>还没分开</strong>
            <p style={{ margin: '3px 0 0', fontSize: 11, lineHeight: 1.6, color: 'var(--stage-c-ink-3)' }}>
              {state?.note || '在对话里说「把人声和伴奏分开」。'}
            </p>
          </div>
        </div>
      )}

      {/* ── 两条轨 ───────────────────────────────────────── */}
      {status !== 'idle' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
          {tracks.map((t) => (
            <TrackRow
              key={t.id}
              track={t}
              accent={accent}
              phase={phaseOf(t.id)}
              pos={posOf(t.id)}
              dimmed={status === 'running'}
              onPlay={() => togglePlay(t)}
            />
          ))}
        </div>
      )}


      {preview.phase !== 'idle' && preview.track && (
        <p
          data-testid="separate-preview-note"
          data-phase={preview.phase}
          style={{ margin: 0, fontSize: 11.5, color: 'var(--stage-c-ink-2)' }}
        >
          {preview.phase === 'playing' ? '正在试听' : '已暂停'} ·{' '}
          {tracks.find((t) => t.id === preview.track)?.label ?? ''} ·{' '}
          {previewLine(preview.pos, tracks.find((t) => t.id === preview.track)?.durationSec)}
          {preview.phase === 'paused' ? '，再点一下接着听' : ''}
        </p>
      )}
    </div>
  )
}

/* ── 一条轨 ───────────────────────────────────────────────────── */

function TrackRow({
  track,
  accent,
  phase,
  pos,
  dimmed,
  onPlay,
}: {
  track: SeparateTrack
  accent: string
  phase: Phase
  pos: number
  dimmed: boolean
  onPlay: () => void
}) {
  const seed = track.seed ?? track.id
  const bars = useMemo(() => waveform(track.id, seed), [track.id, seed])
  const Icon = track.id === 'vocal' ? Mic2 : Music2
  const live = phase !== 'idle'
  const label = phase === 'playing' ? '暂停' : phase === 'paused' ? '接着听' : '单独听'
  const downloadUrl = mediaUrl(track.file)
  const extension = /\.([a-z0-9]+)$/iu.exec(track.file || '')?.[1] || 'wav'

  return (
    <section
      data-testid="separate-track"
      data-track={track.id}
      style={{
        background: 'var(--stage-c-surface)',
        border: '1px solid var(--stage-c-line)',
        borderRadius: 12,
        padding: '12px 13px 10px',
        minWidth: 0,
        opacity: dimmed ? 0.5 : 1,
        transition: 'opacity 200ms',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap', minWidth: 0 }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 28,
            height: 28,
            flex: 'none',
            borderRadius: 8,
            color: accent,
            background: 'var(--stage-c-accent-soft)',
            border: '1px solid var(--stage-c-accent-line)',
          }}
        >
          <Icon size={14} />
        </span>

        <div style={{ minWidth: 0, flex: '1 1 170px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 7 }}>
            <strong style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--stage-c-ink)' }}>{track.label}</strong>
            <span style={{ ...num, fontSize: 10.5, color: 'var(--stage-c-ink-3)' }}>
              {clock(track.durationSec)} · {track.peakDb != null ? `${track.peakDb.toFixed(1)} dB` : '—'}
            </span>
          </div>
          {track.note && (
            <div style={{ fontSize: 10.5, color: 'var(--stage-c-ink-3)', marginTop: 2, lineHeight: 1.5 }}>
              {track.note}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginLeft: 'auto', flex: 'none' }}>
          <button
            type="button"
            data-testid="separate-preview"
            data-playing={phase === 'playing' ? '1' : '0'}
            data-phase={phase}
            aria-label={`${label}：${track.label}`}
            onClick={onPlay}
            style={{
              ...smallBtn,
              color: phase === 'playing' ? '#fff' : phase === 'paused' ? accent : 'var(--stage-c-ink)',
              background: phase === 'playing' ? accent : 'var(--stage-c-surface)',
              borderColor: phase === 'idle' ? 'var(--stage-c-line-2)' : accent,
            }}
          >
            {phase === 'playing' ? <Pause size={11} /> : <Play size={11} />}
            {label}
          </button>

        </div>
      </div>

      {/* 波形 */}
      <div
        data-testid="separate-wave"
        style={{
          position: 'relative',
          marginTop: 10,
          height: 40,
          borderRadius: 7,
          background: 'var(--stage-c-soft)',
          overflow: 'hidden',
        }}
      >
        <svg
          viewBox={`0 0 ${BARS} 40`}
          preserveAspectRatio="none"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
          aria-hidden="true"
        >
          {bars.map((h, i) => {
            const bh = h * 30
            const passed = live && i / BARS <= pos
            return (
              <rect
                key={i}
                x={i + 0.16}
                y={20 - bh / 2}
                width={0.6}
                height={bh}
                rx={0.3}
                fill={passed ? accent : 'var(--stage-c-ink-2)'}
                opacity={passed ? 1 : 0.5}
              />
            )
          })}
        </svg>
        {live && (
          <div
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: `${pos * 100}%`,
              width: 1.5,
              background: accent,
              boxShadow: `0 0 6px ${accent}`,
            }}
          />
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 7 }}>
        <span style={{ ...num, fontSize: 9.5, color: 'var(--stage-c-ink-3)' }}>
          {track.format ?? 'wav · 48kHz'} · {megabytes(track.sizeBytes)}
        </span>
        {downloadUrl && <a
          data-testid="separate-download"
          href={downloadUrl}
          download={`${track.label}.${extension}`}
          style={{ ...linkBtn, marginLeft: 'auto' }}
        >
          存到本机
        </a>}
      </div>
    </section>
  )
}

/* ── 样式 ─────────────────────────────────────────────────────── */

const sourceBar: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  padding: '9px 11px',
  borderRadius: 10,
  background: 'var(--stage-c-surface)',
  border: '1px solid var(--stage-c-line)',
  minWidth: 0,
}

const sourceIcon: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 28,
  height: 28,
  flex: 'none',
  borderRadius: 8,
  color: 'var(--stage-c-accent)',
  background: 'var(--stage-c-accent-soft)',
  border: '1px solid var(--stage-c-accent-line)',
}

const idleCard: CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 10,
  padding: '12px 13px',
  borderRadius: 11,
  border: '1.5px dashed var(--stage-c-line-2)',
}

const smallBtn: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 27,
  padding: '0 9px',
  borderRadius: 7,
  fontSize: 10.5,
  fontFamily: 'inherit',
  border: '1px solid var(--stage-c-line-2)',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
}

const ghostBtn: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 27,
  padding: '0 10px',
  borderRadius: 7,
  fontSize: 10.5,
  fontFamily: 'inherit',
  color: 'var(--stage-c-ink-2)',
  background: 'transparent',
  border: '1px solid var(--stage-c-line-2)',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
}

const linkBtn: CSSProperties = {
  border: 'none',
  background: 'none',
  padding: 0,
  fontFamily: 'inherit',
  fontSize: 10.5,
  color: 'var(--stage-c-ink-3)',
  cursor: 'pointer',
}
