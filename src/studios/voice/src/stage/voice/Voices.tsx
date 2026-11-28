/**
 * 声音 · 音色库。
 *
 * 分两组：我的声音（克隆音色，带训练三态）、公共音色。
 * 有样本的音色可试听，播放进度以实际音频为准。
 * 点卡片本身是「用这个声音」，往对话里写一句；试听键单独占一个圆钮。
 *
 * 我的声音三态：
 *   empty    —— 还没录，给一张「录一段样本」的虚线卡
 *   training —— 校音中，带百分比
 *   ready    —— 可以用了
 *
 * 界面文字按茂宇的规矩写：像编辑在说话，不出现仪器黑话。
 * 组件名、data-testid、注释里保留技术叫法。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { MotionStyle } from 'framer-motion'
import { Check, Mic, Pause, Play, Plus, ShieldCheck } from 'lucide-react'
import { mediaUrl, SAY } from '../voice-model.js'

/* ── 形状 ─────────────────────────────────────────────────────── */

export type VoiceStatus = 'empty' | 'training' | 'ready'

export interface VoiceItem {
  id: string
  name: string
  /** 一行小字：样本多少秒、授权、语速。 */
  note?: string
  /** 气质标签，两三个词，短。 */
  tags?: string[]
  status?: VoiceStatus
  /** 校音进度，0–1。status === 'training' 时用。 */
  progress?: number
  /** 校音还要多久，给人看的句子。 */
  eta?: string
  /** 样本秒数。 */
  sampleSec?: number
  /** 语速，1.0×。 */
  speed?: number
  /** 是否正被某段旁白用着。 */
  inUse?: boolean
  preview?: string
  previewing?: boolean
}

export interface VoicesState {
  mine?: VoiceItem[]
  shared?: VoiceItem[]
  /** 授权与训练的一句话，放在页脚。 */
  authorization?: string
}

export interface VoicesActions {
  /** 点了卡片：用这个声音（往对话里写一句）。 */
  onUseVoice?: (voice: VoiceItem) => void
  /** 「录一段样本」或「再做一个我的声音」。 */
  onRecordSample?: (voice?: VoiceItem) => void
}

export interface VoicesProps {
  state?: VoicesState
  actions?: VoicesActions
  className?: string
  style?: CSSProperties
}

/* ── 默认内容 ─────────────────────────────────────────────────── */

const DEMO_MINE: VoiceItem[] = [
  {
    id: 'mine-1',
    name: '我的声音',
    note: '42 秒样本 · 已授权 · 11月17日校好',
    tags: ['沉稳', '偏慢', '讲故事'],
    status: 'ready',
    sampleSec: 42,
    speed: 1,
    inUse: true,
  },
  {
    id: 'mine-2',
    name: '我的声音 · 第二版',
    note: '18 秒已经录进去了 · 授权已经勾过',
    tags: ['偏亮'],
    status: 'training',
    progress: 0.68,
    eta: '大概还要 3 分钟',
  },
  {
    id: 'mine-3',
    name: '还没起名字',
    note: '1 分钟，读一段字就行',
    status: 'empty',
  },
]

const DEMO_SHARED: VoiceItem[] = [
  {
    id: 'pub-1',
    name: '沉稳男声',
    note: '公共音色 · 不用授权 · 语速 1.0×',
    tags: ['克制'],
    speed: 1,
  },
  {
    id: 'pub-2',
    name: '温柔女声',
    note: '公共音色 · 不用授权 · 语速 1.1×',
    tags: ['贴近'],
    speed: 1.1,
  },
  {
    id: 'pub-3',
    name: '清亮女声',
    note: '公共音色 · 不用授权 · 语速 1.0×',
    tags: ['利落'],
    speed: 1,
  },
  {
    id: 'pub-4',
    name: '电台男声',
    note: '公共音色 · 不用授权 · 语速 0.9×',
    tags: ['低', '夜里'],
    speed: 0.9,
  },
]

type Preview = { id: string; phase: 'loading' | 'playing' | 'failed'; seconds: number; duration: number }

/* ── 小工具 ───────────────────────────────────────────────────── */

const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' }

/** framer-motion 的 style 类型和 CSSProperties 打架，转一下。 */
const ms = (s: CSSProperties): MotionStyle => s as unknown as MotionStyle

function pct(v?: number): string {
  if (v == null) return '0%'
  return `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%`
}

/* ── 组件 ─────────────────────────────────────────────────────── */

export default function Voices({ state, actions, className, style }: VoicesProps) {
  const mine = state?.mine ?? DEMO_MINE
  const shared = state?.shared ?? DEMO_SHARED
  const authorization =
    state?.authorization ?? '我的声音来自你自己录的样本。授权只做这一个声音，随时可以收回。'

  const [preview, setPreview] = useState<Preview | null>(null)
  const activeAudio = useRef<{ id: string; element: HTMLAudioElement } | null>(null)
  const stopAudio = useCallback(() => {
    const active = activeAudio.current
    activeAudio.current = null
    active?.element.pause()
  }, [])
  useEffect(() => stopAudio, [stopAudio])

  // 没录的那一条也算一个位子，计数里一并说着，别让三张卡摆着却只写 2
  const mineCount = useMemo(() => mine.length, [mine])

  const toggle = useCallback(
    (v: VoiceItem) => {
      if (activeAudio.current?.id === v.id) {
        stopAudio()
        setPreview(null)
        return
      }
      const src = mediaUrl(v.preview)
      if (!src) return
      stopAudio()
      setPreview({ id: v.id, phase: 'loading', seconds: 0, duration: 0 })
      const element = new Audio(src)
      activeAudio.current = { id: v.id, element }
      const current = () => activeAudio.current?.element === element
      const clear = () => {
        if (!current()) return
        stopAudio()
        setPreview(null)
      }
      const fail = () => {
        if (!current()) return
        stopAudio()
        setPreview({ id: v.id, phase: 'failed', seconds: 0, duration: 0 })
      }
      const update = (phase: 'loading' | 'playing') => {
        if (!current()) return
        setPreview({ id: v.id, phase, seconds: element.currentTime, duration: Number.isFinite(element.duration) ? element.duration : 0 })
      }
      element.onplaying = () => update('playing')
      element.ontimeupdate = () => {
        if (!element.paused && element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) update('playing')
      }
      element.onwaiting = () => update('loading')
      element.onended = clear
      element.onpause = clear
      element.onerror = fail
      element.play().catch(fail)
    },
    [stopAudio],
  )

  const accent = 'var(--stage-c-accent)'

  return (
    <div
      className={className}
      data-testid="bench-voice-voices"
      style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0, minHeight: 0, ...style }}
    >
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <p className="bench-sub">点卡片，对话里就写上一句「旁白用这个声音」。</p>
        </div>
      </header>

      {/* ── 我的声音 ─────────────────────────────────────── */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
        <div style={groupHead}>
          <h4 style={groupTitle}>
            我的声音
            <span style={{ ...groupCount, ...num }}>{mineCount}</span>
          </h4>
          <button
            type="button"
            data-testid="voices-add"
            onClick={() => actions?.onRecordSample?.()}
            style={ghostBtn}
          >
            <Plus size={13} />
            再做一个我的声音
          </button>
        </div>

        <div style={grid}>
          <AnimatePresence initial={false}>
            {mine.map((v) => {
              if (v.status === 'empty') return <RecordCard key={v.id} voice={v} onPick={actions?.onRecordSample} />
              return (
                <VoiceCard
                  key={v.id}
                  voice={v}
                  preview={preview?.id === v.id ? preview : null}
                  accent={accent}
                  onToggle={() => toggle(v)}
                  onUse={() => actions?.onUseVoice?.(v)}
                />
              )
            })}
          </AnimatePresence>
        </div>
      </section>

      {/* ── 公共音色 ─────────────────────────────────────── */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
        <div style={groupHead}>
          <h4 style={groupTitle}>
            公共音色
            <span style={{ ...groupCount, ...num }}>{shared.length}</span>
          </h4>
        </div>

        {shared.length === 0 && <p style={emptyHint}>公共音色还没进来。等有人放进去，这里就会排上。</p>}
        <div style={grid}>
          {shared.map((v) => (
            <VoiceCard
              key={v.id}
              voice={v}
              preview={preview?.id === v.id ? preview : null}
              accent={accent}
              onToggle={() => toggle(v)}
              onUse={() => actions?.onUseVoice?.(v)}
            />
          ))}
        </div>
      </section>

      <footer style={foot}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={13} style={{ color: 'var(--stage-c-ink-3)', flex: 'none' }} />
          <span>{authorization}</span>
        </span>
      </footer>
    </div>
  )
}

/* ── 一张音色卡 ───────────────────────────────────────────────── */

function VoiceCard({
  voice,
  preview,
  accent,
  onToggle,
  onUse,
}: {
  voice: VoiceItem
  preview: Preview | null
  accent: string
  onToggle: () => void
  onUse: () => void
}) {
  const training = voice.status === 'training'
  const ready = voice.status === 'ready'
  const usable = !training
  const hasSample = Boolean(mediaUrl(voice.preview))
  const playing = preview?.phase === 'playing'
  const loading = preview?.phase === 'loading'
  const active = playing || loading
  const previewEnabled = usable && (hasSample || active)
  const previewLabel = training ? '校音中，还不能试听'
    : loading ? '停止加载试听' : playing ? '停止试听'
    : hasSample ? '试听' : voice.previewing ? '试听生成中' : '暂无试听'
  const feedback = !usable ? '' : preview?.phase === 'failed' ? '试听失败，可重试'
    : loading ? '正在加载试听' : !hasSample ? previewLabel : ''

  return (
    <motion.div
      layout="position"
      data-testid="voice-card"
      data-voice-id={voice.id}
      data-status={voice.status ?? 'public'}
      style={ms({
        ...card,
        cursor: usable ? 'pointer' : 'default',
        opacity: training ? 0.86 : 1,
        borderColor: voice.inUse ? 'var(--stage-c-accent-line)' : 'var(--stage-c-line)',
        background: voice.inUse ? 'var(--stage-c-accent-soft)' : 'var(--stage-c-surface)',
      })}
      whileHover={usable ? { y: -1 } : undefined}
      transition={{ duration: 0.16 }}
      onClick={() => usable && onUse()}
      role={usable ? 'button' : undefined}
      tabIndex={usable ? 0 : undefined}
      onKeyDown={(e) => {
        if (!usable || e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onUse()
        }
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
        <button
          type="button"
          data-testid="voice-preview"
          data-playing={playing ? '1' : '0'}
          aria-label={`${previewLabel} · ${voice.name}`}
          title={usable && !hasSample && !voice.previewing ? SAY.previewMissing : previewLabel}
          disabled={!previewEnabled}
          onClick={(e) => {
            e.stopPropagation()
            onToggle()
          }}
          style={{
            ...playBtn,
            cursor: previewEnabled ? 'pointer' : 'not-allowed',
            color: playing ? '#fff' : previewEnabled ? accent : 'var(--stage-c-ink-3)',
            background: playing ? accent : previewEnabled ? 'var(--stage-c-accent-soft)' : 'var(--stage-c-soft)',
            borderColor: playing ? accent : previewEnabled ? 'var(--stage-c-accent-line)' : 'var(--stage-c-line)',
          }}
        >
          {active ? <Pause size={12} /> : <Play size={12} style={{ marginLeft: 1 }} />}
        </button>

        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={nameRow}>
            <strong style={name}>{voice.name}</strong>
            {voice.inUse && (
              <span
                data-testid="voice-in-use"
                style={{
                  ...badge,
                  color: accent,
                  background: 'var(--stage-c-surface)',
                  borderColor: 'var(--stage-c-accent-line)',
                }}
              >
                正在用
              </span>
            )}
            {ready && !voice.inUse && (
              <span data-testid="voice-state" style={{ ...badge, color: 'var(--stage-c-ink-2)', background: 'var(--stage-c-soft)', borderColor: 'var(--stage-c-line)' }}>
                <Check size={10} /> 可以用了
              </span>
            )}
            {training && (
              <span data-testid="voice-state" style={{ ...badge, color: 'var(--stage-warn, #a4620f)', background: 'var(--stage-warn-soft, #fdf4e7)', borderColor: 'color-mix(in oklab, var(--stage-warn) 30%, var(--stage-c-surface))' }}>
                校音中
              </span>
            )}
          </div>
          {voice.note && <div style={note}>{voice.note}</div>}
          {feedback && <span role="status" style={note}>{feedback}</span>}
        </div>
      </div>

      {voice.tags && voice.tags.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 10 }}>
          {voice.tags.map((t) => (
            <span key={t} style={tagChip}>
              {t}
            </span>
          ))}
          {voice.speed != null && (
            <span style={{ ...tagChip, ...num, color: 'var(--stage-c-ink-3)' }}>语速 {voice.speed.toFixed(1)}×</span>
          )}
          {voice.sampleSec != null && (
            <span style={{ ...tagChip, ...num, color: 'var(--stage-c-ink-3)' }}>样本 {voice.sampleSec} 秒</span>
          )}
        </div>
      )}

      {preview?.phase === 'playing' && (
        <div data-testid="voice-preview-progress" style={{ marginTop: 10 }}>
          {preview.duration > 0 && <div style={barTrack}>
            <div style={{ ...barFill, background: accent, width: pct(preview.seconds / preview.duration) }} />
          </div>}
          <p style={{ ...note, marginTop: 6 }}>正在试听{preview.duration > 0 && ` · ${preview.duration.toFixed(1)} 秒`}</p>
        </div>
      )}

      {training && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 5 }}>
            <span style={{ ...num, fontSize: 11.5, fontWeight: 600, color: 'var(--stage-c-ink)' }}>
              {pct(voice.progress)}
            </span>
            <span style={{ fontSize: 10.5, color: 'var(--stage-c-ink-3)' }}>{voice.eta ?? '正在校音'}</span>
          </div>
          <div style={barTrack}>
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: pct(voice.progress) }}
              transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
              style={ms({ ...barFill, background: accent })}
            />
          </div>
        </div>
      )}

    </motion.div>
  )
}

/* ── 录样本的虚线卡 ───────────────────────────────────────────── */

function RecordCard({
  voice,
  onPick,
}: {
  voice: VoiceItem
  onPick?: (voice?: VoiceItem) => void
}) {
  return (
    <motion.div layout="position" style={ms(recordCard)}>
      <div style={{ ...nameRow, flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
        <span style={recordIcon}>
          <Mic size={15} />
        </span>
        <strong style={{ ...name, whiteSpace: 'normal' }}>{voice.name}</strong>
        <div style={note}>{voice.note ?? '1 分钟，读一段字就行'}</div>
      </div>
      <button
        type="button"
        data-testid="voice-record"
        onClick={() => onPick?.(voice)}
        style={{ ...ghostBtn, marginTop: 10, color: 'var(--stage-c-accent)', borderColor: 'var(--stage-c-accent-line)' }}
      >
        <Mic size={12} />
        录一段样本
      </button>
    </motion.div>
  )
}

/* ── 样式 ─────────────────────────────────────────────────────── */

const emptyHint: CSSProperties = {
  margin: 0,
  fontSize: 11,
  lineHeight: 1.6,
  color: 'var(--stage-c-ink-3)',
}

const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(214px, 1fr))',
  gap: 10,
  minWidth: 0,
}

const card: CSSProperties = {
  background: 'var(--stage-c-surface)',
  border: '1px solid var(--stage-c-line)',
  borderRadius: 12,
  padding: '12px 13px 11px',
  minWidth: 0,
}

const recordCard: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  borderRadius: 12,
  padding: '12px 13px 11px',
  minWidth: 0,
  border: '1.5px dashed var(--stage-c-line-2)',
  background: 'transparent',
}

const recordIcon: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 30,
  height: 30,
  borderRadius: 9,
  color: 'var(--stage-c-accent)',
  background: 'var(--stage-c-accent-soft)',
  border: '1px solid var(--stage-c-accent-line)',
}

const playBtn: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 26,
  height: 26,
  flex: 'none',
  borderRadius: 99,
  cursor: 'pointer',
  border: '1px solid var(--stage-c-line-2)',
  padding: 0,
  transition: 'background 140ms, color 140ms',
}

const nameRow: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minWidth: 0,
}

const name: CSSProperties = {
  fontSize: 12.5,
  fontWeight: 600,
  color: 'var(--stage-c-ink)',
  lineHeight: 1.35,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  minWidth: 0,
}

const note: CSSProperties = {
  marginTop: 2,
  fontSize: 10.5,
  lineHeight: 1.5,
  color: 'var(--stage-c-ink-3)',
  fontVariantNumeric: 'tabular-nums',
}

const tagChip: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  height: 19,
  padding: '0 6px',
  borderRadius: 5,
  fontSize: 10,
  color: 'var(--stage-c-ink-2)',
  background: 'var(--stage-c-soft)',
  border: '1px solid var(--stage-c-line)',
  whiteSpace: 'nowrap',
}

const badge: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 3,
  height: 18,
  padding: '0 5px',
  borderRadius: 5,
  fontSize: 9.5,
  fontWeight: 550,
  border: '1px solid var(--stage-c-line)',
  whiteSpace: 'nowrap',
  flex: 'none',
}

const barTrack: CSSProperties = {
  height: 4,
  borderRadius: 99,
  background: 'var(--stage-c-soft)',
  overflow: 'hidden',
}

const barFill: CSSProperties = {
  height: '100%',
  borderRadius: 99,
}

const groupHead: CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  gap: 10,
  flexWrap: 'wrap',
}

const groupTitle: CSSProperties = {
  margin: 0,
  fontSize: 12,
  fontWeight: 600,
  color: 'var(--stage-c-ink)',
  display: 'inline-flex',
  alignItems: 'baseline',
  gap: 6,
}

const groupCount: CSSProperties = {
  fontSize: 10.5,
  fontWeight: 500,
  color: 'var(--stage-c-ink-3)',
}

const ghostBtn: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 26,
  padding: '0 9px',
  marginLeft: 'auto',
  borderRadius: 7,
  fontSize: 11,
  fontFamily: 'inherit',
  color: 'var(--stage-c-ink-2)',
  background: 'transparent',
  border: '1px solid var(--stage-c-line-2)',
  cursor: 'pointer',
}

const foot: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  flexWrap: 'wrap',
  paddingTop: 12,
  borderTop: '1px solid var(--stage-c-line)',
  fontSize: 10.5,
  lineHeight: 1.6,
  color: 'var(--stage-c-ink-3)',
}
