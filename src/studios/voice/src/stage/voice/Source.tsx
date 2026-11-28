/**
 * 声音 · 原帖。
 *
 * 和自媒体那页同一个逻辑：链接只登记元信息，原片得人自己放进来。
 * 唯一的差别是这里收的东西宽一点 —— 视频和音频都收，因为后面分人声和伴奏，两条路都走得通。
 *
 * 不做自动抓取：没有请求、没有解析、没有去水印。页面上明写着。
 * 界面文字像编辑在交代事情；组件名与 data-* 里保留技术叫法。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { motion } from 'framer-motion'
import { Check, Copy, ExternalLink, FileAudio, Film, Upload } from 'lucide-react'

/* ── 共享对象的形状 ─────────────────────────────────────────────── */

export interface SourcePostInfo {
  platform?: string
  /** 完整链接，分享参数原样保留，不裁。 */
  url: string
  title?: string
  author?: string
  /** 已经排好版的字符串，例如「11月17日 21:04」。 */
  publishedAt?: string
  durationSec?: number
  likes?: number
  collects?: number
  ratio?: string
}

export interface SourceOriginalFile {
  fileName: string
  sizeBytes?: number
  durationSec?: number
  /** 放进来的时候，例如「刚刚」「11月18日 21:40」。 */
  addedAt?: string
  /** 是视频还是纯音频。 */
  kind?: 'video' | 'audio'
}

export interface SourceState {
  post?: SourcePostInfo
  /** 原片放进来之前是 null。 */
  original?: SourceOriginalFile | null
}

export interface SourceActions {
  onCopyLink?: (url: string) => void
  onOpenLink?: (url: string) => void
}

export interface SourceProps {
  state?: SourceState
  actions?: SourceActions
  className?: string
  style?: CSSProperties
}

const num: CSSProperties = { fontVariantNumeric: 'tabular-nums' }

/* ── 小工具 ───────────────────────────────────────────────────── */

function clock(sec?: number): string {
  if (sec == null || !isFinite(sec) || sec <= 0) return '—'
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function size(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function thousands(n?: number): string {
  if (n == null) return '—'
  if (n < 10000) return String(Math.round(n))
  return `${(n / 10000).toFixed(1)} 万`
}

/** 剪贴板用不了的时候，退回老办法。 */
function fallbackCopy(text: string) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  try {
    document.execCommand('copy')
  } catch {
    /* 真复制不了就算了，链接一直摊在页面上，手选也能拿走 */
  }
  document.body.removeChild(ta)
}

/* ── 组件 ─────────────────────────────────────────────────────── */

export default function Source({ state, actions, className, style }: SourceProps) {
  const post = state?.post
  const original = state?.original
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current)
    },
    [],
  )

  const url = post?.url ?? ''
  const copy = useCallback(() => {
    if (!url) return
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url).catch(() => fallbackCopy(url))
    } else {
      fallbackCopy(url)
    }
    setCopied(true)
    actions?.onCopyLink?.(url)
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1800)
  }, [url, actions])

  const accent = 'var(--stage-c-accent)'
  const KindIcon = original?.kind === 'audio' ? FileAudio : Film

  return (
    <div
      className={className}
      data-testid="bench-voice-source"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        gap: 16,
        minHeight: 0,
        flex: '1 1 auto',
        overflowY: 'auto',
        paddingBottom: 44,
        ...style,
      }}
    >
      {/* ── 左：链接卡 ───────────────────────────────────── */}
      <section style={{ ...col, flex: '1 1 380px' }}>
        <header style={head}>
          <span className="bench-tag">{post?.platform ?? '还没有链接'}</span>
        </header>

        {!post ? (
          <div style={{ ...card, marginTop: 10 }} data-testid="voice-source-empty">
            <p style={{ fontSize: 12.5, lineHeight: 1.75, color: 'var(--stage-c-ink-2)' }}>
              这一段还没登记原帖。把链接发在左边对话里，我记下出处；原片仍然要你自己放进右边。
            </p>
          </div>
        ) : (
        <div style={{ ...card, marginTop: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={kicker}>完整链接</span>
            {post.ratio && <span style={{ ...kicker, marginLeft: 'auto' }}>{post.ratio}</span>}
          </div>

          <code
            data-testid="voice-source-link"
            style={{
              display: 'block',
              marginTop: 8,
              padding: '10px 11px',
              borderRadius: 9,
              background: 'var(--stage-c-soft)',
              border: '1px solid var(--stage-c-line)',
              fontFamily: 'var(--stage-mono)',
              fontSize: 11.5,
              lineHeight: 1.55,
              color: 'var(--stage-c-ink-2)',
              wordBreak: 'break-all',
              userSelect: 'all',
            }}
          >
            {post.url}
          </code>

          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="voice-source-copy"
              onClick={copy}
              style={{
                ...btn,
                color: copied ? accent : 'var(--stage-c-ink)',
                background: copied ? 'var(--stage-c-accent-soft)' : 'var(--stage-c-surface)',
                borderColor: copied ? 'var(--stage-c-accent-line)' : 'var(--stage-c-line-2)',
              }}
            >
              <motion.span
                key={copied ? 'y' : 'n'}
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.16 }}
                style={{ display: 'inline-flex' }}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </motion.span>
              {copied ? '已复制' : '复制链接'}
            </button>

            <button
              type="button"
              data-testid="voice-source-open"
              onClick={() => actions?.onOpenLink?.(post.url)}
              style={{ ...btn, color: 'var(--stage-c-ink-2)' }}
            >
              <ExternalLink size={13} />
              在浏览器打开
            </button>
          </div>

          <div style={metaGrid}>
            <Meta k="标题" v={post.title ?? '—'} wide />
            <Meta k="作者" v={post.author ?? '—'} />
            <Meta k="发布" v={post.publishedAt ?? '—'} />
            <Meta k="时长" v={clock(post.durationSec)} tabular />
            <Meta k="赞" v={thousands(post.likes)} tabular />
            <Meta k="收藏" v={thousands(post.collects)} tabular />
          </div>

          <p style={fineprint}>
            只登记元信息：标题、时间、赞和收藏。那边的正文、评论、原片，一个都不会被下载。
          </p>
        </div>
        )}
      </section>

      {/* ── 右：原片槽 ───────────────────────────────────── */}
      <section style={{ ...col, flex: '1 1 340px' }}>
        <header style={head}>
          <div style={{ minWidth: 0 }}>
            <h3>原片</h3>
            <p className="bench-sub">分人声和伴奏用的就是这一份，从本机放进来。</p>
          </div>
        </header>

        {!original && (
          <div style={{
            marginTop: 10, minHeight: 160, display: 'grid', placeContent: 'center',
            justifyItems: 'center', textAlign: 'center', gap: 8, padding: '22px 20px', borderRadius: 13,
            border: '1.5px dashed var(--stage-c-line-2)',
          }} data-testid="voice-source-attach-help">
            <Upload size={17} aria-hidden="true" />
            <strong style={{ fontSize: 13, fontWeight: 600 }}>把原片发到左边对话</strong>
            <span style={{ fontSize: 11.5, color: 'var(--stage-c-ink-3)', lineHeight: 1.6 }}>
              在输入框点「＋ → 文件」，或把音频、视频拖进对话。
            </span>
          </div>
        )}

        {original && (
          <div
            data-testid="voice-source-file"
            style={{
              background: 'var(--stage-c-surface)',
              border: '1px solid var(--stage-c-line)',
              borderRadius: 13,
              padding: '14px 15px',
              minWidth: 0,
              marginTop: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 34,
                  height: 34,
                  flex: 'none',
                  borderRadius: 9,
                  color: accent,
                  background: 'var(--stage-c-accent-soft)',
                  border: '1px solid var(--stage-c-accent-line)',
                }}
              >
                <KindIcon size={15} />
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: 'var(--stage-c-ink)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={original.fileName}
                >
                  {original.fileName}
                </div>
                <div style={{ ...fineprint, marginTop: 3 }}>
                  {original.addedAt ? original.addedAt + ' · ' : ''}已登记原件
                </div>
              </div>
            </div>

            <div style={metaGrid}>
              <Meta k="时长" v={clock(original.durationSec)} tabular />
              <Meta k="大小" v={size(original.sizeBytes)} tabular />
              <Meta k="格式" v={(original.fileName.split('.').pop() ?? '').toUpperCase() || '—'} />
            </div>

          </div>
        )}

      </section>
    </div>
  )
}

/* ── 一小行键值 ───────────────────────────────────────────────── */

function Meta({ k, v, wide, tabular }: { k: string; v: string; wide?: boolean; tabular?: boolean }) {
  return (
    <div
      style={{
        gridColumn: wide ? '1 / -1' : undefined,
        display: 'flex',
        alignItems: 'baseline',
        gap: 8,
        minWidth: 0,
        padding: '6px 0',
        borderTop: '1px solid var(--stage-c-line)',
      }}
    >
      <span style={{ ...kicker, flex: 'none', width: 30 }}>{k}</span>
      <span
        style={{
          fontSize: 12,
          color: 'var(--stage-c-ink)',
          lineHeight: 1.5,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: wide ? 'normal' : 'nowrap',
          ...(tabular ? num : null),
        }}
      >
        {v}
      </span>
    </div>
  )
}

/* ── 样式常量 ─────────────────────────────────────────────────── */

const col: CSSProperties = { minWidth: 0, display: 'flex', flexDirection: 'column' }

const head: CSSProperties = { display: 'flex', alignItems: 'flex-start', gap: 12 }

const card: CSSProperties = {
  background: 'var(--stage-c-surface)',
  border: '1px solid var(--stage-c-line)',
  borderRadius: 13,
  padding: '14px 15px',
  minWidth: 0,
}

const kicker: CSSProperties = {
  fontSize: 10.5,
  color: 'var(--stage-c-ink-3)',
  letterSpacing: '0.02em',
  flex: 'none',
}

const metaGrid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(142px, 1fr))',
  columnGap: 14,
  marginTop: 12,
}

const btn: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  height: 30,
  padding: '0 11px',
  borderRadius: 8,
  fontSize: 11.5,
  fontFamily: 'inherit',
  color: 'var(--stage-c-ink)',
  background: 'var(--stage-c-surface)',
  border: '1px solid var(--stage-c-line-2)',
  cursor: 'pointer',
}

const fineprint: CSSProperties = {
  margin: '10px 0 0',
  fontSize: 10.5,
  lineHeight: 1.65,
  color: 'var(--stage-c-ink-3)',
}
