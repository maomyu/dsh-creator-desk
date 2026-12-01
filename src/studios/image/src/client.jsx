import { registerRelatedStudio, relatedConversation } from '../../related-navigation.js'
import { DeskTable } from '../../../tabletop/DeskTable.jsx'
import { useBoardTheme } from '../../../boardui/boardui-theme.js'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { SERVICE } from './typert.js'
import { reuseTarget, roundAction, uncertainAdvice } from './reuse.js'
import seedLogo from '../assets/logos/seed.png'
import minimaxLogo from '../assets/logos/minimax.svg'
import qwenLogo from '../assets/logos/qwen.svg'
import css from './styles.css'
import stageCss from './stage/styles/generated.css'
import { ImageStage, ImageStageTabs } from './stage/ImageStage'
import { generationOperation, roundStatus, SAY, toSource } from './stage/image-model.js'
import { generationSourceSessionId } from './project-origin.js'
import { compareRecentConversations } from './recency.js'

export const inject = ['slots', 'remote', 'workspaces', 'uiWorkspace', 'sessions', 'layout', 'sidebarRight']
export { css }

const PANEL = 'image-workbench'
const PROVIDER_IDS = ['seedream', 'minimax', 'qwen', 'fal']
const PROVIDER_LABELS = { seedream: 'Seedream', minimax: 'MiniMax', qwen: 'Qwen', fal: 'fal.ai' }
const PROVIDER_LOGOS = { seedream: seedLogo, minimax: minimaxLogo, qwen: qwenLogo }
const REF_FALLBACK = { seedream: 10, minimax: 0, qwen: 3, fal: 10 }
const REF_MAX_EDGE = 1280
const COUNTS = [1, 2, 4]
// Mirrors host.js isEditRequest so the composer can say, before sending, whether
// this turn will be treated as a local edit of the selected image.
const EDIT_VERBS = ['改', '换', '去掉', '删掉', '加', '放大', '缩小', '压小', '提亮', '压暗', '调', '保留', '不要', '别', '局部', '修', '移', '往', '变成', '把']
const STARTERS = [
  { tag: '海报', text: '做一张白茶品牌的秋分海报，竖版，米白底，大量留白，标题用细宋体。' },
  { tag: '产品', text: '一只白瓷茶杯放在浅灰石台上，清晨侧光，柔和阴影，极简商业摄影。' },
  { tag: '插画', text: '同一只橘猫的四格表情：开心、犯困、生气、比心；干净线条插画，白底。' },
  { tag: '封面', text: '雨后青山与茶园，薄雾，横版构图，左侧留出放标题的空白。' },
]
const ASSET_DRAG_TYPE = 'application/x-iw-asset'
// Nothing typed, attached or waiting for confirmation in a creation yet.
const EMPTY_SCOPE = Object.freeze({ text: '', refs: Object.freeze([]), review: null })

/* ───────────────────────── icons ───────────────────────── */

function Svg({ size = 16, children, ...rest }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  )
}

function WorkbenchIcon({ size = 18, active = false }) {
  const stroke = active ? 1.8 : 1.5
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="2.8" y="3.7" width="14.4" height="12.2" rx="2.3" stroke="currentColor" strokeWidth={stroke} />
      <circle cx="7" cy="7.8" r="1.15" fill="currentColor" />
      <path d="m3.6 13.5 4.5-4.3 2.7 2.7 2.2-2.1 4.1 3.9" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15.6 2.1v2.5M14.4 3.35h2.5" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
    </svg>
  )
}

const IconPlus = p => <Svg {...p}><path d="M10 4.5v11M4.5 10h11" /></Svg>
const IconDownload = p => <Svg {...p}><path d="M10 3.5v8.5M6.5 8.8 10 12.3l3.5-3.5M4 15.5h12" /></Svg>
const IconArrowUp = p => <Svg {...p} strokeWidth="1.8"><path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9" /></Svg>
const IconClose = p => <Svg {...p}><path d="m5.5 5.5 9 9M14.5 5.5l-9 9" /></Svg>
const IconLock = p => <Svg {...p} strokeWidth="1.4"><rect x="4.5" y="8.8" width="11" height="7.7" rx="2" /><path d="M7 8.8V6.7a3 3 0 0 1 6 0v2.1" /></Svg>
const IconExpand = p => <Svg {...p}><path d="M11.5 4h4.5v4.5M8.5 16H4v-4.5M16 4l-5 5M4 16l5-5" /></Svg>
const IconCompare = p => <Svg {...p} strokeWidth="1.4"><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M10 2.5v15" /><path d="m6 10-1.5 0M15.5 10 14 10" /></Svg>
const IconCopy = p => <Svg {...p} strokeWidth="1.4"><rect x="7" y="7" width="9" height="9" rx="2" /><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" /></Svg>
const IconCheck = p => <Svg {...p} strokeWidth="1.8"><path d="m4.8 10.4 3.4 3.3 7-7.4" /></Svg>
const IconTrash = p => <Svg {...p} strokeWidth="1.4"><path d="M4.5 6h11M8 6V4.6c0-.6.4-1 1-1h2c.6 0 1 .4 1 1V6M6 6l.7 9.3c.1.8.7 1.3 1.4 1.3h3.8c.7 0 1.3-.5 1.4-1.3L14 6" /></Svg>
const IconArchive = p => <Svg {...p}><rect x="3" y="3.5" width="14" height="4" rx="1" /><path d="M5 7.5v8.3h10V7.5M8 10.6h4" /></Svg>
const IconRestore = p => <Svg {...p}><path d="M5 6h7a4 4 0 1 1 0 8H7M7.5 3.6 5 6l2.5 2.4" /></Svg>
const IconChevron = p => <Svg {...p}><path d="m6 8 4 4 4-4" /></Svg>
const IconLeft = p => <Svg {...p}><path d="m12 4.5-5.5 5.5 5.5 5.5" /></Svg>
const IconRight = p => <Svg {...p}><path d="m8 4.5 5.5 5.5L8 15.5" /></Svg>
const IconPanel = p => <Svg {...p} strokeWidth="1.4"><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M12 4v12" /></Svg>
const IconHistory = p => <Svg {...p}><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M8 4v12" /></Svg>
const IconTrace = p => <Svg {...p}><path d="M6 14l8-8M8.5 6H14v5.5" /></Svg>
const IconAttach = p => <Svg {...p} strokeWidth="1.4"><rect x="3" y="4" width="14" height="12" rx="2" /><circle cx="7.4" cy="8" r="1.2" /><path d="m3.5 14 4.2-4 3 3 2-1.9L17 15" /></Svg>
const IconRedo = p => <Svg {...p} strokeWidth="1.4"><path d="M15.5 8.5A5.8 5.8 0 1 0 15 13" /><path d="M16 4.2v4.4h-4.4" /></Svg>
const IconSearch = p => <Svg {...p} strokeWidth="1.4"><circle cx="9" cy="9" r="5" /><path d="m13 13 3.5 3.5" /></Svg>
const IconPalette = p => <Svg {...p} strokeWidth="1.4"><path d="M10 3.2a6.8 6.8 0 1 0 0 13.6c1 0 1.5-.6 1.5-1.4 0-.9-.8-1.2-.8-2.1 0-.9.7-1.5 1.6-1.5h1.6a3 3 0 0 0 3-3C16.9 5.6 13.8 3.2 10 3.2Z" /><circle cx="6.6" cy="9.4" r=".9" fill="currentColor" stroke="none" /><circle cx="8.6" cy="6.5" r=".9" fill="currentColor" stroke="none" /><circle cx="12" cy="6.4" r=".9" fill="currentColor" stroke="none" /></Svg>
const IconChat = p => <Svg {...p} strokeWidth="1.4"><path d="M4 5.5A2 2 0 0 1 6 3.5h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-3.5 3v-3H6a2 2 0 0 1-2-2v-6Z" /></Svg>
const IconSparkle = p => <Svg {...p} strokeWidth="1.4"><path d="M10 3.2c.4 3.6 2.2 5.4 5.8 5.8-3.6.4-5.4 2.2-5.8 5.8-.4-3.6-2.2-5.4-5.8-5.8 3.6-.4 5.4-2.2 5.8-5.8Z" /><path d="M15.5 13.2v3M14 14.7h3" /></Svg>
const IconUndo = p => <Svg {...p} strokeWidth="1.4"><path d="M7 5.5 3.8 8.7 7 11.9" /><path d="M4 8.7h7.4a4.6 4.6 0 0 1 0 9.2H9" /></Svg>
const IconFolder = p => <Svg {...p} strokeWidth="1.4"><path d="M3.5 6.2A1.7 1.7 0 0 1 5.2 4.5h3l1.6 1.8h5a1.7 1.7 0 0 1 1.7 1.7v6.8a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7Z" /></Svg>
const IconUpscale = p => <Svg {...p} strokeWidth="1.4"><rect x="3.5" y="9.5" width="7" height="7" rx="1.4" /><path d="M8 6V5a1.5 1.5 0 0 1 1.5-1.5H15A1.5 1.5 0 0 1 16.5 5v5.5A1.5 1.5 0 0 1 15 12h-1" /><path d="M11 9l3-3M11.6 6H14v2.4" /></Svg>
const IconBookmark = p => <Svg {...p} strokeWidth="1.4"><path d="M6 3.5h8a1 1 0 0 1 1 1v12l-5-3.2-5 3.2v-12a1 1 0 0 1 1-1Z" /></Svg>

function ProviderLogo({ provider, className = '' }) {
  const logo = PROVIDER_LOGOS[provider]
  if (!logo) return <span className={cx('iw-logo iw-logo-fal', className)} aria-hidden="true">fal</span>
  return <img className={`iw-logo iw-logo-${provider} ${className}`} src={logo} alt="" draggable={false} />
}

/* ───────────────────────── hub ─────────────────────────
 * Keys and endpoints live in the 接口与密钥 plugin; its page sits in DSH
 * settings. It exposes an opener on window; without it we can only explain. */

function openProviderSettings(provider, onNotice) {
  // `{ service }` jumps to a service card (fal.ai); anything else is a 生图 provider.
  const focus = provider && typeof provider === 'object' ? provider : provider === 'fal' ? { service: provider } : { kind: 'image', ...(provider && provider !== 'auto' ? { provider } : {}) }
  const hub = globalThis.__dshMediaProviders
  if (hub?.open) { hub.open(focus); return true }
  onNotice?.({ kind: 'info', text: '模型与密钥在「设置 → 接口与密钥」里配置；没有这一项时，先在插件管理里启用「接口与密钥」。' })
  return false
}

/* ───────────────────────── helpers ───────────────────────── */

function cx(...parts) {
  return parts.filter(Boolean).join(' ')
}

function pad(value) {
  return String(Math.max(0, value)).padStart(2, '0')
}

function looksLikeEdit(text) {
  const value = String(text || '')
  return EDIT_VERBS.some(verb => value.includes(verb))
}

function maxRefsFor(app, provider) {
  if (provider === 'auto') {
    return Math.max(...PROVIDER_IDS.map(id => app?.providers?.[id]?.maxRefs ?? REF_FALLBACK[id] ?? 0))
  }
  return app?.providers?.[provider]?.maxRefs ?? REF_FALLBACK[provider] ?? 0
}

function ratioOf(asset, size) {
  if (asset?.width > 0 && asset?.height > 0) return asset.width / asset.height
  const match = /^(\d+)\s*[x×*]\s*(\d+)$/iu.exec(String(size || '').trim())
  if (match && Number(match[2]) > 0) return Number(match[1]) / Number(match[2])
  return 3 / 4
}

function makeReferenceId() {
  try {
    return 'ref-' + (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`)
  } catch {
    return 'ref-' + Date.now() + '-' + Math.random().toString(16).slice(2)
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('这个文件读不出来。'))
    reader.readAsDataURL(file)
  })
}

function compressReference(dataUrl) {
  return new Promise(resolve => {
    try {
      const image = new window.Image()
      image.onload = () => {
        const ratio = Math.min(1, REF_MAX_EDGE / Math.max(image.naturalWidth || 1, image.naturalHeight || 1))
        const width = Math.max(1, Math.round((image.naturalWidth || 1) * ratio))
        const height = Math.max(1, Math.round((image.naturalHeight || 1) * ratio))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) { resolve(dataUrl); return }
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, width, height)
        context.drawImage(image, 0, 0, width, height)
        resolve(canvas.toDataURL('image/jpeg', 0.82))
      }
      image.onerror = () => resolve(dataUrl)
      image.src = dataUrl
    } catch {
      resolve(dataUrl)
    }
  })
}

function formatTime(timestamp) {
  if (!timestamp) return '—'
  const date = new Date(timestamp)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatElapsed(ms) {
  if (!ms || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function formatClock(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000))
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`
}

function messageFor(error) {
  return error?.message && String(error.message).trim() ? String(error.message) : '生图工作台暂时无法完成这项操作。'
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.append(area)
      area.select()
      const ok = document.execCommand('copy')
      area.remove()
      return ok
    } catch {
      return false
    }
  }
}

function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="slider"]'))
}

/* ───────────────────────── hooks ───────────────────────── */

function useLatest(value) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

function useNow(active) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

function useDismiss(open, onClose, refs) {
  const close = useLatest(onClose)
  useEffect(() => {
    if (!open) return undefined
    const onDown = event => {
      if (refs.every(ref => !ref.current || !ref.current.contains(event.target))) close.current()
    }
    const onKey = event => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        close.current()
      }
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
}

/* ───────────────────────── api ───────────────────────── */

function createApi(ctx) {
  async function call(input) {
    const response = await ctx.remote[SERVICE].request({ ...input, previewFiles: true })
    if (!response?.ok) throw new Error('生图工作台暂时无法连接，请刷新页面后再试。')
    if (response.value?.error) {
      const error = new Error(response.value.error.message || '操作没有完成，请稍后再试。')
      error.code = response.value.error.code
      throw error
    }
    return response.value
  }
  return {
    bootstrap: () => call({ op: 'bootstrap' }),
    app: () => call({ op: 'app' }),
    open: sessionId => call({ op: 'open', sessionId }),
    poll: (sessionId, activityOnly, cursor) => call({ op: 'poll', sessionId, activityOnly, includeActivity: true, ...cursor }),
    send: input => call({ op: 'send', ...input }),
    select: input => call({ op: 'select', ...input }),
    registerSource: input => call({ op: 'register-source', ...input }),
    newSession: () => call({ op: 'new-session' }),
    styles: (refresh = false) => call({ op: 'styles', refresh }),
    styleDetail: name => call({ op: 'style-detail', name }),
    saveStyle: input => call({ op: 'save-style', ...input }),
    setStyleCategory: (name, category) => call({ op: 'style-category', name, category }),
    draftPrompt: input => call({ op: 'draft-prompt', ...input }),
    studioOpen: input => call({ op: 'studio-open', ...input }),
    studioGet: threadId => call({ op: 'studio-get', threadId }),
    studioSay: input => call({ op: 'studio-say', ...input }),
    studioPatch: (threadId, fields) => call({ op: 'studio-patch', threadId, fields }),
    studioUndo: threadId => call({ op: 'studio-undo', threadId }),
    studioSave: input => call({ op: 'studio-save', ...input }),
    studioList: () => call({ op: 'studio-list' }),
    deleteStyle: name => call({ op: 'delete-style', name }),
    exportAsset: input => call({ op: 'export', ...input }),
    upscale: input => call({ op: 'upscale', ...input }),
    detail: input => call({ op: 'detail', ...input }),
    deleteSession: sessionId => call({ op: 'delete-session', sessionId }),
    archiveSession: (sessionId, archived) => call({ op: 'archive-session', sessionId, archived }),
  }
}

export async function apply(ctx) {
  install(ctx)
}

function install(ctx) {
  const bundled = typeof __DSH_IMAGE_STYLE__ === 'string'
  const style = document.createElement(bundled ? 'link' : 'style')
  style.dataset.imageWorkbench = 'true'
  if (bundled) {
    style.rel = 'stylesheet'
    style.href = new URL(__DSH_IMAGE_STYLE__, document.baseURI).href
  } else style.textContent = stageCss + '\n' + css
  document.head.append(style)
  ctx.effect(() => () => style.remove())
  const api = createApi(ctx)
  let initial
  const bootstrap = api.bootstrap
  api.bootstrap = () => {
    const ready = initial
    initial = null
    return ready || bootstrap()
  }
  ctx.effect(() => registerRelatedStudio(PANEL, async (source, current) => {
    const { app } = await api.app()
    const row = relatedConversation(app.sessions.map(item => ({ ...item, source: { ...item.projectOrigin, sessionId: item.sourceSessionId } })), source)
    if (!row || !current()) return false
    const result = await api.open(row.id)
    if (!current()) return false
    initial = result
    ctx.layout.selectPanel(PANEL)
    return row.id
  }))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL,
  }, () => <Workbench api={api} host={ctx} />))
}

/* ───────────────────────── workbench ───────────────────────── */

export function Workbench({ api, host }) {
  const [dark] = useBoardTheme()
  const [app, setApp] = useState(null)
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  const [switching, setSwitching] = useState(false)
  const [fatal, setFatal] = useState('')
  const [notice, setNotice] = useState(null)
  // What the user is preparing belongs to one creation: the unsent text, the
  // attached reference pictures and the prompt waiting for confirmation
  // (`review`, null when not reviewing). Kept per creation id, so switching
  // creations never carries them over, and switching back finds them again.
  const [scoped, setScoped] = useState({})
  const [provider, setProvider] = useState('auto')
  const [count, setCount] = useState(1)
  const [refine, setRefine] = useState(() => {
    try { return localStorage.getItem('iw-refine') !== 'off' } catch { return true }
  })
  const [sending, setSending] = useState(false)
  const setSettings = useCallback(next => { openProviderSettings(next?.provider, setNotice) }, [])
  const [filter, setFilter] = useState('all')
  const [stageTab, setStageTab] = useState('assets')
  useEffect(() => { setStageTab('assets') }, [session?.id])
  const [detached, setDetached] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  const [style, setStyle] = useState(null)
  const [library, setLibrary] = useState(null)
  const pendingLibrary = useRef(null)
  const [stylesOpen, setStylesOpen] = useState(null)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [modelsPos, setModelsPos] = useState(null)
  const modelsTriggerRef = useRef(null)
  const rootRef = useRef(null)
  const scrollRef = useRef(null)
  const textareaRef = useRef(null)
  const refInputRef = useRef(null)
  const keyboardNav = useRef(false)
  const lastCount = useRef({ id: '', count: 0 })
  const workspaces = host?.workspaces?.list
  const subscribeWorkspaces = useCallback(listener => workspaces?.subscribe(listener) || (() => {}), [workspaces])
  const workspaceSnapshot = useCallback(() => workspaces?.getSnapshot() || null, [workspaces])
  const workspaceList = useSyncExternalStore(subscribeWorkspaces, workspaceSnapshot)

  // Setters are bound to the creation that was open when they were made, so an
  // answer that arrives after a switch (prompt writer, file reading) still
  // lands in the creation it was started from.
  const sessionKey = session?.id || ''
  const activeSessionKey = useLatest(sessionKey)
  const scope = scoped[sessionKey] || EMPTY_SCOPE
  const draft = scope.text
  const refs = scope.refs
  const review = scope.review
  const updateScope = useCallback((id, field, value) => {
    if (!id) return
    setScoped(all => {
      const previous = all[id] || EMPTY_SCOPE
      const next = typeof value === 'function' ? value(previous[field]) : value
      return next === previous[field] ? all : { ...all, [id]: { ...previous, [field]: next } }
    })
  }, [])
  const setDraft = useCallback(value => updateScope(sessionKey, 'text', value), [sessionKey, updateScope])
  const setRefs = useCallback(value => updateScope(sessionKey, 'refs', value), [sessionKey, updateScope])
  const setReview = useCallback(value => updateScope(sessionKey, 'review', value), [sessionKey, updateScope])

  const load = useCallback(async () => {
    setLoading(true)
    setFatal('')
    try {
      const result = await api.bootstrap()
      setApp(result.app)
      setSession(result.session)
    } catch (error) {
      setFatal(messageFor(error))
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    let alive = true
    Promise.resolve().then(() => { if (alive) void load() })
    return () => { alive = false }
  }, [load])

  // Keys change in DSH settings (接口与密钥); re-read status when that page closes.
  useEffect(() => {
    let open = false
    const refresh = () => { api.app().then(result => setApp(result.app)).catch(() => {}) }
    const observer = new MutationObserver(() => {
      const now = Boolean(document.querySelector('[data-media-providers-icon]'))
      if (open && !now) refresh()
      open = now
    })
    observer.observe(document.body, { childList: true })
    return () => observer.disconnect()
  }, [api])

  const loadLibrary = useCallback((refresh = false, silent = false) => {
    const pending = pendingLibrary.current
    if (pending && (!refresh || pending.refresh)) return pending.promise
    const request = { refresh }
    request.promise = Promise.resolve(pending?.promise).then(() => api.styles?.(refresh)).then(result => {
      if (result && pendingLibrary.current === request) setLibrary(result)
      return result
    }).catch(error => {
      if (!silent) setNotice({ kind: 'error', text: messageFor(error) })
      return null
    }).finally(() => { if (pendingLibrary.current === request) pendingLibrary.current = null })
    pendingLibrary.current = request
    return request.promise
  }, [api])

  const shouldPreloadLibrary = Boolean(app && !library)
  useEffect(() => {
    if (shouldPreloadLibrary) void loadLibrary(false, true)
  }, [shouldPreloadLibrary, loadLibrary])

  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(null), notice.kind === 'error' ? 6400 : 3600)
    return () => clearTimeout(timer)
  }, [notice])

  const runningHere = session?.hasRunning
  const runningElsewhere = app?.sessions?.some(row => row.id !== session?.id && row.hasRunning)
  const receivesHandoffs = session?.receivesHandoffs
  useEffect(() => {
    if (!session?.id || (!runningHere && !runningElsewhere && !receivesHandoffs)) return undefined
    const delay = runningHere || runningElsewhere ? 2200 : 4000
    let cursor = { knownActivityAt: session.activityAt, knownGenerationId: session.generations.at(-1)?.id || '' }
    let alive = true
    let failures = 0
    let timer
    const tick = async () => {
      try {
        if (document.visibilityState === 'hidden') return
        const result = await api.poll(session.id, !runningHere && !receivesHandoffs, cursor)
        if (!alive) return
        failures = 0
        if (result.session) {
          cursor = { knownActivityAt: result.session.activityAt, knownGenerationId: result.session.generations.at(-1)?.id || '' }
          setSession(current => current?.id === result.session.id ? result.session : current)
        }
        if (result.activity) {
          const changes = new Map(result.activity.map(row => [row.id, row]))
          setApp(current => {
            let changed = false
            const sessions = current.sessions.map(row => {
              const next = changes.get(row.id)
              if (!next || (row.activityAt === next.activityAt && row.hasRunning === next.hasRunning)) return row
              changed = true
              return { ...row, ...next }
            })
            return changed ? { ...current, sessions } : current
          })
        }
      } catch {
        if (!alive) return
        failures += 1
        if (failures === 1 && (runningHere || runningElsewhere)) setNotice({ kind: 'error', text: '生成状态暂时读不到，仍在继续尝试。' })
      } finally {
        if (alive) timer = setTimeout(tick, delay)
      }
    }
    timer = setTimeout(tick, delay)
    return () => { alive = false; clearTimeout(timer) }
  }, [api, session?.id, runningHere, runningElsewhere, receivesHandoffs])

  // Keep the newest round in view: jump when switching sessions, glide when a round is added.
  useEffect(() => {
    if (!session) return
    const el = scrollRef.current
    const total = session.generations.length
    const previous = lastCount.current
    lastCount.current = { id: session.id, count: total }
    if (!el) return
    if (total === 0) {
      el.scrollTop = 0
    } else if (previous.id !== session.id) {
      el.scrollTop = el.scrollHeight
    } else if (total > previous.count) {
      requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }))
    }
  }, [session?.id, session?.generations?.length])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(168, Math.max(48, el.scrollHeight)) + 'px'
  }, [draft])

  useEffect(() => {
    setDetached(false)
  }, [session?.selectedAssetId])


  const workGenerations = useMemo(() => [...(session?.projectGenerations || []), ...(session?.generations || [])]
    .sort((a, b) => a.createdAt - b.createdAt), [session])

  const selectedGeneration = useMemo(() => {
    if (!session) return null
    // A shared image is shown only when explicitly chosen as a reference.
    return workGenerations.find(generation => generation.id === session.selectedGenerationId)
      || session.generations.at(-1) || null
  }, [session, workGenerations])

  const selectedAsset = useMemo(() => {
    if (!selectedGeneration) return null
    return selectedGeneration.assets.find(asset => asset.id === session.selectedAssetId)
      || selectedGeneration.assets[0]
      || null
  }, [selectedGeneration, session?.selectedAssetId])

  const generationsById = useMemo(() => new Map(workGenerations.map(row => [row.id, row])), [workGenerations])
  const roundNumbers = useMemo(() => new Map(session?.generations.map((row, i) => [row.id, i + 1])), [session?.generations])
  const parentOf = useCallback(generation => {
    if (!generation?.parentId) return null
    const parent = generationsById.get(generation.parentId)
    if (!parent) return null
    return parent.assets.find(asset => asset.id === generation.parentAssetId) || parent.assets[0] || null
  }, [generationsById])

  const parentAsset = useMemo(() => parentOf(selectedGeneration), [parentOf, selectedGeneration])

  const filteredGenerations = useMemo(() => {
    if (!session) return []
    return session.generations.filter(generation => filter === 'all' || generation.provider === filter)
  }, [session, filter])

  const usedProviders = useMemo(() => {
    if (!session) return []
    return PROVIDER_IDS.filter(id => session.generations.some(generation => generation.provider === id))
  }, [session])

  const allAssets = useMemo(() => {
    if (!session) return []
    const list = []
    for (const generation of session.generations) {
      if (generation.status !== 'ok') continue
      for (const asset of generation.assets) list.push({ generation, asset })
    }
    if (selectedGeneration?.status === 'ok' && selectedAsset && !list.some(item => item.asset.id === selectedAsset.id)) {
      list.push({ generation: selectedGeneration, asset: selectedAsset })
    }
    return list
  }, [session, selectedGeneration, selectedAsset])

  const busy = sending || Boolean(session?.hasRunning)
  const maxRefs = maxRefsFor(app, provider)
  const anchored = Boolean(selectedAsset && session?.selectedAssetId && !detached && !busy)
  const editIntent = anchored && refs.length === 0 && looksLikeEdit(draft)

  function sendPayload(text, prompt, card = null, countOverride = 0) {
    const wanted = countOverride > 0 ? Math.max(1, Math.min(4, Number(countOverride) || 1)) : count
    return {
      sessionId: session.id,
      // Lets the host refuse a confirmation card that belongs to another creation.
      ...(card ? { reviewSessionId: card.sessionId || '' } : {}),
      text,
      prompt: prompt || '',
      provider,
      count: wanted,
      referenceImages: refs.map(ref => ref.assetId ? { assetId: ref.assetId } : ref.url),
      referenceLabels: refs.map(ref => ref.name),
      selectedGenerationId: detached ? '' : session.selectedGenerationId,
      selectedAssetId: detached ? '' : session.selectedAssetId,
      detach: detached,
      style: style?.draft ? '' : (style?.name || ''),
      draftStyle: style?.draft ? { title: style.title, prompt: style.prompt, negative: style.negative, ratio: style.ratio, prefer: style.prefer } : null,
    }
  }

  /** Enter: draft a detailed prompt for review (or generate straight away when refining is off). */
  async function sendText(rawText, countOverride = 0) {
    const text = String(rawText ?? draft).trim()
    if (!text || busy || !session) return
    if (/^登记原帖(?:[：:\s]|$)/u.test(text)) {
      const match = text.match(/^登记原帖[：:\s]+(https?:\/\/[^\s]+)(?:\s+([\s\S]*))?$/iu)
      if (!match) { setNotice({kind:'info', text:'在「登记原帖」后粘贴链接，空格后可以补充要求。'}); return }
      setSending(true)
      try {
        const record = await api.registerSource({sessionId:session.id, url:match[1], note:match[2] || ''})
        setSession(current => current?.id === session.id ? {...current, ...record} : current)
        setDraft(value => value.trim() === text ? '' : value)
      } catch (error) { setNotice({kind:'error', text:messageFor(error)}) }
      finally { setSending(false) }
      return
    }
    if (!app?.configuredCount) {
      setNotice({ kind: 'info', text: SAY.notConfigured })
      setSettings({ provider: 'seedream' })
      return
    }
    if (!refine) {
      await generate(text, '', null, countOverride)
      return
    }
    await draftPrompt({ text, count: countOverride })
  }

  async function draftPrompt({ text, previous = '', feedback = '', count: countOverride = 0 }) {
    const reviewId = Date.now()
    setReview(current => ({ ...(current || {}), id: reviewId, sessionId: session.id, text, prompt: previous || current?.prompt || '', note: '', writing: true, error: '', feedback: '' }))
    try {
      const payload = sendPayload(text, '', null, countOverride)
      const result = await api.draftPrompt({ ...payload, referenceCount: refs.length, referenceImages: undefined, previous, feedback })
      setReview(current => current && current.id === reviewId ? {
        ...current, prompt: result.prompt, original: result.prompt, note: result.note, edit: result.edit, styleTitle: result.styleTitle, writing: false, error: '',
      } : current)
    } catch (error) {
      setReview(current => current && current.id === reviewId ? { ...current, writing: false, error: messageFor(error) } : current)
    }
  }

  async function generate(text, prompt, card = null, countOverride = 0) {
    if (card && card.sessionId !== session?.id) {
      setNotice({ kind: 'error', text: '这张确认卡属于另一个创作，没有出图。' })
      return
    }
    setSending(true)
    setNotice(null)
    try {
      const result = await api.send(sendPayload(text, prompt, card, countOverride))
      setApp(result.app)
      // If the user moved to another creation meanwhile, stay there.
      setSession(current => (!current || current.id === result.session.id ? result.session : current))
      setDraft('')
      setRefs([])
      setFilter('all')
      setReview(null)
    } catch (error) {
      setNotice({ kind: 'error', text: messageFor(error) })
    } finally {
      setSending(false)
    }
  }

  function toggleRefine() {
    setRefine(value => {
      const next = !value
      try { localStorage.setItem('iw-refine', next ? 'on' : 'off') } catch {}
      setNotice({ kind: 'info', text: next ? '发送前先优化提示词，确认后再生成。' : '发送后直接生成，不再先写提示词。' })
      return next
    })
  }

  function changeProvider(next) {
    const limit = maxRefsFor(app, next)
    if (refs.length > limit) {
      setRefs(refs.slice(0, limit))
      setNotice({ kind: 'info', text: limit ? `这个模型最多 ${limit} 张参考图，已保留前 ${limit} 张。` : '这个模型不支持参考图，已移除当前参考图。' })
    }
    setProvider(next)
  }

  function pickReference() {
    if (maxRefs === 0) {
      setNotice({ kind: 'info', text: '当前模型不支持参考图；Seedream 最多 10 张，Qwen 3.0 最多 3 张。' })
      return
    }
    if (refs.length >= maxRefs) {
      setNotice({ kind: 'info', text: `参考图已满（${maxRefs} 张）。` })
      return
    }
    refInputRef.current?.click()
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []).filter(file => file.type?.startsWith('image/'))
    if (!files.length) return
    if (maxRefs === 0) {
      setNotice({ kind: 'info', text: '当前模型不支持参考图。换成自动、Seedream 或 Qwen 再加。' })
      return
    }
    const remaining = maxRefs - refs.length
    if (remaining <= 0) {
      setNotice({ kind: 'info', text: `参考图已满（${maxRefs} 张）。` })
      return
    }
    const images = files.slice(0, remaining)
    if (images.length < files.length) {
      setNotice({ kind: 'info', text: `只加入了前 ${images.length} 张；参考图上限 ${maxRefs} 张。` })
    }
    const added = []
    for (const file of images) {
      try {
        const raw = await fileToDataUrl(file)
        const compressed = await compressReference(raw)
        added.push({ id: makeReferenceId(), name: file.name || '参考图', url: compressed })
      } catch (error) {
        setNotice({ kind: 'error', text: error?.message || '有一张参考图读不出来。' })
      }
    }
    if (added.length) setRefs(current => [...current, ...added].slice(0, maxRefs))
  }

  function addAssetReference(asset, saved = false) {
    if (!asset) return
    if (maxRefs === 0) {
      setNotice({ kind: 'info', text: '当前模型不支持参考图。' })
      return
    }
    const id = 'assetref-' + asset.id
    if (refs.some(ref => ref.id === id)) {
      setNotice({ kind: 'info', text: `${asset.label} 已经在参考图里了。` })
      return
    }
    if (refs.length >= maxRefs) {
      setNotice({ kind: 'info', text: `参考图已满（${maxRefs} 张）。` })
      return
    }
    const name = saved ? asset.label : `${asset.label || '上一张'} · 上轮成片`
    const item = { id, assetId: asset.id, name, url: asset.url, label: asset.label }
    setRefs(current => current.length >= maxRefs || current.some(ref => ref.id === id)
      ? current : [...current, item])
    setNotice({ kind: 'success', text: '已加入当前对话的参考图。' })
  }

  function addAssetReferenceById(assetId) {
    const found = allAssets.find(item => item.asset.id === assetId)
    if (found) addAssetReference(found.asset)
  }

  function removeReference(id) {
    setRefs(current => current.filter(ref => ref.id !== id))
  }

  async function chooseAsset(generation, asset, options = {}) {
    if (!session || !generation) return
    const previous = { generationId: session.selectedGenerationId, assetId: session.selectedAssetId }
    setSession(current => current && ({ ...current, selectedGenerationId: generation.id, selectedAssetId: asset?.id || '' }))
    if (options.reveal) {
      setStageTab('assets')
      window.dispatchEvent(new CustomEvent('dsh:desk:result',{detail:{sessionId:session.id}}))
    }
    try {
      const result = await api.select({ sessionId: session.id, generationId: generation.id, assetId: asset?.id || '' })
      setSession(current => current?.id === result.session.id ? result.session : current)
      return true
    } catch (error) {
      setSession(current => current?.id === session.id ? { ...current, selectedGenerationId: previous.generationId, selectedAssetId: previous.assetId } : current)
      setNotice({ kind: 'error', text: messageFor(error) })
      return false
    }
  }

  function stepAsset(delta) {
    if (!allAssets.length) return
    const index = allAssets.findIndex(item => item.asset.id === selectedAsset?.id)
    const next = allAssets[Math.min(allAssets.length - 1, Math.max(0, (index < 0 ? allAssets.length : index) + delta))]
    if (!next || next.asset.id === selectedAsset?.id) return
    keyboardNav.current = true
    void chooseAsset(next.generation, next.asset)
  }

  async function chooseSession(next) {
    if (!next || next.id === session?.id) {
      return
    }
    setSwitching(true)
    try {
      const result = await api.open(next.id)
      setApp(result.app)
      setSession(result.session)
      setFilter('all')
      return true
    } catch (error) {
      setNotice({ kind: 'error', text: messageFor(error) })
      return false
    } finally {
      setSwitching(false)
    }
  }

  async function startNewSession() {
    if (!session.projectId && !session.activityAt && !session.rounds && !session.source &&
      !draft.trim() && !refs.length && !review) {
      requestAnimationFrame(() => textareaRef.current?.focus())
      return
    }
    setSwitching(true)
    try {
      const result = await api.newSession()
      setApp(result.app)
      setSession(result.session)
      setFilter('all')
      requestAnimationFrame(() => textareaRef.current?.focus())
    } catch (error) {
      setNotice({ kind: 'error', text: messageFor(error) })
    } finally {
      setSwitching(false)
    }
  }

  async function openSourceConversation(source, sessionId) {
    try {
      if (source.kind === 'creator') {
        const desk = globalThis.__dshMediaDesk
        if (sessionId && desk?.openConversation) {
          try {
            const opened = await desk.openConversation(sessionId, undefined, { showChat: true })
            if (opened !== false) return
          } catch (error) {
            if (!source.id || !desk.open) throw error
          }
        }
        if (source.id && desk?.open) await desk.open(source.id, { showChat: true })
        return
      }
      if (host.sidebarRight?.mounted.getSnapshot() === sessionId) {
        host.layout.selectPanel(null)
        return
      }
      try {
        await host.uiWorkspace.openSession(sessionId)
      } catch (error) {
        if (!/unknown session/i.test(error.message) || !host.sessions?.refresh) throw error
        await host.sessions.refresh()
        await host.uiWorkspace.openSession(sessionId)
      }
    } catch (error) {
      setNotice({ kind: 'error', text: messageFor(error) })
    }
  }

  function updateHistory(result) {
    setApp(result.app)
    const alive = new Set((result.app?.sessions || []).map(item => item.id))
    setScoped(all => Object.fromEntries(Object.entries(all).filter(([id]) => alive.has(id))))
    if (result.session?.id !== session.id) {
      setFilter('all')
    }
    setSession(result.session)
  }

  async function exportAsset(generation, asset) {
    if (!session || !generation || !asset) {
      setNotice({ kind: 'info', text: '先选一张成片，再导出。' })
      return
    }
    try {
      const result = await api.exportAsset({ sessionId: session.id, generationId: generation.id, assetId: asset.id })
      const link = document.createElement('a')
      link.href = result.dataUrl
      link.download = result.name
      document.body.append(link)
      link.click()
      link.remove()
      setNotice({ kind: 'success', text: `${asset.label} 原图已开始下载。` })
    } catch (error) {
      setNotice({ kind: 'error', text: messageFor(error) })
    }
  }

  async function upscaleAsset(asset, mode, factor) {
    if (!session || !asset) return false
    setNotice(null)
    try {
      const result = await api.upscale({ sessionId: session.id, assetId: asset.id, mode, factor })
      setApp(result.app)
      setSession(current => current?.id === result.session.id ? result.session : current)
      setFilter('all')
      return true
    } catch (error) {
      setNotice({ kind: 'error', text: messageFor(error) })
      return false
    }
  }

  async function copyPrompt(text) {
    if (!text) return
    const ok = await copyText(text)
    setNotice(ok ? { kind: 'success', text: '描述已复制。' } : { kind: 'error', text: '复制失败，请手动选中文字。' })
  }

  function fillDraft(text) {
    window.dispatchEvent(new CustomEvent('dsh:desk:note',{detail:{sessionId:session.id}}))
    setDraft(text)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
  }

  async function reuseRound(generation) {
    const action = roundAction(generation)
    const reviewNotice = action.kind === 'review' ? uncertainAdvice(generation) : ''
    if (reviewNotice) setNotice({ kind: 'info', text: reviewNotice })
    const target = reuseTarget(generation, workGenerations)
    if (target.kind === 'draft') return fillDraft(target.text)
    if (target.kind === 'missing-source') {
      setNotice({ kind: 'error', text: `找不到这一轮的原图，请重新选择需要放大的图片。${reviewNotice}` })
      return
    }
    if (target.kind !== 'source') return
    setFilter('all')
    if (!await chooseAsset(target.generation, target.asset, { reveal: true })) return
    setNotice({ kind: 'info', text: `已回到原图。上次是「${generation.upscale.label || '高清放大'}」${generation.upscale.factor} 倍。${reviewNotice || '请在右侧确认后再放大。'}` })
  }

  function openLightbox(assetId) {
    const index = allAssets.findIndex(item => item.asset.id === assetId)
    if (index >= 0) setLightbox({ index })
  }

  const stageActions = {
    onRetryTask: task => {
      const generation = workGenerations.find(item => item.id === task.roundId)
      if (generation) { void reuseRound(generation); focusNote() }
    },
    onOpenTask: task => {
      const generation = workGenerations.find(item => item.id === task.roundId)
      if (generation?.assets?.[0]) { void chooseAsset(generation, generation.assets[0]); setStageTab('assets') }
    },
    onComposeSource: () => {
      if (review) { setNotice({kind:'info', text:'请先完成或取消当前提示词确认，再登记原帖。'}); focusNote(); return }
      setDraft(previous => /^登记原帖(?:[：:\s]|$)/u.test(previous) ? previous : '登记原帖 ' + previous)
      focusNote()
    },
    onUseSource: (url, note) => {
      const line = '照着这个原帖做一版：' + url + (note ? '（' + note + '）' : '')
      const text = draft.endsWith(line) ? draft : [draft, line].filter(Boolean).join('\n\n')
      if (text.length > (app?.limits?.maxText || 4000)) { setNotice({kind:'info', text:'请先精简已有描述，再使用原帖。'}); return }
      fillDraft(text)
    },
    onPickReference: () => { focusNote(); pickReference() },
  }
  function focusNote() {
    window.dispatchEvent(new CustomEvent('dsh:desk:note',{detail:{sessionId:session?.id}}))
    requestAnimationFrame(()=>textareaRef.current?.focus())
  }
  const keyState = useLatest({stepAsset,focusNote,busyOverlay:lightbox||stylesOpen||modelsOpen})

  useEffect(() => {
    const onKey = event => {
      const state = keyState.current
      if (state.busyOverlay) return
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return
      const root = rootRef.current
      const target = event.target
      const inside = root && target instanceof Node && (root.contains(target) || target === document.body)
      if (!inside || isTypingTarget(target) || target instanceof Element && target.closest('.b-sidebar,.b-panel-head,.b-dir-panel,.rp-head,.rt-toolbar,.rt-rail,.rt-directory,.rt-rail-foot,button,[role=slider],audio,video')) return
      if (event.key === '/') {
        event.preventDefault()
        state.focusNote()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault()
        state.stepAsset(-1)
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault()
        state.stepAsset(1)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  if (loading && !session) {
    return (
      <div className={cx('iw-root', 'iw-boot-shell', 'dsh-boardui', dark && 'dark')} data-theme={dark ? 'dark' : 'light'} ref={rootRef}>
        <div className="iw-boot" aria-busy="true">
          <div className="iw-boot-frame"><span /><span /><span /></div>
          <b>正在打开生图工作台</b>
          <p>读取创作记录和本机图片库</p>
        </div>
      </div>
    )
  }

  if (fatal || !session || !app) {
    return (
      <div className={cx('iw-root', 'iw-boot-shell', 'dsh-boardui', dark && 'dark')} data-theme={dark ? 'dark' : 'light'} ref={rootRef}>
        <div className="iw-boot is-error" role="alert">
          <span className="iw-boot-code">ERR</span>
          <b>生图工作台没有打开</b>
          <p>{fatal || '工作台状态读取失败。'}</p>
          <div className="iw-boot-actions">
            <button className="iw-btn is-primary" type="button" onClick={() => void load()}><IconRedo size={14} />重试</button>
            <button className="iw-btn is-outline" type="button" onClick={()=>host.layout.selectPanel('media-desk')}>回自媒体工作台</button>
          </div>
        </div>
      </div>
    )
  }

  const configured = app.configuredCount > 0
  const stylesCount = library?.styles?.length || 0
  const runningTaskCount = session.generations.filter(generation => roundStatus(generation) === 'running').length
  const sessionOrigin = session.source?.url ? session.source : toSource(session.generations)
  const hasSessionSource = Boolean(sessionOrigin?.url || sessionOrigin?.note)
  const empty = session.generations.length === 0
  const items = (app.sessions || []).map(row => {
    const item = row.id === session.id ? { ...row, title: session.title, rounds: session.rounds, images: session.images,
      hasRunning: session.hasRunning, activityAt: session.activityAt, hasReference: session.hasReference } : row
    const scope = scoped[item.id]
    const unsent = scope?.text.trim() || (scope?.refs.length || scope?.review ? '未发送的对话' : '')
    return item.rounds || item.activityAt || item.hasReference || !unsent ? item : { ...item, title: unsent, unsent: true }
  }).sort(compareRecentConversations)
  const current = items.find(item => item.id === session.id)
  const sourceSessionId = generationSourceSessionId(selectedGeneration)
    || generationSourceSessionId(workGenerations.find(generation => generation.id === selectedGeneration?.parentId))
    || current?.sourceSessionId
  let source = current?.projectOrigin
  if (source?.kind === 'unknown' && sourceSessionId) {
    const owner = globalThis.__dshMediaDesk?.owned?.owned?.get(sourceSessionId)
    const workspace = workspaceList?.items?.find(entry => entry.sessionIds?.includes(sourceSessionId))
    if (owner?.kind === 'draft') source = { kind: 'creator', id: owner.id }
    else if (workspace && !globalThis.__dshPluginWorkspaces?.has(workspace.workspaceId)) source = { kind: 'dsh' }
  }
  const desk = globalThis.__dshMediaDesk
  const canOpenSource = source?.kind === 'creator'
    ? Boolean((sourceSessionId && desk?.openConversation) || (source.id && desk?.open))
    : source?.kind === 'dsh' && Boolean(sourceSessionId && host?.uiWorkspace?.openSession)

  const commands = [
    ...(configured && !review && !busy ? [{ name: 'image-generate', title: '描述画面', hint: '生图 · 新图', prompt: '请生成一张图：' }] : []),
    ...(configured && anchored && maxRefs && !review ? [{ name: 'image-edit', title: '改当前图片', hint: '参考图 · 局部调整', prompt: '请改这张图：' }] : []),
    { name: 'image-styles', title: '打开风格库', hint: '浏览或保存风格' },
    { name: 'image-tasks', title: '查看生图任务', hint: '本次对话的进度与成果' },
    ...(!configured && globalThis.__dshMediaProviders?.open ? [{ name: 'image-providers', title: '配置生图模型', hint: '打开接口与密钥' }] : [])
  ]
  const onCommand = item => {
    if (item.name === 'image-styles') { setModelsOpen(false); return setStylesOpen({}) }
    if (item.name === 'image-providers') return setSettings({ provider: null })
    if (item.name === 'image-tasks') {
      setStageTab('tasks')
      window.dispatchEvent(new CustomEvent('dsh:desk:result', { detail: { sessionId: session.id } }))
      return
    }
    setDraft(previous => previous.includes(item.prompt) ? previous : [previous, item.prompt].filter(Boolean).join('\n'))
    focusNote()
  }
  const sidebarItems = [
    {
      id: 'styles',
      label: '风格库',
      icon: 'palette',
      count: stylesCount || '',
      active: Boolean(stylesOpen),
      title: stylesCount ? `风格库 · ${stylesCount} 种风格` : '风格库',
      onClick: () => {
        setModelsOpen(false)
        setStylesOpen(current => (current ? null : {}))
      },
    },
  ]
  const config={
    id:PANEL,name:'生图工作台',accent:'image',
    conversations:()=>items.map(row=>({...row,sessionId:row.id,archived:Boolean(row.archivedAt),source:row.id===session.id && source ? {...source, sessionId:sourceSessionId} : row.projectOrigin,
      blank:!row.activityAt&&!row.rounds&&!row.unsent&&!row.hasReference})),
    newChat:startNewSession, openChat:chooseSession,
    archiveChat:async row=>updateHistory(await api.archiveSession(row.id,true)),
    restoreChat:async row=>updateHistory(await api.archiveSession(row.id,false)),
    deleteChat:async row=>updateHistory(await api.deleteSession(row.id))
  }
  const overlays = (
    <>
      {modelsOpen ? (
        <ModelStatus
          app={app}
          open={modelsOpen}
          anchorRef={modelsTriggerRef}
          pos={modelsPos}
          onClose={() => setModelsOpen(false)}
          onManage={id => setSettings({ provider: id || null })}
        />
      ) : null}

      {notice ? <Toast key={notice.text} notice={notice} onClose={() => setNotice(null)} /> : null}

      {lightbox && allAssets.length ? (
        <Lightbox
          items={allAssets}
          index={Math.min(lightbox.index, allAssets.length - 1)}
          onIndex={index => setLightbox({ index })}
          onClose={() => setLightbox(null)}
          onExport={item => void exportAsset(item.generation, item.asset)}
          onChoose={item => { void chooseAsset(item.generation, item.asset); setLightbox(null) }}
        />
      ) : null}

      {stylesOpen ? (
        <StyleLibraryModal
          api={api}
          library={library}
          initial={stylesOpen}
          current={style}
          onReload={loadLibrary}
          onLibrary={setLibrary}
          onClose={() => setStylesOpen(null)}
          onPick={item => { setStyle(item); setStylesOpen(null); requestAnimationFrame(() => textareaRef.current?.focus()) }}
          onNotice={setNotice}
          onCleared={name => { if (style?.name === name) setStyle(null) }}
          onTryDraft={draft => {
            setStylesOpen(null)
            setStyle({ ...draft, name: '', draft: true, title: draft.title || '未保存的草稿', tags: draft.tags || [] })
            setNotice({ kind: 'info', text: '草稿风格已放进输入框，描述一个画面试一张；满意再回风格库保存。' })
            requestAnimationFrame(() => textareaRef.current?.focus())
          }}
        />
      ) : null}
    </>
  )
  return <DeskTable config={config} object={current||session} sessionId={session.id}
    commands={commands} onCommand={onCommand}
    sidebarItems={sidebarItems}
    wideResult={true}
    rpHeader={
      <ImageStageTabs
        tab={stageTab}
        onTab={setStageTab}
        assetCount={allAssets.length}
        taskCount={session.generations.length}
        runningCount={runningTaskCount}
        hasSource={hasSessionSource}
      />
    }
    switchDesk={id=>host.layout.selectPanel(id)} frameRef={rootRef}
    frameProps={{className:cx('iw-root','iw-tabletop',switching&&'is-switching'),'data-wb-shell':'','data-wb-accent':'image'}}
    onSource={canOpenSource?()=>openSourceConversation(source,sourceSessionId):undefined} sourceLabel={source?.title}
    result={<section className="iw-tabletop-stage">
      <aside className="iw-display" aria-label="图片成果">
        <ImageStage
          session={session}
          refs={refs}
          tab={stageTab}
          onTab={setStageTab}
          showTabs={false}
          actions={stageActions}
          assets={<div className="iw-insp">
          <Inspector
            generation={selectedGeneration}
            asset={selectedAsset}
            parentAsset={parentAsset}
            narrow={false}
            onSelect={asset => void chooseAsset(selectedGeneration, asset)}
            onExport={() => void exportAsset(selectedGeneration, selectedAsset)}
            onUseReference={() => addAssetReference(selectedAsset)}
            referenced={Boolean(selectedAsset && refs.some(ref => ref.id === 'assetref-' + selectedAsset.id))}
            canReference={maxRefs > 0}
            onRetry={() => void reuseRound(selectedGeneration)}
            onOpen={() => selectedAsset && openLightbox(selectedAsset.id)}
            onCopy={() => void copyPrompt(selectedGeneration?.expandedPrompt || selectedGeneration?.userText)}
            onUseStyle={async name => {
              const catalog = library || await loadLibrary()
              if (!catalog || activeSessionKey.current !== sessionKey) return
              const found = catalog.styles.find(item => item.name === name)
              if (found) { setStyle(found); setNotice({ kind: 'info', text: `下一轮会用「${found.title}」风格。` }) }
              else setNotice({ kind: 'info', text: '这个风格已经不在风格库里了。' })
            }}
            onSaveStyle={() => setStylesOpen({ studio: { mode: 'extract', assetIds: selectedAsset ? [selectedAsset.id] : [] } })}
            upscale={app?.upscale}
            busy={Boolean(session?.hasRunning)}
            onUpscale={(mode, factor) => upscaleAsset(selectedAsset, mode, factor)}
            onUpscaleSetup={() => openProviderSettings({ service: 'fal' }, setNotice)}
            onDetail={point => api.detail({ sessionId: session.id, assetId: selectedAsset.id, ...point })}
            references={<ReferenceShelf references={session.projectReferences || []} outputs={session.projectGenerations || []}
              refs={refs} onReference={asset => addAssetReference(asset, true)} onSelect={chooseAsset} />}
          /></div>} />
      </aside>
    </section>}
    chat={<section className="iw-log" aria-label="对话区域">
          {usedProviders.length > 1 ? (
            <div className="iw-log-head">
                <div className="iw-seg is-small" role="tablist" aria-label="按模型筛选">
                  {['all', ...usedProviders].map(id => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={filter === id}
                      className={filter === id ? 'is-on' : ''}
                      onClick={() => setFilter(id)}
                    >
                      {id === 'all' ? '全部' : PROVIDER_LABELS[id]}
                    </button>
                  ))}
                </div>
            </div>
          ) : null}

          <div className="iw-scroll" ref={scrollRef}>
            {session.source?.url && <div className="iw-origin-receipt"><b>已登记原帖</b><span>{session.source.url}</span>
              {session.source.note && <p>{session.source.note}</p>}</div>}
            {empty ? (
              <Welcome
                app={app}
                onConfigure={id => setSettings({ provider: id })}
                onStarter={fillDraft}
                library={library}
                onStyle={item => { setStyle(item); requestAnimationFrame(() => textareaRef.current?.focus()) }}
              />
            ) : filteredGenerations.length === 0 ? (
              <div className="iw-filter-empty">
                <b>{PROVIDER_LABELS[filter]} 下没有记录</b>
                <button className="iw-link" type="button" onClick={() => setFilter('all')}>看全部</button>
              </div>
            ) : (
              <ol className="iw-rounds">
                {filteredGenerations.map(generation => (
                  <Round
                    key={generation.id}
                    generation={generation}
                    number={roundNumbers.get(generation.id)}
                    parentAsset={parentOf(generation)}
                    selectedAssetId={session.selectedAssetId}
                    current={generation.id === selectedGeneration?.id}
                    keyboardNav={keyboardNav}
                    onSelect={asset => void chooseAsset(generation, asset, { reveal: true })}
                    onReuse={() => void reuseRound(generation)}
                  />
                ))}
              </ol>
            )}
          </div>

          <Composer
            app={app}
            draft={draft}
            setDraft={setDraft}
            textareaRef={textareaRef}
            refInputRef={refInputRef}
            refs={refs}
            maxRefs={maxRefs}
            provider={provider}
            onProvider={changeProvider}
            count={count}
            onCount={setCount}
            busy={busy}
            sending={sending}
            configured={configured}
            anchorAsset={anchored ? selectedAsset : null}
            editIntent={editIntent}
            onDetach={() => setDetached(true)}
            onSend={() => void sendText()}
            review={review}
            refine={refine}
            onToggleRefine={toggleRefine}
            onReviewChange={prompt => setReview(current => current && { ...current, prompt })}
            onReviewFeedback={feedback => setReview(current => current && { ...current, feedback })}
            onReviewConfirm={() => review && !review.writing && review.prompt.trim() && void generate(review.text, review.prompt.trim(), review)}
            onReviewRaw={() => review && void generate(review.text, '', review)}
            onReviewRevise={() => review && void draftPrompt({ text: review.text, previous: review.prompt, feedback: review.feedback })}
            onReviewCancel={() => setReview(null)}
            onPickReference={pickReference}
            onFiles={files => void addFiles(files)}
            onAssetDrop={addAssetReferenceById}
            onRemoveReference={removeReference}
            onConfigure={id => setSettings({ provider: id })}
            style={style}
            library={library}
            onStyle={setStyle}
            onOpenStylePicker={() => { if (!library) void loadLibrary() }}
          />
        </section>}
    extras={<>
      <span className="iw-reference-status" role="status">{refs.length ? `当前对话有 ${refs.length} 张参考图` : ''}</span>
      {rootRef.current?.isConnected ? createPortal(overlays, rootRef.current) : overlays}
    </>}/>

}

/* ───────────────────────── model status popover ───────────────────────── */

function ModelStatus({ app, open, anchorRef, pos, onClose, onManage }) {
  const pop = useRef(null)
  useDismiss(open, onClose, [anchorRef, pop])
  const count = app.configuredCount
  const style = pos ? { top: pos.top, left: pos.left } : undefined
  return (
    <div className="iw-pop iw-status-pop is-sidebar-pop" style={style} ref={pop} role="dialog" aria-label="模型与密钥">
      <div className="iw-pop-head">
        <span className="iw-eyebrow">模型与密钥</span>
        <span className={cx('b-status', count > 0 ? 'lime' : 'yellow', 'num')}>
          {count}/{PROVIDER_IDS.length} 已连接
        </span>
        <button className="iw-btn is-ghost is-icon is-xs" type="button" onClick={onClose} aria-label="关闭模型面板">
          <IconClose size={13} />
        </button>
      </div>
      {PROVIDER_IDS.map(id => {
        const info = app.providers?.[id]
        const on = Boolean(info?.configured)
        return (
          <button key={id} type="button" className="iw-status-row" onClick={() => { onClose(); onManage(id) }}>
            <span className={cx('iw-dot', on ? 'is-ok' : 'is-idle')} />
            <span className="iw-status-name">
              <b>{info?.product || PROVIDER_LABELS[id]}</b>
              <span>{(info?.maxRefs ?? REF_FALLBACK[id]) ? `参考图 ≤ ${info?.maxRefs ?? REF_FALLBACK[id]}` : '仅文生图'}</span>
            </span>
            <ProviderLogo provider={id} />
            <span className={cx('iw-status-state', on && 'is-on')}>{on ? '已连接' : '去连接'}</span>
          </button>
        )
      })}
      <button type="button" className="iw-pop-foot iw-pop-link" onClick={() => { onClose(); onManage(null) }}>
        <IconLock size={12} />密钥统一在「设置 → 接口与密钥」管理<IconRight size={11} />
      </button>
    </div>
  )
}

/* ───────────────────────── welcome ───────────────────────── */

function Welcome({ app, onConfigure, onStarter, library, onStyle }) {
  const configured = app.configuredCount > 0
  const shelf = (library?.styles || []).slice(0, 6)
  return (
    <div className="iw-welcome">
      <div className="iw-welcome-inner">
        <h1 className="iw-welcome-title">想做一张什么图？</h1>
        <p className="iw-welcome-lede">
          {configured ? '可以描述画面，也可以拖入参考图。' : '先连接生图模型，即可用文字或参考图开始。'}
        </p>

        {configured ? (
          <div className="iw-starters" role="list">
            {STARTERS.map((item, index) => (
              <button key={item.tag} type="button" role="listitem" className="iw-starter" style={{ '--i': index }} onClick={() => onStarter(item.text)}>
                <span className="iw-starter-tag">{pad(index + 1)} · {item.tag}</span>
                <span className="iw-starter-text">{item.text}</span>
                <span className="iw-starter-go" aria-hidden="true"><IconArrowUp size={13} /></span>
              </button>
            ))}
          </div>
        ) : (
          <button className="iw-btn is-primary" type="button" onClick={() => onConfigure()}>打开接口与密钥</button>
        )}

        {configured && shelf.length ? (
          <div className="iw-shelf">
            <div className="iw-shelf-head">
              <span className="iw-eyebrow">风格库 · {library.styles.length}</span>
            </div>
            <div className="iw-shelf-row">
              {shelf.map((item, index) => (
                <button key={item.name} type="button" className="iw-swatch" style={{ '--i': index }} onClick={() => onStyle(item)} title={item.summary}>
                  <StyleThumb item={item} />
                  <b>{item.title}</b>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}

/* ───────────────────────── round ───────────────────────── */

function Round({ generation, number, parentAsset, selectedAssetId, current, keyboardNav, onSelect, onReuse }) {
  const action = roundAction(generation)
  const running = generation.status === 'running'
  const uncertain = generation.status === 'uncertain'
  const failed = generation.status === 'error' || uncertain
  const planned = Math.min(4, Math.max(1, Number(generation.params?.count) || 1))
  const cells = running && generation.assets.length === 0 ? planned : generation.assets.length
  const ratio = ratioOf(generation.assets[0], generation.params?.size)
  const status = running ? (generation.recovering ? '接收原任务' : generation.upscale ? '放大中' : '生成中') : uncertain ? '待核对' : failed ? '未出图' : '完成'
  const operation = generationOperation(generation)
  const handoff = generation.handoff
  return (
    <li className={cx('iw-round', current && 'is-current', running && 'is-running', failed && 'is-failed')} style={{ '--ar': ratio }}>
      <div className="iw-round-rail">
        <span className="iw-round-no">{pad(number)}</span>
        <time className="iw-round-time">{formatTime(generation.createdAt)}</time>
      </div>
      <div className="iw-round-body">
        {handoff && <p className="iw-round-handoff">{handoff.from} → {handoff.to}
          {handoff.attachments.length > 0 && ` · ${handoff.attachments.length} 张参考图`}</p>}
        <div className="iw-round-head">
          {handoff ? <p className="iw-prompt iw-prompt-wrap iw-handoff-prompt">{handoff.text}</p> : <RoundPrompt text={generation.userText} />}
          <button className="iw-round-reuse" type="button" onClick={onReuse} title={action.title}>
            <IconRedo size={13} /><span>{action.label}</span>
          </button>
        </div>
        {handoff && <p className="iw-round-handoff" role="status">已接收 · {status}</p>}
        {failed ? null : (
          <p className="iw-agent" aria-live={running ? 'polite' : undefined}>
            {running ? <span className="iw-dots" aria-hidden="true"><i /><i /><i /></span> : null}
            {generation.assistantText}
          </p>
        )}
        {generation.edit ? (
          <p className="iw-edit-note">
            <span className="iw-tag is-accent"><IconCompare size={12} />局部修改</span>
            <span>基于 <b>{parentAsset?.label || '上一张'}</b> · 未提到的区域尽量保持</span>
          </p>
        ) : null}
        {generation.upscale ? (
          <p className="iw-edit-note">
            <IconUpscale size={12} aria-hidden="true" />
            <span>基于 <b>{parentAsset?.label || generation.parentLabel || '上一张'}</b> · {generation.upscale.factor} 倍{parentAsset?.width && generation.assets[0]?.width ? <> · <span className="iw-num">{parentAsset.width} × {parentAsset.height} → {generation.assets[0].width} × {generation.assets[0].height}</span></> : null}</span>
          </p>
        ) : null}

        {cells > 0 ? (
          <div className="iw-shots" data-cols={Math.min(4, cells)} style={{ '--cols': Math.min(4, cells) }}>
            {running && generation.assets.length === 0
              ? Array.from({ length: planned }, (_, index) => (
                <div className="iw-shot is-skeleton" key={index} style={{ '--i': index }} aria-hidden="true">
                  <span className="iw-shot-label">{generation.upscale ? `${String(generation.parentLabel || 'A').split('·')[0]}·${generation.upscale.factor}×` : String.fromCharCode(65 + index)}</span>
                </div>
              ))
              : generation.assets.map((asset, index) => (
                <Shot
                  key={asset.id}
                  asset={asset}
                  index={index}
                  on={asset.id === selectedAssetId}
                  alt={`${operation} 第 ${asset.label} 张`}
                  keyboardNav={keyboardNav}
                  onSelect={() => onSelect(asset)}
                />
              ))}
          </div>
        ) : null}

        {failed ? (
          <div className="iw-round-error" role="alert">
            <span>{generation.error || '这一轮没有生成成功。'}</span>
            {uncertain && generation.taskId ? <span>原任务编号：{generation.taskId}</span> : null}
            <button className="iw-link" type="button" onClick={onReuse}>{action.label}</button>
          </div>
        ) : null}

        {!handoff && <div className="iw-meta">
          <span className={cx('iw-meta-state', running && 'is-running', failed && 'is-failed')}>
            <i className={cx('iw-dot', running ? 'is-warn is-pulse' : failed ? 'is-bad' : 'is-ok')} />{status}
          </span>
          <span>{operation}</span>
          {generation.origin?.kind === 'chat' ? <span className="iw-meta-origin" title={generation.origin.ref}><IconChat size={12} />来自对话{generation.origin.label ? ` · ${generation.origin.label}` : ''}</span> : null}
        </div>}
      </div>
    </li>
  )
}

// Long descriptions show as a three-line summary in the log; the full text is one click away.
const PROMPT_SUMMARY_CHARS = 90

function RoundPrompt({ text }) {
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(() => String(text || '').length > PROMPT_SUMMARY_CHARS)
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el || open) return undefined
    const measure = () => {
      // Without layout (no height measured) fall back to the length guess.
      if (!el.clientHeight) return
      setOverflows(el.scrollHeight > el.clientHeight + 1)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, open])
  return (
    <div className="iw-prompt-wrap">
      <p ref={ref} className={cx('iw-prompt', !open && 'is-clamped')} title={!open && overflows ? text : undefined}>{text}</p>
      {overflows || open ? (
        <button className="iw-prompt-more" type="button" onClick={() => setOpen(value => !value)} aria-expanded={open}>
          {open ? '收起' : '展开全文'}
        </button>
      ) : null}
    </div>
  )
}

function Shot({ asset, index, on, alt, keyboardNav, onSelect }) {
  const [loaded, setLoaded] = useState(false)
  const ref = useRef(null)
  const imgRef = useCallback(node => {
    if (node && node.complete && node.naturalWidth > 0) setLoaded(true)
  }, [])
  useEffect(() => {
    if (on && keyboardNav.current) {
      keyboardNav.current = false
      ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [on])
  return (
    <div ref={ref} className={cx('iw-shot', on && 'is-on', loaded && 'is-loaded')} style={{ '--i': index }}>
      <button
        className="iw-shot-hit"
        type="button"
        onClick={onSelect}
        aria-pressed={on}
        aria-label={`选择 ${asset.label}`}
        draggable
        onDragStart={event => {
          event.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id)
          event.dataTransfer.effectAllowed = 'copy'
        }}
      >
        {asset.url ? <img ref={imgRef} src={asset.url} loading="lazy" decoding="async" alt={alt} draggable={false} onLoad={() => setLoaded(true)} /> : null}
      </button>
      <span className="iw-shot-label">{asset.label}</span>
    </div>
  )
}

/* ───────────────────────── composer ───────────────────────── */

function Composer({
  app, draft, setDraft, textareaRef, refInputRef, refs, maxRefs, provider, onProvider, count, onCount,
  busy, sending, configured, anchorAsset, editIntent, onDetach, onSend, onPickReference, onFiles,
  onAssetDrop, onRemoveReference, onConfigure, style, library, onStyle, onOpenStylePicker,
  review, refine, onToggleRefine, onReviewChange, onReviewFeedback, onReviewConfirm, onReviewRaw, onReviewRevise, onReviewCancel,
}) {
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const showContext = Boolean(anchorAsset) || refs.length > 0
  const accepts = event => {
    const types = Array.from(event.dataTransfer?.types || [])
    return types.includes('Files') || types.includes(ASSET_DRAG_TYPE)
  }
  const placeholder = !configured
    ? '先连接一个模型，然后在这里描述画面…'
    : anchorAsset
      ? `说要改 ${anchorAsset.label} 的哪里，或描述一张新的画面…`
      : '描述你要的画面、用途和氛围…'

  return (
    <div className="iw-composer">
      {review ? (
        <PromptReview
          review={review}
          count={editIntent ? 1 : count}
          busy={busy}
          onChange={onReviewChange}
          onFeedback={onReviewFeedback}
          onConfirm={onReviewConfirm}
          onRaw={onReviewRaw}
          onRevise={onReviewRevise}
          onCancel={onReviewCancel}
        />
      ) : null}
      <div
        className={cx('iw-compose', dragging && 'is-dragging', busy && 'is-busy', editIntent && 'is-edit', review && 'is-reviewing')}
        inert={review ? '' : undefined}
        aria-hidden={review ? true : undefined}
        onDragEnter={event => {
          if (!accepts(event)) return
          event.preventDefault()
          depth.current += 1
          setDragging(true)
        }}
        onDragOver={event => {
          if (!accepts(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        }}
        onDragLeave={() => {
          depth.current = Math.max(0, depth.current - 1)
          if (depth.current === 0) setDragging(false)
        }}
        onDrop={event => {
          if (!accepts(event)) return
          event.preventDefault()
          depth.current = 0
          setDragging(false)
          const assetId = event.dataTransfer.getData(ASSET_DRAG_TYPE)
          if (assetId) onAssetDrop(assetId)
          else onFiles(event.dataTransfer.files)
        }}
      >
        {showContext ? (
          <div className="iw-context">
            {anchorAsset ? (
              <div className={cx('iw-anchor', editIntent && 'is-edit')}>
                <img src={anchorAsset.url} alt="" loading="lazy" decoding="async" />
                <span className="iw-anchor-text">
                  <b>{editIntent ? `局部修改 ${anchorAsset.label}` : `已选 ${anchorAsset.label}`}</b>
                  <span>{editIntent ? '只改你指出的地方，出 1 张' : '说「改…」就会基于它修改'}</span>
                </span>
                <button type="button" className="iw-anchor-x" onClick={onDetach} aria-label="不基于这张" title="不基于这张">
                  <IconClose size={12} />
                </button>
              </div>
            ) : null}
            {refs.map(ref => (
              <div className="iw-ref" key={ref.id} title={ref.name} data-iw-reference={ref.assetId ? ref.id : undefined}>
                <img src={ref.url} alt={ref.name} loading="lazy" decoding="async" />
                {ref.label ? <span className="iw-ref-label">{ref.label}</span> : null}
                <button type="button" onClick={() => onRemoveReference(ref.id)} aria-label={`移除 ${ref.name}`}><IconClose size={10} /></button>
              </div>
            ))}
            {refs.length ? <span className="iw-ref-count iw-num">{refs.length}/{maxRefs}</span> : null}
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          value={draft}
          rows={2}
          maxLength={app?.limits?.maxText || 4000}
          placeholder={placeholder}
          onChange={event => setDraft(event.target.value)}
          onPaste={event => {
            const files = Array.from(event.clipboardData?.files || []).filter(file => file.type?.startsWith('image/'))
            if (files.length) {
              event.preventDefault()
              onFiles(files)
            }
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              onSend()
            }
          }}
          aria-label="创作描述"
        />

        <div className="iw-compose-bar">
          <button
            className={cx('iw-tool is-attach', refs.length > 0 && 'is-on')}
            type="button"
            onClick={onPickReference}
            disabled={maxRefs === 0}
            title={maxRefs === 0 ? '当前模型不支持参考图' : `添加参考图（最多 ${maxRefs} 张，也可拖入或粘贴）`}
          >
            <IconAttach size={15} />
            <span>参考图</span>
          </button>
          <details className="iw-compose-settings">
            <summary className="iw-tool">生成设置<IconChevron size={13} className="iw-tool-chev" /></summary>
            <div className="iw-compose-options">
              <StylePicker library={library} value={style} onChange={onStyle} onOpen={onOpenStylePicker} />
              <ModelPicker app={app} value={provider} onChange={onProvider} onConfigure={onConfigure} />
              <div className={cx('iw-seg', editIntent && 'is-locked')} role="radiogroup" aria-label="每次张数" title={editIntent ? '局部修改每次出 1 张' : '每次生成张数'}>
                {COUNTS.map(value => <button key={value} type="button" role="radio"
                  aria-checked={(editIntent ? 1 : count) === value} className={(editIntent ? 1 : count) === value ? 'is-on' : ''}
                  disabled={editIntent} onClick={() => onCount(value)}>{value}<span className="iw-seg-unit">张</span></button>)}
              </div>
              <button type="button" className={cx('iw-refine', refine && 'is-on')}
                onClick={onToggleRefine} aria-pressed={refine}>
                <IconSparkle size={14} /><span>{refine ? '先优化提示词' : '直接生成'}</span>
              </button>
            </div>
          </details>
          <span className="iw-compose-spacer" />
          <button
            className={cx('iw-send', draft.trim() && !busy && 'is-ready')}
            type="button"
            onClick={onSend}
            disabled={!draft.trim() || busy}
            aria-label={busy ? '正在处理' : /^登记原帖(?:[：:\s]|$)/u.test(draft) ? '登记原帖' : refine ? '优化提示词' : '生成'}
            title={busy ? (sending ? '正在提交' : '这一轮还在生成') : refine ? '先写提示词，确认后生成（Enter）' : '直接生成（Enter）'}
          >
            {busy ? <span className="iw-spinner" /> : <IconArrowUp size={16} />}
          </button>
        </div>

        {dragging ? (
          <div className="iw-drop" aria-hidden="true">
            <span>{maxRefs > 0 ? `松开，加入参考图 · 最多 ${maxRefs} 张` : '当前模型不支持参考图'}</span>
          </div>
        ) : null}
        <input ref={refInputRef} type="file" accept="image/*" multiple hidden onChange={event => { onFiles(event.target.files); event.target.value = '' }} />
      </div>
    </div>
  )
}

function PromptReview({ review, count, busy, onChange, onFeedback, onConfirm, onRaw, onRevise, onCancel }) {
  const area = useRef(null)
  const writing = review.writing
  const edited = Boolean(review.original) && review.prompt.trim() !== review.original.trim()
  useEffect(() => {
    if (!writing && review.prompt && area.current) {
      area.current.focus({ preventScroll: true })
      area.current.setSelectionRange(area.current.value.length, area.current.value.length)
    }
  }, [writing])
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(220, Math.max(72, el.scrollHeight)) + 'px'
  }, [review.prompt, writing])

  return (
    <section className={cx('iw-review', writing && 'is-writing', review.error && 'is-error')} aria-label="确认提示词" aria-busy={writing}>
      <header className="iw-review-head">
        <span className="iw-review-mark"><IconSparkle size={14} /></span>
        <span className="iw-review-title">
          <b>{writing ? (review.prompt ? '正在按你的意见改…' : '正在写提示词…') : review.error ? '提示词没写出来' : '确认提示词'}</b>
          <span>
            {review.edit ? '局部修改 · ' : ''}{review.styleTitle ? `风格「${review.styleTitle}」会接在后面 · ` : ''}确认后出 {count} 张
          </span>
        </span>
        <button className="iw-btn is-ghost is-icon is-xs" type="button" onClick={onCancel} aria-label="取消，回到输入" title="取消（Esc）"><IconClose size={13} /></button>
      </header>

      <p className="iw-review-said"><span>你说</span>{review.text}</p>

      {review.error ? (
        <p className="iw-review-error">{review.error}</p>
      ) : (
        <div className="iw-review-body">
          {writing && !review.prompt ? (
            <div className="iw-review-skeleton" aria-hidden="true"><i /><i /><i /></div>
          ) : (
            <textarea
              ref={area}
              value={review.prompt}
              readOnly={writing}
              onChange={event => onChange(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onConfirm() }
                if (event.key === 'Escape') { event.preventDefault(); onCancel() }
              }}
              aria-label="生成用的提示词，可以直接修改"
            />
          )}
          {review.note && !writing ? <p className="iw-review-note">{review.note}{edited ? ' · 已手动修改' : ''}</p> : null}
        </div>
      )}

      <form
        className="iw-review-revise"
        onSubmit={event => { event.preventDefault(); if (review.feedback?.trim() && !writing) onRevise() }}
      >
        <input
          value={review.feedback || ''}
          onChange={event => onFeedback(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onCancel() } }}
          placeholder={review.error ? '换个说法再试，或直接用原话生成' : '还想怎么改？比如「人物换成侧脸」「加一句标题」'}
          aria-label="修改意见"
          disabled={writing}
        />
        <button className="iw-btn is-ghost is-sm" type="submit" disabled={!review.feedback?.trim() || writing}>
          <IconRedo size={13} />按意见改
        </button>
      </form>

      <footer className="iw-review-foot">
        <button className="iw-btn is-text" type="button" onClick={onRaw} disabled={busy} title="不用扩写，按你原来那句生成">用原话生成</button>
        <span className="iw-compose-spacer" />
        <span className="iw-kbd-hint iw-hide-sm" aria-hidden="true"><kbd>⌘</kbd><kbd>⏎</kbd></span>
        <button className="iw-btn is-primary" type="button" onClick={onConfirm} disabled={writing || busy || !review.prompt.trim() || Boolean(review.error)}>
          {busy ? <><span className="iw-spinner" />提交中</> : <><IconArrowUp size={14} />按这个生成</>}
        </button>
      </footer>
    </section>
  )
}

function ModelPicker({ app, value, onChange, onConfigure }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef(null)
  const pop = useRef(null)
  useDismiss(open, () => setOpen(false), [anchor, pop])
  const label = value === 'auto' ? '自动选模型' : PROVIDER_LABELS[value]
  const options = ['auto', ...PROVIDER_IDS]

  useEffect(() => {
    if (!open) return
    requestAnimationFrame(() => pop.current?.querySelector('[aria-selected="true"]')?.focus())
  }, [open])

  function onListKey(event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = Array.from(pop.current?.querySelectorAll('[role="option"]') || [])
    const index = items.indexOf(document.activeElement)
    const next = items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]
    next?.focus()
  }

  return (
    <div className="iw-pop-anchor" ref={anchor}>
      <button className={cx('iw-tool', open && 'is-open')} type="button" onClick={() => setOpen(v => !v)} aria-haspopup="listbox" aria-expanded={open} title="选择模型">
        <span className={cx('iw-dot', value === 'auto' ? (app.configuredCount ? 'is-ok' : 'is-idle') : app.providers?.[value]?.configured ? 'is-ok' : 'is-idle')} />
        <span>{label}</span>
        <IconChevron size={13} className="iw-tool-chev" />
      </button>
      {open ? (
        <div className="iw-pop iw-picker" ref={pop} role="listbox" aria-label="选择模型" onKeyDown={onListKey}>
          {options.map(id => {
            const info = app.providers?.[id]
            const on = value === id
            const ready = id === 'auto' ? app.configuredCount > 0 : Boolean(info?.configured)
            const limit = id === 'auto' ? maxRefsFor(app, 'auto') : (info?.maxRefs ?? REF_FALLBACK[id])
            return (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={on}
                className={cx('iw-option', on && 'is-on', !ready && 'is-off')}
                onClick={() => {
                  setOpen(false)
                  if (!ready && id !== 'auto') onConfigure(id)
                  else onChange(id)
                }}
              >
                <span className="iw-option-main">
                  <b>{id === 'auto' ? '自动选模型' : info?.product || PROVIDER_LABELS[id]}</b>
                  <span>
                    {id === 'auto'
                      ? '按描述和参考图挑选已连接模型'
                      : `${info?.vendor || ''}${limit ? ` · 参考图 ≤ ${limit}` : ' · 仅文生图'}`}
                  </span>
                </span>
                {id === 'auto' ? null : ready ? null : <span className="iw-option-cta">去连接</span>}
                <span className="iw-option-check" aria-hidden="true">{on ? <IconCheck size={14} /> : null}</span>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

/* ───────────────────────── inspector ───────────────────────── */

function ReferenceShelf({ references, outputs, refs, onReference, onSelect }) {
  const pictures = outputs.flatMap(generation => generation.assets.map(asset => ({ generation, asset })))
  if (!pictures.length && !references.length) return null
  return <details className="iw-project-assets">
    <summary>关联参考</summary>
    {references.length > 0 && <div role="group" aria-label="参考图">
      {references.map(asset => {
        const added = refs.some(ref => ref.assetId === asset.id)
        return <button key={asset.id} type="button" title={asset.label} data-iw-added={added || undefined}
          aria-label={`${added ? '已在参考图' : '用作参考图'} ${asset.label}`} onClick={() => onReference(asset)}>
          <img src={asset.url} alt="" loading="lazy" decoding="async" />
        </button>
      })}
    </div>}
    {pictures.length > 0 && <div role="group" aria-label="相关对话的图">
      {pictures.map(({ generation, asset }) => <button key={asset.id} type="button" title={generation.userText}
        aria-label={`预览关联图 ${asset.label}`} onClick={() => onSelect(generation, asset)}>
        <img src={asset.url} alt="" loading="lazy" decoding="async" />
      </button>)}
    </div>}
  </details>
}

function GenerationClock({ started }) {
  const now = useNow(true)
  return <span className="iw-clock iw-num">{formatClock(now - (started || now))}</span>
}

function Inspector({ generation, asset, parentAsset, narrow, onSelect, onExport, onUseReference, referenced, canReference, onClose, onRetry, onOpen, onCopy, onUseStyle, onSaveStyle, upscale, busy, onUpscale, onUpscaleSetup, onDetail, sourceAction, references }) {
  const action = roundAction(generation)
  const running = generation?.status === 'running'
  const uncertain = generation?.status === 'uncertain'
  const failed = generation?.status === 'error' || uncertain
  const [mode, setMode] = useState('view')
  const enlarged = Boolean(generation?.upscale)
  const canCompare = Boolean((generation?.edit || enlarged) && parentAsset && asset)
  const ready = Boolean(generation && !running && !failed && asset)
  useEffect(() => { setMode('view') }, [asset?.id])
  const ratio = ratioOf(asset, generation?.params?.size)
  const images = generation?.assets || []
  const index = images.findIndex(item => item.id === asset?.id)
  const step = direction => { if (images.length > 1) onSelect(images[(index + direction + images.length) % images.length]) }

  return (
    <div className="iw-insp-inner">
      {(sourceAction || canCompare || narrow) && <div className="iw-insp-head">
        {sourceAction}
        <div className="iw-insp-tools">
          {canCompare ? (
            <div className="iw-seg is-small" role="tablist" aria-label="查看方式">
              <button type="button" role="tab" aria-selected={mode === 'view'} className={mode === 'view' ? 'is-on' : ''} onClick={() => setMode('view')}>成片</button>
              <button type="button" role="tab" aria-selected={mode === 'compare'} className={mode === 'compare' ? 'is-on' : ''} onClick={() => setMode('compare')}>{enlarged ? '看细节' : '对比'}</button>
            </div>
          ) : null}
          {narrow ? (
            <button className="iw-btn is-ghost is-icon" type="button" onClick={onClose} aria-label="收起成果">
              <IconClose size={15} />
            </button>
          ) : null}
        </div>
      </div>}

      <div className={ready ? 'rs-columns iw-album' : 'iw-album'}>
      <figure className="iw-paper-photo">
        <div className="iw-stage">
        {!generation ? (
          <Proof ratio={3 / 4} empty>
            <div className="iw-proof-empty">
              <b>选中的图会出现在这里</b>
            </div>
          </Proof>
        ) : running ? (
          <Proof ratio={ratio} empty developing>
            <div className="iw-proof-empty">
              <GenerationClock started={generation.createdAt}/>
              <b>{generation.recovering ? '正在接收原任务' : generation.upscale ? '正在放大' : '正在出图'}</b>
              <p>{generation.upscale ? `${generation.upscale.label} · ${generation.upscale.factor} 倍 · 一般一分钟内` : `${generation.providerProduct || generation.model} · ${generation.params?.count || 1} 张`}</p>
            </div>
          </Proof>
        ) : failed ? (
          <Proof ratio={3 / 4} empty>
            <div className="iw-proof-empty is-failed">
              <b>{uncertain ? '原任务结果待核对' : '这一轮没有成片'}</b>
              <p>{generation.error || '可以改一下描述，或稍后重试。'}</p>
              <button className="iw-btn is-outline is-sm" type="button" title={action.title} onClick={onRetry}><IconRedo size={13} />{action.label}</button>
            </div>
          </Proof>
        ) : asset ? (
          mode === 'compare' && canCompare ? (
            enlarged ? (
              <DetailCompare key={asset.id} before={parentAsset} after={asset} ratio={ratio} load={onDetail} />
            ) : (
              <Proof ratio={ratio}>
                <CompareSlider before={parentAsset} after={asset} />
              </Proof>
            )
          ) : (
            <Proof ratio={ratio}>
              <button className="iw-proof-img" type="button" onClick={onOpen} aria-label={`放大查看 ${asset.label}`}>
                <img key={asset.id} src={asset.url} alt={`${generationOperation(generation)} 成片 ${asset.label}`} decoding="async" draggable={false} />
                <span className="iw-proof-zoom" aria-hidden="true"><IconExpand size={15} /></span>
              </button>
            </Proof>
          )
        ) : null}
      </div>

        {ready && <figcaption><b>{asset.label}</b>{images.length > 1 && <div className="iw-photo-paging">
          <button type="button" aria-label="上一张配图" onClick={() => step(-1)}>←</button>
          <span aria-live="polite">{index + 1} / {images.length}</span>
          <button type="button" aria-label="下一张配图" onClick={() => step(1)}>→</button>
        </div>}</figcaption>}
      </figure>
      {ready && <aside className="rs-panel iw-album-details">
          {generation.assets.length > 1 ? (
            <div className="iw-variants">
              <div className="iw-variants-head">
                <span className="iw-eyebrow">同轮配图</span>
                <span className="iw-kbd-hint"><kbd>←</kbd><kbd>→</kbd> 切换</span>
              </div>
              <div className="iw-variant-strip" style={{ '--ar': ratio }}>
                {generation.assets.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={cx('iw-variant', item.id === asset.id && 'is-on')}
                    onClick={() => onSelect(item)}
                    aria-pressed={item.id === asset.id}
                    title={`选择 ${item.label}`}
                  >
                    <img src={item.url} alt="" loading="lazy" decoding="async" draggable={false} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

        {images.length < 2 && <h3>当前配图</h3>}
        {asset.width && asset.height ? <p className="iw-album-facts">{asset.width} × {asset.height}{generation.style?.title && ' · ' + generation.style.title}</p> : null}
      {ready ? (
        <div className="iw-insp-foot">
          <button className="iw-btn is-primary" type="button" onClick={onExport}>
            <IconDownload size={15} />导出原图
          </button>
          <button className="iw-btn is-outline" type="button" onClick={onUseReference} disabled={!canReference || referenced} title={!canReference ? '当前模型不支持参考图' : undefined}>
            {referenced ? <><IconCheck size={14} />已在参考图</> : '用作参考图'}
          </button>
        </div>
      ) : null}

      {ready ? (
        <details className="iw-details">
          <summary>图片详情</summary>
          <div className="iw-caption">
            <div className="iw-caption-head">
              <span className="iw-caption-model">{generation.upscale && '放大模型 · '}{generation.providerProduct || generation.model}</span>
              <button className="iw-btn is-ghost is-icon is-xs" type="button" onClick={onCopy} title="复制描述" aria-label="复制描述"><IconCopy size={14} /></button>
            </div>
            {generation.expandedPrompt ? (
              <details className="iw-expanded">
                <summary><IconSparkle size={12} />生成用的提示词</summary>
                <p>{generation.expandedPrompt}</p>
              </details>
            ) : null}
            <UpscalePanel key={asset.id} asset={asset} info={upscale} busy={busy} onRun={onUpscale} onSetup={onUpscaleSetup} />
            <button className="iw-extract" type="button" onClick={onSaveStyle}>
              <IconSparkle size={14} />
              <span><b>提炼成风格</b></span>
              <IconRight size={13} />
            </button>
          </div>

          <dl className="iw-specs">
            <div><dt>尺寸</dt><dd className="iw-num">{asset.width && asset.height ? `${asset.width} × ${asset.height}` : generation.params?.size || '—'}</dd></div>
            <div><dt>耗时</dt><dd className="iw-num">{formatElapsed(generation.elapsedMs)}</dd></div>
            <div><dt>张数</dt><dd className="iw-num">{generation.assets.length}</dd></div>
            <div><dt>参考图</dt><dd className="iw-num">{generation.referenceCount ? `${generation.referenceCount} 张` : '—'}</dd></div>
            <div className="is-wide">
              <dt>风格</dt>
              <dd>
                {generation.style ? (
                  <button className="iw-link" type="button" onClick={() => onUseStyle(generation.style.name)} title="下一轮也用这个风格">
                    {generation.style.title}<span className="iw-num iw-dim"> v{generation.style.version}</span>
                  </button>
                ) : '—'}
              </dd>
            </div>
            <div className="is-wide"><dt>接口</dt><dd className="iw-num iw-ellipsis" title={generation.modelId}>{generation.modelId || '—'}</dd></div>
          </dl>

        </details>
      ) : null}
      </aside>}
      </div>
      {references}
    </div>
  )
}

function Proof({ ratio, empty = false, developing = false, children }) {
  return (
    <div className={cx('iw-proof', empty && 'is-empty', developing && 'is-developing')} style={{ '--ar': ratio }}>
      <i className="iw-crop is-tl" /><i className="iw-crop is-tr" /><i className="iw-crop is-bl" /><i className="iw-crop is-br" />
      {children}
    </div>
  )
}

/** Megapixels, the way a camera box would print it. */
function megapixels(width, height) {
  const mp = (width * height) / 1e6
  return mp >= 10 ? `${Math.round(mp)}` : mp.toFixed(1).replace(/\.0$/u, '')
}

/**
 * Enlarge the selected picture. Closed it is one quiet row; open it asks two
 * things (how, how much), shows the size that will come out, and goes.
 */
function UpscalePanel({ asset, info, busy, onRun, onSetup }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState('faithful')
  const [factor, setFactor] = useState(2)
  const [sending, setSending] = useState(false)
  const modes = info?.modes || []
  const current = modes.find(item => item.id === mode) || modes[0]
  const sized = asset.width > 0 && asset.height > 0
  const fits = useCallback((item, times) => !sized || asset.width * asset.height * times * times <= item.maxOutputPixels, [asset.width, asset.height, sized])
  // A size that is already past what any mode can produce: say so instead of offering a dead control.
  const reachable = [...new Set(modes.flatMap(item => item.factors.filter(times => fits(item, times))))].sort((a, b) => a - b)
  const possible = reachable.length > 0

  useEffect(() => {
    if (current && !fits(current, factor)) {
      const next = current.factors.find(times => fits(current, times))
      if (next) setFactor(next)
    }
  }, [current, factor, fits])

  if (!info) return null
  if (!modes.length) {
    return <p className="iw-up-note">{info.reason}</p>
  }
  if (!info.available) {
    return (
      <button className="iw-extract" type="button" onClick={onSetup}>
        <IconUpscale size={14} />
        <span><b>高清放大</b>需要 fal.ai 的密钥，填一次就能用</span>
        <IconRight size={13} />
      </button>
    )
  }
  if (!possible) {
    return <p className="iw-up-note"><IconUpscale size={13} />这张已经是 {asset.width} × {asset.height}，再放大就超过上限了。</p>
  }
  if (!open) {
    return (
      <button className="iw-extract" type="button" onClick={() => setOpen(true)} aria-expanded="false">
        <IconUpscale size={14} />
        <span><b>高清放大</b>{sized ? `现在 ${asset.width} × ${asset.height}，${reachable.length > 1 ? `可以放大到 ${reachable.join(' 倍或 ')} 倍` : `还可以再放大 ${reachable[0]} 倍`}` : '放大到 2 倍或 4 倍，变清晰'}</span>
        <IconRight size={13} />
      </button>
    )
  }
  const usable = fits(current, factor)
  async function run() {
    if (!usable || sending || busy) return
    setSending(true)
    const ok = await onRun(current.id, factor)
    if (!ok) setSending(false)
  }
  return (
    <div className="iw-up" role="group" aria-label="高清放大">
      <div className="iw-up-head">
        <b><IconUpscale size={14} />放大 {asset.label}</b>
        <button className="iw-btn is-ghost is-icon is-xs" type="button" onClick={() => setOpen(false)} aria-label="收起高清放大"><IconClose size={13} /></button>
      </div>
      <div className="iw-up-modes" role="radiogroup" aria-label="放大方式">
        {modes.map(item => (
          <button key={item.id} type="button" role="radio" aria-checked={item.id === current.id} className={cx('iw-up-mode', item.id === current.id && 'is-on')} onClick={() => setMode(item.id)}>
            <b>{item.label}</b>
            <span>{item.summary}</span>
          </button>
        ))}
      </div>
      <div className="iw-up-row">
        <div className="iw-seg" role="radiogroup" aria-label="放大倍数">
          {current.factors.map(times => (
            <button key={times} type="button" role="radio" aria-checked={times === factor} className={times === factor ? 'is-on' : ''} disabled={!fits(current, times)} title={fits(current, times) ? undefined : `${current.label}出不了这么大的图`} onClick={() => setFactor(times)}>{times} 倍</button>
          ))}
        </div>
        {sized ? (
          <p className="iw-up-size iw-num" aria-live="polite">
            <span>{asset.width} × {asset.height}</span>
            <IconRight size={11} />
            <b>{asset.width * factor} × {asset.height * factor}</b>
            <i>{megapixels(asset.width * factor, asset.height * factor)} 百万像素</i>
          </p>
        ) : null}
      </div>
      <div className="iw-up-foot">
        <p>{busy && !sending ? '这个创作里还有一轮在生成，等它完成。' : `用 fal.ai 上的 ${current.product.replace('（fal.ai）', '')}，按出图大小计费，图越大越贵。`}</p>
        <button className="iw-btn is-primary is-sm" type="button" onClick={() => void run()} disabled={!usable || sending || busy}>
          {sending ? '已开始…' : `放大到 ${factor} 倍`}
        </button>
      </div>
    </div>
  )
}

/**
 * Before and after an enlargement, judged where it matters: one spot of the
 * picture at the enlarged picture's real pixels, the original scaled to match.
 * Click the small map to move the spot.
 */
function DetailCompare({ before, after, ratio, load }) {
  const [point, setPoint] = useState({ x: 0.5, y: 0.5 })
  const [pair, setPair] = useState(null)
  const [state, setState] = useState('loading')
  const loader = useLatest(load)
  useEffect(() => {
    let live = true
    setState(previous => (previous === 'ready' ? 'moving' : 'loading'))
    const timer = setTimeout(() => {
      loader.current(point).then(result => {
        if (!live) return
        setPair(result.detail)
        setState('ready')
      }).catch(() => { if (live) setState('failed') })
    }, 120)
    return () => { live = false; clearTimeout(timer) }
  }, [point.x, point.y])

  // Without a crop from the host, fall back to the whole-picture slider.
  if (state === 'failed') {
    return <Proof ratio={ratio}><CompareSlider before={before} after={after} /></Proof>
  }
  const span = pair && after.width ? Math.min(1, pair.size / after.width) : 0.25
  const spanY = pair && after.height ? Math.min(1, pair.size / after.height) : 0.25
  const pick = event => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    setPoint({
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    })
  }
  const nudge = event => {
    const step = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[event.key]
    if (!step) return
    event.preventDefault()
    setPoint(p => ({ x: Math.min(1, Math.max(0, p.x + step[0])), y: Math.min(1, Math.max(0, p.y + step[1])) }))
  }
  return (
    <div className={cx('iw-detail', state !== 'ready' && 'is-loading')}>
      <div className="iw-detail-view">
        {pair ? (
          <CompareSlider before={{ url: pair.before, label: before.label }} after={{ url: pair.after, label: after.label }} words={['放大前', '放大后']} />
        ) : <span className="iw-detail-wait iw-mono-sm">正在取细节…</span>}
      </div>
      <div className="iw-detail-bar">
        <button
          className="iw-detail-map"
          type="button"
          style={{ '--ar': ratio, '--x': point.x, '--y': point.y, '--w': span, '--h': spanY }}
          onClick={pick}
          onKeyDown={nudge}
          aria-label="选择要对比的位置：点一下，或用方向键移动"
        >
          <img src={after.url} alt="" loading="lazy" decoding="async" draggable={false} />
          <i aria-hidden="true" />
        </button>
        <p>
          <b>同一处，按放大后的原尺寸对照</b>
          左右拖动分界线；在小图上点一下，换一处看。
        </p>
      </div>
    </div>
  )
}

function CompareSlider({ before, after, words = ['改前', '改后'] }) {
  const [pos, setPos] = useState(50)
  const box = useRef(null)
  const dragging = useRef(false)
  const update = clientX => {
    const rect = box.current?.getBoundingClientRect()
    if (!rect || !rect.width) return
    setPos(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)))
  }
  return (
    <div
      className="iw-compare"
      ref={box}
      style={{ '--pos': `${pos}%` }}
      onPointerDown={event => {
        dragging.current = true
        event.currentTarget.setPointerCapture?.(event.pointerId)
        update(event.clientX)
      }}
      onPointerMove={event => { if (dragging.current) update(event.clientX) }}
      onPointerUp={() => { dragging.current = false }}
      onPointerCancel={() => { dragging.current = false }}
    >
      <img className="iw-compare-after" src={after.url} alt={`${words[1]} ${after.label}`} decoding="async" draggable={false} />
      <img className="iw-compare-before" src={before.url} alt={`${words[0]} ${before.label}`} decoding="async" draggable={false} />
      <span className="iw-compare-tag is-before">{words[0]} {before.label}</span>
      <span className="iw-compare-tag is-after">{words[1]} {after.label}</span>
      <div
        className="iw-compare-handle"
        role="slider"
        tabIndex={0}
        aria-label={`${words[0]}${words[1]}分界`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pos)}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft') { event.preventDefault(); setPos(p => Math.max(0, p - 5)) }
          if (event.key === 'ArrowRight') { event.preventDefault(); setPos(p => Math.min(100, p + 5)) }
        }}
      >
        <span><IconLeft size={11} /><IconRight size={11} /></span>
      </div>
    </div>
  )
}

/* ───────────────────────── overlays ───────────────────────── */

function Toast({ notice, onClose }) {
  return (
    <div className={cx('iw-toast', `is-${notice.kind || 'info'}`)} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <i className="iw-toast-mark" aria-hidden="true">{notice.kind === 'success' ? <IconCheck size={13} /> : notice.kind === 'error' ? '!' : 'i'}</i>
      <span>{notice.text}</span>
      <button type="button" onClick={onClose} aria-label="关闭提示"><IconClose size={13} /></button>
    </div>
  )
}

function useDialog(onClose) {
  const ref = useRef(null)
  const close = useLatest(onClose)
  useEffect(() => {
    const previous = document.activeElement
    const node = ref.current
    const first = node?.querySelector('[data-autofocus]') || node?.querySelector('input, button:not([disabled])')
    first?.focus?.({ preventScroll: true })
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close.current()
        return
      }
      if (event.key !== 'Tab' || !node) return
      const focusables = Array.from(node.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href], [tabindex="0"]'))
      if (!focusables.length) return
      const firstEl = focusables[0]
      const lastEl = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === firstEl) { event.preventDefault(); lastEl.focus() }
      else if (!event.shiftKey && document.activeElement === lastEl) { event.preventDefault(); firstEl.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous && typeof previous.focus === 'function') previous.focus({ preventScroll: true })
    }
  }, [])
  return ref
}

function Lightbox({ items, index, onIndex, onClose, onExport, onChoose }) {
  const ref = useDialog(onClose)
  const item = items[index]
  const go = useLatest(delta => onIndex(Math.min(items.length - 1, Math.max(0, index + delta))))
  useEffect(() => {
    const onKey = event => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); go.current(-1) }
      if (event.key === 'ArrowRight') { event.preventDefault(); go.current(1) }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  if (!item) return null
  const { generation, asset } = item
  const operation = generationOperation(generation)
  return (
    <div className="iw-lightbox" role="dialog" aria-modal="true" aria-label={`查看 ${asset.label}`} ref={ref}>
      <div className="iw-lb-top">
        <div className="iw-lb-title">
          <b>{asset.label}</b>
          <span>{operation}</span>
          <span className="iw-num">{asset.width && asset.height ? `${asset.width} × ${asset.height}` : generation.params?.size}</span>
        </div>
        <span className="iw-lb-count iw-num">{pad(index + 1)} / {pad(items.length)}</span>
        <div className="iw-lb-actions">
          <button className="iw-btn is-glass" type="button" onClick={() => onChoose(item)}><IconCheck size={14} />选这张</button>
          <button className="iw-btn is-glass" type="button" onClick={() => onExport(item)}><IconDownload size={14} />导出</button>
          <button className="iw-btn is-glass is-icon" type="button" onClick={onClose} aria-label="关闭" data-autofocus><IconClose size={16} /></button>
        </div>
      </div>
      <div className="iw-lb-stage" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
        <img key={asset.id} src={asset.url} alt={`${operation} ${asset.label}`} decoding="async" draggable={false} />
        <button className="iw-lb-nav is-prev" type="button" onClick={() => go.current(-1)} disabled={index === 0} aria-label="上一张"><IconLeft size={20} /></button>
        <button className="iw-lb-nav is-next" type="button" onClick={() => go.current(1)} disabled={index === items.length - 1} aria-label="下一张"><IconRight size={20} /></button>
      </div>
      <p className="iw-lb-prompt">{generation.userText}</p>
    </div>
  )
}

function ModalShell({ className, labelledBy, onClose, children }) {
  const ref = useDialog(onClose)
  return (
    <div className="iw-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className={cx('iw-modal', className)} role="dialog" aria-modal="true" aria-labelledby={labelledBy} ref={ref}>
        {children}
      </div>
    </div>
  )
}


const SWATCH_TONES = ['#e7e5e4', '#dbeafe', '#e0e7ff', '#ede9fe', '#fce7f3', '#fef3c7', '#dcfce7', '#cffafe']

function toneFor(name) {
  let hash = 0
  for (const char of String(name || '')) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return SWATCH_TONES[hash % SWATCH_TONES.length]
}

function StyleThumb({ item, large = false }) {
  if (item?.cover) return <span className={cx('iw-style-thumb', large && 'is-large')}><img src={item.cover} alt="" loading="lazy" decoding="async" draggable={false} /></span>
  return (
    <span className={cx('iw-style-thumb is-type', large && 'is-large')} style={{ '--tone': toneFor(item?.name) }} aria-hidden="true">
      <i>{String(item?.title || '?').slice(0, 2)}</i>
    </span>
  )
}

function StylePicker({ library, value, onChange, onOpen }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const anchor = useRef(null)
  const pop = useRef(null)
  const input = useRef(null)
  function toggle() {
    if (!open) onOpen()
    setOpen(!open)
  }
  useDismiss(open, () => setOpen(false), [anchor, pop])
  useEffect(() => {
    if (open) {
      setQuery('')
      requestAnimationFrame(() => input.current?.focus())
    }
  }, [open])
  const all = library?.styles || []
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? all.filter(item => `${item.title} ${item.name} ${item.tags.join(' ')} ${item.summary}`.toLowerCase().includes(q))
      : all
    return list.slice(0, 40)
  }, [all, query])

  function onListKey(event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = Array.from(pop.current?.querySelectorAll('[role="option"]') || [])
    const index = items.indexOf(document.activeElement)
    const next = items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]
    next?.focus()
  }

  return (
    <div className="iw-pop-anchor" ref={anchor}>
      {value ? (
        <span className={cx('iw-style-chip', open && 'is-open')}>
          <button type="button" className="iw-style-chip-main" onClick={toggle} aria-haspopup="listbox" aria-expanded={open} title={value.summary}>
            <StyleThumb item={value} />
            <span>{value.title}</span>
          </button>
          <button type="button" className="iw-style-chip-x" onClick={() => onChange(null)} aria-label="不用风格" title="不用风格"><IconClose size={11} /></button>
        </span>
      ) : (
        <button className={cx('iw-tool', open && 'is-open')} type="button" onClick={toggle} aria-haspopup="listbox" aria-expanded={open} title="选择风格">
          <IconPalette size={15} />
          <span>风格</span>
        </button>
      )}
      {open ? (
        <div className="iw-pop iw-style-pop" ref={pop} onKeyDown={onListKey}>
          <div className="iw-style-search">
            <IconSearch size={14} />
            <input ref={input} value={query} onChange={event => setQuery(event.target.value)} placeholder={library ? `搜索 ${all.length} 个风格` : '搜索风格'} aria-label="搜索风格" />
          </div>
          <div className="iw-style-list" role="listbox" aria-label="风格">
            <button type="button" role="option" aria-selected={!value} className={cx('iw-style-option', !value && 'is-on')} onClick={() => { onChange(null); setOpen(false) }}>
              <span className="iw-style-thumb is-none" aria-hidden="true"><IconClose size={12} /></span>
              <span className="iw-option-main"><b>不用风格</b><span>只按描述出图</span></span>
              <span className="iw-option-check" aria-hidden="true">{!value ? <IconCheck size={14} /> : null}</span>
            </button>
            {visible.map(item => (
              <button key={item.name} type="button" role="option" aria-selected={value?.name === item.name} className={cx('iw-style-option', value?.name === item.name && 'is-on')} onClick={() => { onChange(item); setOpen(false) }}>
                <StyleThumb item={item} />
                <span className="iw-option-main">
                  <b>{item.title}{item.source === 'project' ? <em className="iw-badge">项目</em> : null}</b>
                  <span>{item.tags.join(' · ') || item.summary}</span>
                </span>
                <span className="iw-option-check" aria-hidden="true">{value?.name === item.name ? <IconCheck size={14} /> : null}</span>
              </button>
            ))}
            {!visible.length ? <p className="iw-style-empty">{!library ? '正在读取风格库…' : all.length ? '没有匹配的风格' : '风格库还是空的'}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function StyleLibraryModal({ api, library, initial, current, onReload, onLibrary, onClose, onPick, onNotice, onCleared, onTryDraft }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [detail, setDetail] = useState(null)
  const [studio, setStudio] = useState(initial?.studio || null)
  const [confirm, setConfirm] = useState('')
  const [failed, setFailed] = useState(false)
  const ref = useDialog(onClose)

  useEffect(() => {
    let alive = true
    void onReload(true).then(result => { if (alive && !result) setFailed(true) })
    return () => { alive = false }
  }, [])

  // Until the first answer arrives there is no count to show: not 0, not "empty".
  const loading = !library && !failed
  const styles = library?.styles || []
  const problems = library?.problems || []
  const categories = library?.categories || []
  const named = categories.filter(item => item.name)
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return styles.filter(item => (!category || (category === '__none' ? !item.category : item.category === category))
      && (!q || `${item.title} ${item.name} ${item.category || ''} ${item.tags.join(' ')} ${item.summary} ${item.prompt}`.toLowerCase().includes(q)))
  }, [styles, query, category])
  // Group by category when browsing everything without a search.
  const groups = useMemo(() => {
    if (category || query.trim()) return [{ name: '', items: visible }]
    const map = new Map()
    for (const item of visible) {
      const key = item.category || ''
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(item)
    }
    return [...map.entries()]
      .sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-Hans-CN')))
      .map(([name, items]) => ({ name, items }))
  }, [visible, category, query])

  async function openDetail(item) {
    setDetail({ ...item, loading: true })
    try {
      const result = await api.styleDetail(item.name)
      setDetail(result.style)
    } catch (error) {
      onNotice({ kind: 'error', text: messageFor(error) })
      setDetail(null)
    }
  }

  async function remove(item) {
    if (confirm !== item.name) { setConfirm(item.name); return }
    try {
      const result = await api.deleteStyle(item.name)
      onLibrary(result)
      onCleared(item.name)
      setDetail(null)
      onNotice({ kind: 'info', text: `「${item.title}」已移到 ~/.agents/.trash/image-styles。` })
    } catch (error) {
      onNotice({ kind: 'error', text: messageFor(error) })
    } finally {
      setConfirm('')
    }
  }

  async function move(item, next) {
    try {
      const result = await api.setStyleCategory(item.name, next)
      onLibrary(result)
      setDetail(current => current && current.name === item.name ? { ...current, category: next } : current)
      onNotice({ kind: 'success', text: next ? `已归到「${next}」` : '已移出分类' })
    } catch (error) {
      onNotice({ kind: 'error', text: messageFor(error) })
    }
  }

  const title = studio
    ? studio.mode === 'edit' ? '对话修改风格' : studio.mode === 'extract' ? '从成片提炼风格' : '对话新建风格'
    : detail ? detail.title : '风格库'

  return (
    <div className="iw-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className={cx('iw-modal iw-library', studio && 'is-studio')} role="dialog" aria-modal="true" aria-labelledby="iw-library-title" ref={ref}>
        <header className="iw-modal-head">
          <div>
            {!studio && !detail && (library || loading) && <span className="iw-eyebrow">
              {library ? `${styles.length} 种风格${named.length ? ` · ${named.length} 个分类` : ''}` : '读取中'}
            </span>}
            <h2 id="iw-library-title">{title}</h2>
            {!studio ? <p>每个风格都是 ~/.agents/skills 里的一个技能，项目对话里也能用；agent 通过 image_styles 搜索，不占技能目录。</p> : null}
          </div>
          <button className="iw-btn is-ghost is-icon" type="button" onClick={onClose} aria-label="关闭风格库"><IconClose size={16} /></button>
        </header>

        {studio ? (
          <StyleStudio
            api={api}
            seed={studio}
            onBack={() => {
              const back = studio.backTo
              setStudio(null)
              if (back) void openDetail(back)
            }}
            onSaved={result => {
              if (result.library) onLibrary(result.library)
              onNotice({ kind: 'success', text: `风格已保存：${result.saved.name}（v${result.saved.version}）` })
            }}
            onTry={onTryDraft}
            onUse={name => {
              const found = (library?.styles || []).find(item => item.name === name)
              if (found) onPick(found)
            }}
            onNotice={onNotice}
          />
        ) : detail ? (
          <div className="iw-modal-body iw-style-detail">
            <button className="iw-link iw-back" type="button" onClick={() => setDetail(null)}><IconLeft size={13} />全部风格</button>
            <div className="iw-style-hero">
              <StyleThumb item={detail} large />
              <div className="iw-style-hero-main">
                <p className="iw-style-summary">{detail.summary}</p>
                <div className="iw-style-tags">{detail.tags.map(item => <span key={item} className="iw-tag">{item}</span>)}</div>
                <dl className="iw-specs">
                  <div className="is-wide">
                    <dt>分类</dt>
                    <dd><CategoryMenu value={detail.category || ''} categories={named} onChange={next => void move(detail, next)} /></dd>
                  </div>
                  <div><dt>默认比例</dt><dd className="iw-num">{detail.ratio || '—'}</dd></div>
                  <div><dt>版本</dt><dd className="iw-num">v{detail.version}</dd></div>
                  <div><dt>偏好模型</dt><dd>{detail.prefer?.length ? detail.prefer.map(id => PROVIDER_LABELS[id] || id).join(' › ') : '自动'}</dd></div>
                  <div><dt>参考图</dt><dd className="iw-num">{detail.refCount ? `${detail.refCount} 张` : '—'}</dd></div>
                  <div className="is-wide"><dt>技能</dt><dd className="iw-num iw-ellipsis" title={detail.path}>{detail.name}</dd></div>
                </dl>
              </div>
            </div>
            <div className="iw-style-block">
              <span className="iw-eyebrow">风格提示词</span>
              <p className="iw-style-prompt">{detail.prompt}</p>
              {detail.negative ? <p className="iw-style-negative"><b>避免</b>{detail.negative}</p> : null}
            </div>
            {detail.refs?.length ? (
              <div className="iw-style-block">
                <span className="iw-eyebrow">风格参考图 · 随请求发送</span>
                <div className="iw-style-refs">{detail.refs.map((url, index) => <img key={index} src={url} alt={`参考 ${index + 1}`} loading="lazy" decoding="async" />)}</div>
              </div>
            ) : null}
            <div className="iw-style-actions">
              <button className="iw-btn is-primary" type="button" onClick={() => onPick(detail)} disabled={detail.loading}>
                {current?.name === detail.name ? <><IconCheck size={14} />正在使用</> : '用这个风格'}
              </button>
              <button className="iw-btn is-outline" type="button" onClick={() => setStudio({ mode: 'edit', styleName: detail.name, backTo: detail })} disabled={detail.loading}>
                <IconChat size={14} />对话修改
              </button>
              <span className="iw-compose-spacer" />
              <button className={cx('iw-btn is-text', confirm === detail.name && 'is-danger')} type="button" onClick={() => void remove(detail)} onBlur={() => setConfirm('')}>
                <IconTrash size={14} />{confirm === detail.name ? '再点一次确认删除' : '删除'}
              </button>
            </div>
          </div>
        ) : (
          <div className="iw-library-split">
            <nav className="iw-cat-rail" aria-label="风格分类">
              <button type="button" className={cx('iw-cat', !category && 'is-on')} onClick={() => setCategory('')}>
                <span>全部</span>{library ? <span className="iw-num">{styles.length}</span> : null}
              </button>
              {named.map(item => (
                <button key={item.name} type="button" className={cx('iw-cat', category === item.name && 'is-on')} onClick={() => setCategory(item.name)}>
                  <span>{item.name}</span><span className="iw-num">{item.count}</span>
                </button>
              ))}
              {categories.some(item => !item.name) ? (
                <button type="button" className={cx('iw-cat is-muted', category === '__none' && 'is-on')} onClick={() => setCategory('__none')}>
                  <span>未分类</span><span className="iw-num">{categories.find(item => !item.name).count}</span>
                </button>
              ) : null}
              <p className="iw-cat-hint">在对话里说「把胶片暖调归到摄影」也能整理分类。</p>
            </nav>
            <div className="iw-library-main">
              <div className="iw-library-tools">
                <div className="iw-history-search">
                  <IconSearch size={15} />
                  <input value={query} onChange={event => setQuery(event.target.value)} placeholder="按名称、分类、标签或描述查找" aria-label="查找风格" data-autofocus />
                </div>
              </div>
              <div className="iw-modal-body iw-library-body">
                {loading ? (
                  <div className="iw-library-loading" role="status" aria-live="polite"><span className="iw-spinner" /><span>正在读取风格库…</span></div>
                ) : null}
                {!library && failed ? (
                  <div className="iw-library-loading" role="alert">
                    <span>风格库没读出来。</span>
                    <button className="iw-link" type="button" onClick={() => { setFailed(false); void onReload(true).then(result => { if (!result) setFailed(true) }) }}>再试一次</button>
                  </div>
                ) : null}
                {library && !visible.length ? <p className="iw-history-empty">{styles.length ? '没有匹配的风格。' : '风格库还是空的。点「对话新建」，说一句你想要的感觉。'}</p> : null}
                {groups.map(group => (
                  <section key={group.name || '__all'} className="iw-style-group">
                    {groups.length > 1 ? (
                      <h3 className="iw-group-head">
                        <span>{group.name || '未分类'}</span>
                        <span className="iw-num">{group.items.length}</span>
                      </h3>
                    ) : null}
                    <div className="iw-style-grid">
                      {group.items.map((item, index) => (
                        <button key={item.name} type="button" className={cx('iw-style-card', current?.name === item.name && 'is-on')} style={{ '--i': Math.min(index, 12) }} onClick={() => void openDetail(item)}>
                          <StyleThumb item={item} large />
                          <span className="iw-style-card-text">
                            <b>{item.title}{item.source === 'project' ? <em className="iw-badge">项目</em> : null}</b>
                            <span>{item.summary}</span>
                          </span>
                          {current?.name === item.name ? <span className="iw-style-card-on"><IconCheck size={12} /></span> : null}
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
                {problems.length ? (
                  <div className="iw-problems">
                    <span className="iw-eyebrow">格式有误 · {problems.length}</span>
                    {problems.map(item => (
                      <p key={item.path}><b>{item.name}</b> {item.problems.join('；')}<span className="iw-num iw-dim"> {item.path}</span></p>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        )}

        {!studio && !detail ? (
          <footer className="iw-modal-foot">
            <span className="iw-foot-note"><IconSparkle size={12} />选中一张成片，点检查栏的 ✦ 可以直接提炼风格</span>
            <button className="iw-btn is-primary" type="button" onClick={() => setStudio({ mode: 'create' })}><IconChat size={14} />对话新建</button>
          </footer>
        ) : null}
      </div>
    </div>
  )
}

function CategoryMenu({ value, categories, onChange }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const anchor = useRef(null)
  const pop = useRef(null)
  useDismiss(open, () => setOpen(false), [anchor, pop])
  function commit(next) {
    setOpen(false)
    setDraft('')
    if (next !== value) onChange(next)
  }
  return (
    <div className="iw-pop-anchor iw-catmenu" ref={anchor}>
      <button type="button" className={cx('iw-catmenu-btn', open && 'is-open')} onClick={() => setOpen(v => !v)} aria-haspopup="listbox" aria-expanded={open}>
        <IconFolder size={13} /><span>{value || '未分类'}</span><IconChevron size={12} />
      </button>
      {open ? (
        <div className="iw-pop iw-catmenu-pop" ref={pop} role="listbox" aria-label="移到分类">
          {categories.map(item => (
            <button key={item.name} type="button" role="option" aria-selected={item.name === value} className={cx('iw-option is-compact', item.name === value && 'is-on')} onClick={() => commit(item.name)}>
              <span className="iw-option-main"><b>{item.name}</b></span>
              <span className="iw-num iw-dim">{item.count}</span>
              <span className="iw-option-check" aria-hidden="true">{item.name === value ? <IconCheck size={13} /> : null}</span>
            </button>
          ))}
          {value ? <button type="button" className="iw-option is-compact" onClick={() => commit('')}><span className="iw-option-main"><b className="iw-dim">移出分类</b></span></button> : null}
          <form className="iw-catmenu-new" onSubmit={event => { event.preventDefault(); if (draft.trim()) commit(draft.trim().slice(0, 16)) }}>
            <IconPlus size={13} />
            <input value={draft} onChange={event => setDraft(event.target.value)} placeholder="新分类名，回车" maxLength={16} aria-label="新分类" />
          </form>
        </div>
      ) : null}
    </div>
  )
}

const DRAFT_FIELDS = [
  ['title', '风格名'],
  ['category', '分类'],
  ['summary', '一句话'],
  ['prompt', '风格提示词'],
  ['negative', '避免'],
  ['tags', '标签'],
  ['ratio', '默认比例'],
  ['prefer', '偏好模型'],
]
const FIELD_LABEL = Object.fromEntries(DRAFT_FIELDS)

const STUDIO_STARTERS = {
  create: ['东方留白的茶饮海报，克制、安静', '90 年代港风胶片人像，暖色、颗粒重', '扁平几何插画，适合 App 引导页', '高级感的护肤品棚拍，冷调玻璃质感'],
  edit: ['整体更冷一点', '去掉标题的要求，只保留画面质感', '更适合横版封面', '归到「海报版式」分类'],
  extract: ['只保留色彩和光线', '更强调排版和字体气质', '归到「摄影」分类'],
}

function StyleStudio({ api, seed, onBack, onSaved, onTry, onUse, onNotice }) {
  const [thread, setThread] = useState(null)
  const [categories, setCategories] = useState([])
  const [input, setInput] = useState('')
  const [opening, setOpening] = useState(true)
  const [saving, setSaving] = useState(false)
  const [flash, setFlash] = useState([])
  const [editing, setEditing] = useState('')
  const listRef = useRef(null)
  const inputRef = useRef(null)
  const lastAssistant = useRef(0)

  const apply = useCallback(result => {
    if (!result?.thread) return
    setThread(result.thread)
    if (result.categories) setCategories(result.categories)
    const replies = result.thread.messages.filter(item => item.role === 'assistant')
    if (replies.length > lastAssistant.current) {
      const latest = replies[replies.length - 1]
      if (latest?.changed?.length) {
        setFlash(latest.changed)
        setTimeout(() => setFlash([]), 1800)
      }
      lastAssistant.current = replies.length
    }
  }, [])

  useEffect(() => {
    let alive = true
    api.studioOpen({ mode: seed.mode, styleName: seed.styleName || '', assetIds: seed.assetIds || [] })
      .then(result => { if (alive) { lastAssistant.current = 0; apply(result) } })
      .catch(error => { if (alive) { onNotice({ kind: 'error', text: messageFor(error) }); onBack() } })
      .finally(() => { if (alive) setOpening(false) })
    return () => { alive = false }
  }, [])

  // While the model works, poll the thread.
  useEffect(() => {
    if (!thread?.busy) return undefined
    const timer = setInterval(() => {
      api.studioGet(thread.id).then(apply).catch(() => {})
    }, 900)
    return () => clearInterval(timer)
  }, [thread?.id, thread?.busy])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [thread?.messages?.length, thread?.busy])

  async function send(text) {
    const value = String(text ?? input).trim()
    if (!value || !thread || thread.busy) return
    setInput('')
    try {
      apply(await api.studioSay({ threadId: thread.id, message: value }))
    } catch (error) {
      onNotice({ kind: 'error', text: messageFor(error) })
    }
  }

  async function undo() {
    try { apply(await api.studioUndo(thread.id)) } catch (error) { onNotice({ kind: 'error', text: messageFor(error) }) }
  }

  async function patch(fields) {
    try { apply(await api.studioPatch(thread.id, fields)) } catch (error) { onNotice({ kind: 'error', text: messageFor(error) }) }
  }

  async function save() {
    setSaving(true)
    try {
      const result = await api.studioSave({ threadId: thread.id })
      apply(result)
      onSaved(result)
    } catch (error) {
      onNotice({ kind: 'error', text: messageFor(error) })
    } finally {
      setSaving(false)
    }
  }

  if (opening || !thread) {
    return (
      <div className="iw-studio is-loading">
        <span className="iw-spinner" />
        <p>{seed.mode === 'extract' ? '正在读图…' : '正在打开草稿…'}</p>
      </div>
    )
  }

  const draft = thread.draft
  const ready = Boolean(draft.title && draft.prompt)
  const userTurns = thread.messages.filter(item => item.role === 'user').length
  const starters = STUDIO_STARTERS[thread.mode] || STUDIO_STARTERS.create
  const saved = thread.savedAs

  return (
    <div className="iw-studio">
      <section className="iw-studio-chat" aria-label="风格对话">
        {thread.sources?.length ? (
          <div className="iw-studio-sources">
            {thread.sources.map(item => (
              <figure key={item.id}><img src={item.url} alt={`来源 ${item.label}`} loading="lazy" decoding="async" /><figcaption>{item.label}</figcaption></figure>
            ))}
            <span>从这{thread.sources.length > 1 ? `${thread.sources.length} 张` : '张'}成片提炼</span>
          </div>
        ) : null}
        <div className="iw-studio-log" ref={listRef} aria-live="polite">
          {!thread.messages.length ? (
            <div className="iw-studio-intro">
              <span className="iw-eyebrow">{thread.mode === 'edit' ? `基于 ${thread.baseStyle?.title} v${thread.baseStyle?.version}` : '风格设计师'}</span>
              <p>{thread.mode === 'edit'
                ? '说你想怎么改：更冷、更克制、换分类、去掉某个元素。右边的草稿会跟着变，改错了可以撤回。'
                : '描述你想要的感觉、用途和参考，我来写成可复用的风格；右边是实时草稿，随时可以直接改字。'}</p>
            </div>
          ) : null}
          {thread.messages.map((item, index) => (
            <div key={index} className={cx('iw-bubble', `is-${item.role}`, item.error && 'is-error')}>
              {item.role === 'user' && item.images ? <span className="iw-bubble-meta"><IconAttach size={12} />{item.images} 张图</span> : null}
              <p>{item.text}</p>
              {item.changed?.length && item.changed.length < 6 ? (
                <div className="iw-bubble-changes">{item.changed.map(key => <span key={key} className="iw-tag is-accent">{FIELD_LABEL[key] || key}</span>)}</div>
              ) : null}
            </div>
          ))}
          {thread.busy ? (
            <div className="iw-bubble is-assistant is-typing" aria-label="正在思考">
              <span className="iw-dots" aria-hidden="true"><i /><i /><i /></span>
              <p>{thread.mode === 'extract' && userTurns <= 1 ? '正在看图，提炼可复用的特征…' : '正在改草稿…'}</p>
            </div>
          ) : null}
        </div>
        <div className="iw-studio-starters" hidden={thread.busy || userTurns > 2}>
          {starters.map(text => <button key={text} type="button" onClick={() => void send(text)}>{text}</button>)}
        </div>
        <form className="iw-studio-input" onSubmit={event => { event.preventDefault(); void send() }}>
          <textarea
            ref={inputRef}
            value={input}
            rows={1}
            placeholder={thread.mode === 'edit' ? '想怎么改？' : '描述你想要的风格…'}
            onChange={event => setInput(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() }
            }}
            aria-label="对风格设计师说"
            data-autofocus
          />
          <button className={cx('iw-send', input.trim() && !thread.busy && 'is-ready')} type="submit" disabled={!input.trim() || thread.busy} aria-label="发送">
            {thread.busy ? <span className="iw-spinner" /> : <IconArrowUp size={16} />}
          </button>
        </form>
      </section>

      <section className={cx('iw-draft', thread.busy && 'is-busy')} aria-label="风格草稿">
        <div className="iw-draft-head">
          <span className="iw-eyebrow">草稿{thread.revisions ? ` · 第 ${thread.revisions + 1} 版` : ''}</span>
          <button className="iw-btn is-ghost is-xs is-icon" type="button" onClick={() => void undo()} disabled={!thread.revisions || thread.busy} title="撤回上一次修改" aria-label="撤回上一次修改">
            <IconUndo size={14} />
          </button>
        </div>
        <div className="iw-draft-body">
          <DraftField name="title" flash={flash} editing={editing} setEditing={setEditing} value={draft.title} placeholder="还没有名字" display="title" onCommit={value => void patch({ title: value })} />
          <div className="iw-draft-row">
            <span className="iw-draft-label">分类</span>
            <CategoryMenu value={draft.category} categories={categories.filter(item => item.name)} onChange={value => void patch({ category: value })} />
            {flash.includes('category') ? <i className="iw-flash-dot" aria-hidden="true" /> : null}
          </div>
          <DraftField name="summary" flash={flash} editing={editing} setEditing={setEditing} value={draft.summary} label="一句话" placeholder="适合什么、不适合什么" onCommit={value => void patch({ summary: value })} />
          <DraftField name="prompt" flash={flash} editing={editing} setEditing={setEditing} value={draft.prompt} label="风格提示词" placeholder="{subject}，……" multiline display="prompt" onCommit={value => void patch({ prompt: value })} />
          <DraftField name="negative" flash={flash} editing={editing} setEditing={setEditing} value={draft.negative} label="避免" placeholder="霓虹, 渐变, 3D" onCommit={value => void patch({ negative: value })} />
          <div className={cx('iw-draft-row is-chips', flash.includes('tags') && 'is-flash')}>
            <span className="iw-draft-label">标签</span>
            <div className="iw-draft-chips">{draft.tags.length ? draft.tags.map(tag => <span key={tag} className="iw-tag">{tag}</span>) : <span className="iw-dim">—</span>}</div>
          </div>
          <div className={cx('iw-draft-row', (flash.includes('ratio') || flash.includes('prefer')) && 'is-flash')}>
            <span className="iw-draft-label">比例 · 模型</span>
            <span className="iw-num">{draft.ratio || '自动'}</span>
            <span className="iw-dim">·</span>
            <span>{draft.prefer.length ? draft.prefer.map(id => PROVIDER_LABELS[id] || id).join(' › ') : '自动'}</span>
          </div>
        </div>
        <div className="iw-draft-foot">
          {saved ? (
            <span className="iw-draft-saved"><IconCheck size={13} />已保存 v{saved.version}</span>
          ) : (
            <span className="iw-dim">{thread.mode === 'edit' ? `保存后成为 v${(thread.baseStyle?.version || 1) + 1}` : '保存后写入 ~/.agents/skills'}</span>
          )}
          <span className="iw-compose-spacer" />
          <button className="iw-btn is-text" type="button" onClick={onBack}>{saved ? '返回' : '取消'}</button>
          <button className="iw-btn is-outline" type="button" disabled={!ready || thread.busy} onClick={() => onTry({ ...draft })} title="不保存，先用这份草稿出一张看看">试一张</button>
          {saved ? (
            <button className="iw-btn is-primary" type="button" onClick={() => onUse(saved.name)}>用这个风格</button>
          ) : (
            <button className="iw-btn is-primary" type="button" disabled={!ready || thread.busy || saving} onClick={() => void save()}>
              {saving ? <><span className="iw-spinner" />保存中</> : <><IconBookmark size={14} />保存风格</>}
            </button>
          )}
        </div>
      </section>
    </div>
  )
}

function DraftField({ name, label, value, placeholder, multiline = false, display, flash, editing, setEditing, onCommit }) {
  const [local, setLocal] = useState(value)
  const on = editing === name
  useEffect(() => { if (!on) setLocal(value) }, [value, on])
  const commit = () => {
    setEditing('')
    if (local.trim() !== value) onCommit(local.trim())
  }
  return (
    <div className={cx('iw-draft-field', `is-${display || 'plain'}`, flash.includes(name) && 'is-flash', on && 'is-editing')}>
      {label ? <span className="iw-draft-label">{label}</span> : null}
      {on ? (
        multiline ? (
          <textarea value={local} rows={5} autoFocus onChange={event => setLocal(event.target.value)} onBlur={commit}
            onKeyDown={event => { if (event.key === 'Escape') { setLocal(value); setEditing('') } if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) commit() }} />
        ) : (
          <input value={local} autoFocus onChange={event => setLocal(event.target.value)} onBlur={commit}
            onKeyDown={event => { if (event.key === 'Enter') commit(); if (event.key === 'Escape') { setLocal(value); setEditing('') } }} />
        )
      ) : (
        <button type="button" className="iw-draft-value" onClick={() => setEditing(name)} title="点一下直接改">
          {value ? (display === 'prompt' ? <PromptText text={value} /> : value) : <span className="iw-dim">{placeholder}</span>}
        </button>
      )}
    </div>
  )
}

function PromptText({ text }) {
  const parts = String(text).split('{subject}')
  return (
    <>
      {parts.map((part, index) => (
        <React.Fragment key={index}>
          {part}
          {index < parts.length - 1 ? <span className="iw-subject">画面内容</span> : null}
        </React.Fragment>
      ))}
    </>
  )
}
