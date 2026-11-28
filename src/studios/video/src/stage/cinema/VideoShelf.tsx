/**
 * 视频 · 全部视频。
 *
 * 各卡片打开同一条项目对话，状态由宿主提供。
 */

type ShelfPhase = 'review' | 'processing' | 'adopted'

type VideoCard = {
  id: string
  title: string
  kind: string
  dur: string
  phase?: ShelfPhase
  status: string
  tone: string
}

const STATUS_STYLE: Record<ShelfPhase, { fg: string; bg: string }> = {
  review: { fg: 'var(--stage-warn)', bg: 'var(--stage-warn-soft)' },
  processing: { fg: 'var(--stage-c-accent)', bg: 'var(--stage-c-accent-soft)' },
  adopted: { fg: 'var(--stage-ok)', bg: 'var(--stage-ok-soft)' },
}

const FILTERS: Array<{ key: 'all' | ShelfPhase; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'review', label: '待确认' },
  { key: 'processing', label: '处理中' },
  { key: 'adopted', label: '已采用' },
]

export default function VideoShelf({
  filter,
  onFilter,
  onOpen,
  videos,
}: {
  filter: 'all' | ShelfPhase
  onFilter: (f: 'all' | ShelfPhase) => void
  onOpen: (id: string) => void
  videos: VideoCard[]
}) {
  const shown = filter === 'all' ? videos : videos.filter((v) => v.phase === filter)

  return (
    <div className="video-shelf">
      <header className="vs-head">
        <div className="vs-filters" role="group" aria-label="按状态筛选">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className="vs-chip"
              data-on={filter === f.key ? '1' : '0'}
              aria-pressed={filter === f.key}
              onClick={() => onFilter(f.key)}
            >
              {f.label}
              <b className="num">{f.key === 'all' ? videos.length : videos.filter((v) => v.phase === f.key).length}</b>
            </button>
          ))}
        </div>
      </header>

      <div className="vs-grid">
        {!shown.length && <p className="vw-muted">没有符合条件的项目。</p>}
        {shown.map((v) => {
          const color = v.phase ? STATUS_STYLE[v.phase] : undefined
          return (
            <button
              key={v.id}
              type="button"
              className="vs-card"
              onClick={() => onOpen(v.id)}
              title={`打开《${v.title}》`}
            >
              <span className="vs-thumb" style={{ background: v.tone }}>
                {v.dur && <span className="vs-dur num">{v.dur}</span>}
                <span className="vs-kind">{v.kind}</span>
              </span>
              <span className="vs-meta">
                <b className="vs-title">{v.title}</b>
                {v.status && <span className="vs-row">
                  <span
                    className="vs-status"
                    style={color ? { color: color.fg, background: color.bg } : undefined}
                  >
                    {v.status}
                  </span>
                </span>}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
