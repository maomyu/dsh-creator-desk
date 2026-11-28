import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { renderArticle } from '../../publish/article-render.js'

type PreviewImage = { src: string, label: string }
type PreviewAudio = { src: string, label: string }

type DeliveredFile = { src: string, name: string, kind: 'audio' | 'video' | 'image' }
type Assignment = { key: string, label: string, agent: string, production?: string, current?: DeliveredFile, currentName?: string,
  tasks: { id: string, name: string, state: string, error?: string }[], history?: DeliveredFile[] }

function FilePreview({ file }: { file: DeliveredFile }) {
  if (file.kind === 'audio') return <audio controls preload="none" src={file.src} aria-label={file.name} />
  if (file.kind === 'video') return <video controls preload="none" className="max-w-full" src={file.src} aria-label={file.name} />
  return <img className="max-w-full max-h-56 object-contain" src={file.src} loading="lazy" alt={file.name} />
}

function AssignmentRow({ row }: { row: Assignment }) {
  const [history, setHistory] = useState(false)
  const latest = row.tasks.at(-1)
  return <section className="mb-3 rounded-xl border border-line bg-surface p-3" aria-label={row.agent + ' · ' + row.label}>
    <h4 className="m-0 text-sm font-medium">{row.label} · {row.agent}</h4>
    <p className="my-1 text-sm" role="status">{row.production || (latest && [latest.state, latest.name, latest.error].filter(Boolean).join(' · '))}</p>
    {row.currentName && <p className="text-sm">当前旁白 · {row.currentName}</p>}
    {row.current && <figure className="m-0"><figcaption className="mb-1 text-sm">当前{row.label} · {row.current.name}</figcaption><FilePreview file={row.current} /></figure>}
    {row.tasks.length > 1 && <details><summary>派单记录（{row.tasks.length}）</summary><ul>{row.tasks.map(task =>
      <li key={task.id}>{task.name} · {task.state}{task.error && ' · ' + task.error}</li>)}</ul></details>}
    {Boolean(row.history?.length) && <details onToggle={event => setHistory(event.currentTarget.open)}>
      <summary>历史版本（{row.history!.length}）</summary>
      {history && row.history!.map(file => <figure key={file.src} className="mt-2"><figcaption>{file.name}</figcaption><FilePreview file={file} /></figure>)}
    </details>}
  </section>
}

type FinalDoc = {
  collaboration?: Assignment[]
  form: 'video' | 'note' | 'article'
  media?: { final?: string }
  narration?: { src: string, stale?: boolean } | null
  tracks?: PreviewAudio[]
  slides?: PreviewImage[]
  copy?: string
  markdown?: string
  articleMedia?: { id: string, mimeType: string, file: string }[]
  articleCover?: string
  articleTheme?: string
}

function ImagePreview({ slides, forVideo }: { slides: PreviewImage[], forVideo: boolean }) {
  const [selected, setSelected] = useState('')
  const page = Math.max(0, slides.findIndex(slide => slide.label === selected))
  const { src, label } = slides[page]
  return (
    <><figure className="stage-preview-gallery" tabIndex={slides.length > 1 ? 0 : undefined}
      onKeyDown={event => {
        const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        if (!step || !slides[page + step]) return
        event.preventDefault()
        setSelected(slides[page + step].label)
      }} aria-label={forVideo ? '已回填画面' : '成稿配图'}>
      {(forVideo || slides.length > 1) && (
        <figcaption className="stage-preview-gallery-head">
          {forVideo && <span>{label}</span>}
          {slides.length > 1 && (
            <div className="stage-preview-gallery-nav" role="group" aria-label="配图翻页">
              <button type="button" aria-label="上一张" disabled={page === 0} onClick={() => setSelected(slides[page - 1].label)}>
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <span aria-live="polite">{page + 1} / {slides.length}</span>
              <button type="button" aria-label="下一张" disabled={page === slides.length - 1} onClick={() => setSelected(slides[page + 1].label)}>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}
        </figcaption>
      )}
      <img className="stage-preview-media" src={src} alt={label} decoding="async" data-testid="preview-final-image" />
    </figure>
    {slides.length > 1 && <nav className="folio-prints" aria-label="成稿画面">
      {slides.map((slide,i) => <button type="button" key={slide.label} aria-current={i === page || undefined}
        onClick={() => setSelected(slide.label)}><img src={slide.src} alt="" loading="lazy" decoding="async"/><span>{slide.label}</span></button>)}
    </nav>}</>
  )
}

function ArticlePreview({ markdown, articleMedia, articleCover, articleTheme }: FinalDoc & { markdown: string }) {
  const paper = useRef<HTMLElement>(null)
  const [outline, setOutline] = useState<HTMLElement[]>([])
  useEffect(() => {
    setOutline(Array.from(paper.current?.querySelectorAll<HTMLElement>('h1,h2,h3') || []))
  }, [markdown, articleMedia, articleTheme])
  const body = useMemo(() => {
    try { return <div dangerouslySetInnerHTML={{ __html: renderArticle(markdown, articleMedia, false, articleTheme) }} /> }
    catch { return <p className="whitespace-pre-wrap p-3">{markdown}</p> }
  }, [markdown, articleMedia, articleTheme])
  return (
    <div className="folio-reading"><article ref={paper} className="stage-preview-article mx-auto max-w-[677px] overflow-hidden break-words rounded-xl bg-surface text-ink" data-testid="preview-article">
      {articleCover && <img className="stage-preview-media" src={articleCover} alt="成稿封面" />}
      {body}
    </article>
    {outline.length > 1 && <nav aria-label="文章目录" className="folio-outline"><h3>目录</h3>
      {outline.map((heading,i) => <button type="button" key={i} onClick={() => {
        const pane = paper.current?.closest('.stage-preview-doc')
        if (pane) pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12
        heading.setAttribute('tabindex','-1')
        heading.focus({preventScroll:true})
      }}>{heading.textContent}</button>)}
    </nav>}</div>
  )
}

function AudioPreview({ src, label, title = label, testId }: PreviewAudio & { title?: string, testId?: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <section className="stage-preview-audio mb-4 rounded-xl border border-line bg-surface p-3" aria-label={label}>
      <h3 className="m-0 text-sm font-medium text-ink">{title}</h3>
      {failed ? <p className="mt-2 text-sm text-ink-2" role="status">{`${label}文件暂时无法播放。`}</p> : (
        <audio className="mt-2 block w-full" src={src} controls preload="metadata"
          aria-label={`${label}试听`} data-testid={testId} onError={() => setFailed(true)} />
      )}
    </section>
  )
}

export default function Doc({ state, analysis, onFilmPlaying }: { state?: FinalDoc | null, analysis?: { stage: string, percent?: number }, onFilmPlaying?: () => void }) {
  const copy = state?.copy?.trim()
  const narration = state?.form === 'video' ? state.narration : null
  const tracks = state?.form === 'video' ? state.tracks || [] : []
  let preview
  if (state?.form === 'video' && state.media?.final) {
    preview = <video className="stage-preview-media stage-preview-film" src={state.media.final} controls playsInline preload="metadata" aria-label="成片" data-testid="preview-video" onPlaying={onFilmPlaying} />
  } else if ((state?.form === 'note' || state?.form === 'video') && state.slides?.length) {
    preview = <ImagePreview slides={state.slides} forVideo={state.form === 'video'} />
  } else if (state?.form === 'article' && state.markdown?.trim()) {
    preview = <ArticlePreview {...state} markdown={state.markdown} />
  }

  return (
    <section className="stage-preview-doc mx-auto w-full max-w-[46rem] overflow-y-auto overscroll-contain px-2 py-4 scroll-thin" data-folio-form={state?.form} aria-label="成稿预览" data-testid="bench-magazine-doc">
      {analysis && <p className="mb-3 text-sm text-ink-2" role="status">正在处理原素材 · {analysis.stage}{Number.isFinite(analysis.percent) ? ` · ${analysis.percent}%` : ''}</p>}
      {Boolean(state?.collaboration?.length) && <section className="folio-collaboration" aria-label="本稿协作"><h3 className="mb-2 text-sm font-medium">本稿协作</h3>
        {state!.collaboration!.map(row => <AssignmentRow key={row.key} row={row} />)}</section>}
      {preview && <div className="folio-output">{preview}</div>}
      {(copy || narration?.src || tracks.length > 0) && <div className="folio-copy-and-sound">
      {copy && <div className="stage-preview-copy" data-testid="preview-copy">{copy}</div>}
      {narration?.src && <AudioPreview key={narration.src} src={narration.src} label="配音"
        title={narration.stale ? '上一版配音' : '配音'} testId="preview-narration" />}
      {tracks.map(track => <AudioPreview key={track.src} {...track} />)}
      </div>}
      {!preview && !narration?.src && !tracks.length && !copy && !analysis && !state?.collaboration?.length && <p className="py-12 text-center text-sm text-ink-2" data-testid="doc-empty">保存文案或生成成品后会显示在这里。</p>}
    </section>
  )
}
