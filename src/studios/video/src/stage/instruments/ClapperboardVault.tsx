/**
 * 原片入库台。上面一条打板臂，合上一下，下面的板子记下这一条。
 *
 * 两态：
 *   idle   还没放原片 —— 板子上写着「把这条视频的原片放进来」。
 *   loaded 原片已就位 —— 板子上写着文件名、时长和大小，随时可以换一条。
 *
 * 链接只做登记，不做自动下载：origin 里有链接就显示「链接已登记」，
 * 原片仍然要人从本机放进来。
 *
 * 界面上不出现仪器黑话：只写日常说法。组件名、data-* 里保留技术叫法。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, DragEvent } from 'react'
import { motion } from 'framer-motion'

export interface ClapperOrigin {
  ok: boolean
  url?: string
  platform?: string
}

export interface ClapperboardVaultProps {
  /** 这条视频的链接登记情况。链接进来了也还是要放原片。 */
  origin: ClapperOrigin
  /** 选中 / 拖入本地视频。 */
  onAttach: (file: File) => void
  /** 已放原片的文件名（受控时由外部传入）。 */
  fileName?: string
  /** 已放原片的时长（秒）与大小（字节），有就一并写在板子上。 */
  durationSec?: number
  sizeBytes?: number
  className?: string
  style?: CSSProperties
}

const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' }

const INK = '#f3f1ea'
const INK_DIM = 'rgba(243,241,234,0.56)'
const INK_FAINT = 'rgba(243,241,234,0.34)'
const BOARD = '#141518'
const BOARD_2 = '#1b1c20'

function formatDuration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec <= 0) return '--:--'
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function formatSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function hostOf(url?: string): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url.replace(/^https?:\/\//, '').split('/')[0] ?? ''
  }
}

export default function ClapperboardVault({
  origin,
  onAttach,
  fileName,
  durationSec,
  sizeBytes,
  className,
  style,
}: ClapperboardVaultProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const armTimer = useRef<number | null>(null)
  const closeTimer = useRef<number | null>(null)

  /** 打板臂合拢的瞬间。合上 → 过一会儿再张开。 */
  const [armed, setArmed] = useState(false)
  const [hot, setHot] = useState(false)
  const [local, setLocal] = useState<{ name: string; size: number; dur: number | null } | null>(null)
  const [note, setNote] = useState('')

  useEffect(
    () => () => {
      if (armTimer.current) window.clearTimeout(armTimer.current)
      if (closeTimer.current) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  const clap = useCallback(() => {
    setArmed(true)
    if (armTimer.current) window.clearTimeout(armTimer.current)
    armTimer.current = window.setTimeout(() => setArmed(false), 460)
  }, [])

  const attach = useCallback(
    (file: File | undefined | null) => {
      if (!file) return
      if (file.type && !file.type.startsWith('video/')) {
        setNote('这条不是视频，换一条试试。')
        if (closeTimer.current) window.clearTimeout(closeTimer.current)
        closeTimer.current = window.setTimeout(() => setNote(''), 2600)
        return
      }
      setNote('')
      setLocal({ name: file.name, size: file.size, dur: null })
      onAttach(file)
      clap()

      // 顺手读出时长：只用来在板子上写清楚，读不到就留 --:--
      try {
        const url = URL.createObjectURL(file)
        const v = document.createElement('video')
        v.preload = 'metadata'
        v.muted = true
        v.onloadedmetadata = () => {
          const d = Number.isFinite(v.duration) ? v.duration : null
          setLocal((prev) => (prev && prev.name === file.name ? { ...prev, dur: d } : prev))
          URL.revokeObjectURL(url)
        }
        v.onerror = () => URL.revokeObjectURL(url)
        v.src = url
      } catch {
        /* 读不到时长不影响收片 */
      }
    },
    [clap, onAttach],
  )

  const onDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    setHot(true)
  }, [])

  const onDragLeave = useCallback((e: DragEvent<HTMLDivElement>) => {
    const to = e.relatedTarget as Node | null
    if (to && e.currentTarget.contains(to)) return
    setHot(false)
  }, [])

  const onDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      setHot(false)
      attach(e.dataTransfer?.files?.[0])
    },
    [attach],
  )

  const shown =
    local ??
    (fileName
      ? { name: fileName, size: sizeBytes ?? 0, dur: durationSec ?? null }
      : null)
  const loaded = Boolean(shown)
  const state = loaded ? 'loaded' : 'idle'

  const open = () => inputRef.current?.click()

  return (
    <section
      className={className}
      data-testid="clapperboard-vault"
      data-state={state}
      onDragOver={onDragOver}
      onDragEnter={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      style={{ width: '100%', maxWidth: 460, ...style }}
    >
      {/* pt-14：给张开 -7° 的板臂留出净空，别压到上面的标题 */}
      <div style={{ paddingTop: 56 }}>
        <div style={{ position: 'relative' }}>
          {/* ── 打板臂 ─────────────────────────────── */}
          <motion.div
            aria-hidden
            animate={{ rotate: armed ? 0 : -7 }}
            transition={
              armed
                ? { duration: 0.13, ease: [0.4, 0, 1, 1] }
                : { duration: 0.34, ease: [0.16, 1, 0.3, 1] }
            }
            style={{
              transformOrigin: 'left bottom',
              position: 'relative',
              zIndex: 2,
              height: 44,
              marginBottom: -1,
              borderRadius: '9px 9px 2px 2px',
              border: '1px solid rgba(255,255,255,0.10)',
              borderBottom: 'none',
              overflow: 'hidden',
              background:
                'repeating-linear-gradient(56deg, #efece4 0 15px, #17181c 15px 32px)',
              boxShadow: armed ? '0 2px 4px rgba(0,0,0,0.35)' : '0 10px 24px -18px rgba(0,0,0,0.65)',
            }}
          >
            <div
              style={{
                position: 'absolute',
                left: 12,
                top: '50%',
                transform: 'translateY(-50%)',
                padding: '2px 8px',
                borderRadius: 4,
                background: 'rgba(20,21,24,0.94)',
                color: INK,
                fontSize: 10.5,
                letterSpacing: '0.05em',
                ...num,
              }}
            >
              第 1 条
            </div>
          </motion.div>

          {/* ── 板身 ───────────────────────────────── */}
          <motion.div
            role="button"
            tabIndex={0}
            aria-label="选择本地视频原片"
            onClick={open}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                open()
              }
            }}
            animate={{ y: armed ? 1.5 : 0 }}
            transition={{ duration: 0.13 }}
            style={{
              position: 'relative',
              borderRadius: '3px 10px 10px 10px',
              border: `1px solid ${hot ? 'var(--stage-c-accent, #0f6e84)' : 'rgba(255,255,255,0.10)'}`,
              background: `linear-gradient(168deg, ${BOARD_2} 0%, ${BOARD} 62%)`,
              boxShadow: hot
                ? '0 0 0 3px var(--stage-c-accent-soft, #e8f4f7), var(--stage-sh-pop)'
                : 'var(--stage-sh-pop)',
              transition: 'border-color 160ms ease, box-shadow 160ms ease',
              cursor: 'pointer',
              overflow: 'hidden',
              outline: 'none',
            }}
          >
            {/* 上沿一道工作台色的细线 */}
            <div
              aria-hidden
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: 0,
                height: 2,
                background: 'var(--stage-c-accent, #0f6e84)',
                opacity: 0.85,
              }}
            />

            <div style={{ padding: '17px 18px 15px' }}>
              {/* 抬头：链接登记状态 + 时间码 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 10.5,
                    padding: '3px 8px',
                    borderRadius: 999,
                    border: '1px solid rgba(255,255,255,0.14)',
                    color: origin.ok ? '#8fd8c4' : INK_DIM,
                    background: origin.ok ? 'rgba(82,196,165,0.10)' : 'transparent',
                  }}
                >
                  <span
                    style={{
                      width: 5,
                      height: 5,
                      borderRadius: '50%',
                      background: origin.ok ? '#52c4a5' : 'rgba(255,255,255,0.35)',
                    }}
                  />
                  {origin.ok ? `链接已登记${origin.platform ? ` · ${origin.platform}` : ''}` : '链接还没登记'}
                </span>
                <span style={{ flex: 1 }} />
                <span style={{ fontSize: 10.5, color: INK_FAINT, ...num }}>00:00:00</span>
              </div>

              {/* 主状态 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <motion.div
                  animate={
                    armed
                      ? { scale: [1, 1.06, 1], opacity: 1 }
                      : loaded
                        ? { scale: 1, opacity: 1 }
                        : { scale: [1, 1.04, 1], opacity: [0.9, 1, 0.9] }
                  }
                  transition={
                    armed
                      ? { duration: 0.26 }
                      : loaded
                        ? { duration: 0.2 }
                        : { duration: 3.2, repeat: Infinity, ease: 'easeInOut' }
                  }
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    display: 'grid',
                    placeItems: 'center',
                    border: `1px solid ${loaded ? 'rgba(82,196,165,0.5)' : 'rgba(255,255,255,0.16)'}`,
                    background: loaded ? 'rgba(82,196,165,0.12)' : 'rgba(255,255,255,0.04)',
                    flex: 'none',
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: loaded ? '#52c4a5' : INK_FAINT,
                    }}
                  />
                </motion.div>

                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 600,
                      letterSpacing: '-0.01em',
                      color: INK,
                      lineHeight: 1.35,
                    }}
                  >
                    {loaded ? '原片已就位' : '把这条视频的原片放进来'}
                  </div>
                  <div
                    style={{
                      marginTop: 3,
                      fontSize: 11.5,
                      lineHeight: 1.55,
                      color: INK_DIM,
                      ...num,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {loaded
                      ? [shown?.name, formatDuration(shown?.dur ?? null), formatSize(shown?.size ?? 0)]
                          .filter(Boolean)
                          .join(' · ')
                      : hot
                        ? '松手就行。'
                        : '拖到这里，或者点一下选文件。'}
                  </div>
                </div>
              </div>

              {/* 链接那一行：登记过就写清楚，没登记也不催 */}
              <div
                style={{
                  marginTop: 13,
                  paddingTop: 11,
                  borderTop: '1px solid rgba(255,255,255,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 11,
                  color: INK_FAINT,
                  minHeight: 20,
                }}
              >
                {origin.url ? (
                  <span style={{ color: INK_DIM, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {hostOf(origin.url)}
                  </span>
                ) : (
                  <span>没有链接也能用，直接放原片就好</span>
                )}
                <span style={{ flex: 1 }} />
                {loaded ? (
                  <span
                    style={{
                      fontSize: 10.5,
                      color: INK_DIM,
                      border: '1px solid rgba(255,255,255,0.16)',
                      borderRadius: 6,
                      padding: '3px 9px',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    换一条
                  </span>
                ) : (
                  <span style={{ whiteSpace: 'nowrap' }}>{origin.url ? '原片还是从本机放' : ''}</span>
                )}
              </div>
            </div>

          </motion.div>

          {/* 合板那一下的闪光 */}
          <motion.div
            aria-hidden
            initial={false}
            animate={{ opacity: armed ? 0.5 : 0 }}
            transition={{ duration: armed ? 0.06 : 0.3 }}
            style={{
              position: 'absolute',
              inset: '44px 0 0 0',
              borderRadius: '3px 10px 10px 10px',
              background: 'rgba(255,255,255,0.9)',
              pointerEvents: 'none',
              mixBlendMode: 'overlay',
            }}
          />
        </div>
      </div>

      {note && (
        <div
          role="status"
          style={{ marginTop: 9, fontSize: 11.5, color: 'var(--stage-bad, #c0362c)' }}
        >
          {note}
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="video/*"
        hidden
        data-testid="clapperboard-vault-input"
        onChange={(e) => {
          attach(e.target.files?.[0])
          e.currentTarget.value = ''
        }}
      name="clapperboard-vault-input" />
    </section>
  )
}
