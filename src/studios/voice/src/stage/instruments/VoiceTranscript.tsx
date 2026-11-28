import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'
import { Pencil } from 'lucide-react'

/* ══════════════════════════════════════════════════════════════════════
   逐句台词 · VoiceTranscript
   ──────────────────────────────────────────────────────────────────────
   一句一行：编号、正文、时长、行尾引用。
   当前句放大、清楚；其余的轻轻模糊、淡下去。
   点一句 onSelect(index)；双击或点「改字」进编辑，回车或失焦 onEdit(index, text)。
   只做展示 + 回调，不持全局状态。技术叫法只留在组件名和 data-testid 里。
   ══════════════════════════════════════════════════════════════════════ */

export interface VoiceLine {
  id?: string
  text: string
  /** 时长（秒） */
  seconds: number
  /** 行尾引用，如「第 4 镜」「夜航电台」 */
  cite?: string
}

export interface VoiceTranscriptProps {
  lines: VoiceLine[]
  /** 当前这句的下标 */
  current?: number
  /** 正在播放，当前句会亮起小节奏条 */
  playing?: boolean
  accent?: string
  title?: string
  onSelect: (index: number) => void
  onEdit: (index: number, text: string) => void
}

const pad2 = (n: number) => String(n).padStart(2, '0')

const fmt = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const s = Math.round(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const STYLE = `
.vt { display: flex; flex-direction: column; gap: 10px; width: 100%; color: var(--stage-c-ink); }
.vt-head { display: flex; align-items: baseline; gap: 10px; min-height: 20px; }
.vt-title { font-size: 12px; font-weight: 600; letter-spacing: .02em; color: var(--stage-c-ink-2); }
.vt-meta { font-size: 11.5px; color: var(--stage-c-ink-3); font-variant-numeric: tabular-nums; }
.vt-hint { margin-left: auto; font-size: 11px; color: var(--stage-c-ink-3); white-space: nowrap; }
.vt-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.vt-row { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto;
  align-items: start; gap: 8px; padding: 9px 8px 9px 6px; border-radius: 10px;
  border: 1px solid transparent;
  transition: background var(--stage-dur-quick, 140ms), border-color var(--stage-dur-quick, 140ms),
  opacity var(--stage-dur-base, 240ms), filter var(--stage-dur-base, 240ms); }
.vt-row[data-active] { background: var(--stage-c-accent-soft); border-color: var(--stage-c-accent-line); }
.vt-row:not([data-active]) { opacity: .46; filter: blur(.4px); }
.vt-row:not([data-active]):hover { opacity: .9; filter: none; background: var(--stage-c-hover); }
.vt-row[data-editing] { background: var(--stage-c-surface); border-color: var(--stage-c-accent);
  box-shadow: 0 0 0 3px var(--stage-c-accent-soft); opacity: 1; filter: none; }
.vt-select { all: unset; box-sizing: border-box; display: grid;
  grid-template-columns: 30px minmax(0, 1fr); gap: 8px; align-items: start;
  cursor: pointer; border-radius: 6px; }
.vt-select:focus-visible { outline: 2px solid var(--stage-c-accent); outline-offset: 2px; }
.vt-select[data-editing] { cursor: text; }
.vt-num { font-size: 11px; line-height: 1.9; color: var(--stage-c-ink-3);
  font-variant-numeric: tabular-nums; letter-spacing: .04em; padding-top: 1px; }
.vt-row[data-active] .vt-num { color: var(--stage-c-accent); font-weight: 600; }
.vt-body { min-width: 0; }
.vt-text { display: block; font-size: 14.5px; line-height: 1.62; color: var(--stage-c-ink-2);
  transition: font-size var(--stage-dur-base, 240ms), color var(--stage-dur-base, 240ms),
  line-height var(--stage-dur-base, 240ms); }
.vt-row[data-active] .vt-text { font-size: 17px; line-height: 1.55; color: var(--stage-c-ink); font-weight: 500; }
.vt-editarea { display: block; width: 100%; box-sizing: border-box; resize: none; overflow: hidden;
  font: inherit; font-size: 16px; line-height: 1.6; color: var(--stage-c-ink); background: transparent;
  border: 0; outline: none; padding: 0; min-height: 26px; }
.vt-side { display: flex; align-items: center; gap: 6px; padding-top: 2px; }
.vt-bars { display: inline-flex; align-items: center; gap: 1.5px; height: 12px;
  opacity: .5; color: var(--stage-c-ink-3); }
.vt-bars i { display: block; width: 2px; border-radius: 1px; background: currentColor;
  animation: vt-breathe 1.6s ease-in-out infinite; }
.vt-row[data-active] .vt-bars { color: var(--stage-c-accent); opacity: .9; }
.vt-row[data-active][data-playing] .vt-bars i { animation-duration: .9s; }
@keyframes vt-breathe { 0%, 100% { transform: scaleY(.55); } 50% { transform: scaleY(1); } }
.vt-dur { font-size: 11.5px; color: var(--stage-c-ink-3); font-variant-numeric: tabular-nums;
  min-width: 30px; text-align: right; }
.vt-row[data-active] .vt-dur { color: var(--stage-c-ink-2); }
.vt-cite { font-size: 10.5px; line-height: 1; padding: 3px 6px; border-radius: 999px;
  color: var(--stage-c-accent); background: var(--stage-c-accent-soft); border: 1px solid var(--stage-c-accent-line);
  white-space: nowrap; }
.vt-editbtn { all: unset; box-sizing: border-box; display: inline-flex; align-items: center;
  justify-content: center; width: 22px; height: 22px; border-radius: 6px; cursor: pointer;
  color: var(--stage-c-ink-3); opacity: 0;
  transition: opacity var(--stage-dur-quick, 140ms), background var(--stage-dur-quick, 140ms); }
.vt-row:hover .vt-editbtn, .vt-row:focus-within .vt-editbtn,
.vt-row[data-active] .vt-editbtn { opacity: 1; }
.vt-editbtn:hover { background: var(--stage-c-hover); color: var(--stage-c-ink); }
.vt-editbtn:focus-visible { outline: 2px solid var(--stage-c-accent); outline-offset: 1px; opacity: 1; }
.vt-empty { border: 1px dashed var(--stage-c-line-2); border-radius: 12px; padding: 22px 16px;
  text-align: center; color: var(--stage-c-ink-3); font-size: 13px; line-height: 1.7;
  background: var(--stage-c-soft); }
.vt-empty b { display: block; font-size: 14.5px; color: var(--stage-c-ink-2); font-weight: 500;
  margin-bottom: 2px; }
@media (max-width: 420px) {
  .vt-hint { display: none; }
  .vt-bars { display: none; }
}
`

export default function VoiceTranscript({
  lines,
  current = 0,
  playing = false,
  accent,
  title = '旁白',
  onSelect,
  onEdit,
}: VoiceTranscriptProps) {
  const accentCss =
    typeof accent === 'string' && accent.trim() && accent.trim() !== 'var(--stage-c-accent)'
      ? accent.trim()
      : null
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const rowRefs = useRef<Array<HTMLElement | null>>([])
  const total = lines.reduce((sum, l) => sum + (Number.isFinite(l.seconds) ? l.seconds : 0), 0)

  useEffect(() => {
    if (editing === null) return
    const el = areaRef.current
    if (!el) return
    el.focus()
    const len = el.value.length
    el.setSelectionRange(len, len)
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [editing])

  const startEdit = (i: number) => {
    setEditing(i)
    setDraft(lines[i]?.text ?? '')
  }

  const cancelEdit = () => {
    setEditing(null)
    setDraft('')
  }

  const commitEdit = (i: number) => {
    const next = draft.trim()
    if (next && next !== lines[i]?.text) onEdit(i, next)
    setEditing(null)
    setDraft('')
  }

  const focusRow = (i: number) => {
    const el = rowRefs.current[i]
    if (el && typeof el.focus === 'function') el.focus()
  }

  const onRowKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = Math.min(lines.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))
      onSelect(next)
      focusRow(next)
    } else if (e.key === 'F2') {
      e.preventDefault()
      startEdit(i)
    }
  }

  return (
    <div
      className="vt"
      style={accentCss ? ({ ['--stage-c-accent' as string]: accentCss } as CSSProperties) : undefined}
      data-testid="voice-transcript"
    >
      <style>{STYLE}</style>
      <div className="vt-head">
        <span className="vt-title">{title}</span>
        <span className="vt-meta">
          {lines.length} 句 · 共 {fmt(total)}
        </span>
        <span className="vt-hint">点一句从那里听，双击改字</span>
      </div>

      {lines.length === 0 ? (
        <div className="vt-empty">
          <b>还没有台词</b>
          说一句你想听到的，我写下来，再配声音。
        </div>
      ) : (
        <ol className="vt-list">
          {lines.map((line, i) => {
            const active = i === current
            const isEditing = editing === i
            const bars = [0.5, 0.9, 0.62, 1, 0.44].map((k, j) => {
              const seed = ((i + 1) * 37 + j * 19) % 11
              return Math.max(0.3, Math.min(1, k * (0.55 + seed / 12)))
            })
            return (
              <li
                key={line.id ?? i}
                className="vt-row"
                data-active={active || undefined}
                data-playing={(active && playing) || undefined}
                data-editing={isEditing || undefined}
                aria-current={active ? 'true' : undefined}
              >
                {isEditing ? (
                  <div className="vt-select" data-editing>
                    <span className="vt-num num">{pad2(i + 1)}</span>
                    <span className="vt-body">
                      <textarea
                        ref={areaRef}
                        className="vt-editarea"
                        rows={1}
                        name={`line-${i + 1}`}
                        value={draft}
                        aria-label={`改第 ${i + 1} 句`}
                        onChange={(e) => {
                          setDraft(e.target.value)
                          e.currentTarget.style.height = 'auto'
                          e.currentTarget.style.height = `${e.currentTarget.scrollHeight}px`
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            cancelEdit()
                            window.setTimeout(() => focusRow(i), 0)
                          } else if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            commitEdit(i)
                            window.setTimeout(() => focusRow(i), 0)
                          }
                        }}
                        onBlur={() => {
                          if (editing === i) commitEdit(i)
                        }}
                      />
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    ref={(el) => {
                      rowRefs.current[i] = el
                    }}
                    className="vt-select"
                    aria-label={`第 ${i + 1} 句，${fmt(line.seconds)}，从这里开始听`}
                    onClick={() => onSelect(i)}
                    onDoubleClick={() => startEdit(i)}
                    onKeyDown={(e) => onRowKey(e, i)}
                  >
                    <span className="vt-num num">{pad2(i + 1)}</span>
                    <span className="vt-body">
                      <span className="vt-text">{line.text}</span>
                    </span>
                  </button>
                )}

                <span className="vt-side">
                  <span className="vt-bars" aria-hidden="true">
                    {bars.map((k, j) => (
                      <i
                        key={j}
                        style={{
                          height: `${Math.round(k * 12)}px`,
                          animationDelay: `${j * 110}ms`,
                        }}
                      />
                    ))}
                  </span>
                  <span className="vt-dur num">{fmt(line.seconds)}</span>
                  {line.cite && (
                    <span className="vt-cite">
                      {line.cite.startsWith('@') ? line.cite : `@${line.cite}`}
                    </span>
                  )}
                  <button
                    type="button"
                    className="vt-editbtn"
                    aria-label={`改第 ${i + 1} 句`}
                    title="改这一句"
                    onClick={() => startEdit(i)}
                  >
                    <Pencil size={12.5} strokeWidth={1.8} />
                  </button>
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
