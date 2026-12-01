/**
 * 视频工作台 · 全部视频列表卡片。
 * 各卡片打开同一条项目对话，状态与管线由宿主提供。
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

const STATUS_CLASS: Record<ShelfPhase, string> = {
  review: 'b-status yellow',
  processing: 'b-status blue',
  adopted: 'b-status lime',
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
        <div className="vw-style-filters" role="group" aria-label="按状态筛选">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`vw-style-filter${filter === f.key ? ' is-on' : ''}`}
              aria-pressed={filter === f.key}
              onClick={() => onFilter(f.key)}
            >
              {f.label}{' '}
              <span className="num">{f.key === 'all' ? videos.length : videos.filter((v) => v.phase === f.key).length}</span>
            </button>
          ))}
        </div>
      </header>

      <div className="vs-grid" style={{ marginTop: 10 }}>
        {!shown.length && <p className="vw-muted">没有符合条件的视频项目。</p>}
        {shown.map((v) => (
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
              {v.status && (
                <span className="vs-row">
                  <span className={v.phase ? STATUS_CLASS[v.phase] : 'b-status neutral'}>
                    {v.status}
                  </span>
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
