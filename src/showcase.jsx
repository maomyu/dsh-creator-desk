import React, { useEffect, useRef, useState } from 'react'
import { editVersionToken, kindOf, narrationNote } from './flow.js'
import { fileUrl } from './local-file.js'
import { draftSourceLink, referenceUrl } from './source-link.js'
import { renderArticle } from './publish/article-render.js'
import { partAliases, resultShots, resultVersions } from './result-model.js'
import { ResultTabs, ShellIcon } from './shell/pieces.jsx'
import { ResultPlayer } from './shell/player.jsx'
import { WorkbenchMark } from './shell/header.jsx'

const formatDate = new Intl.DateTimeFormat('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false })
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const changedAt = time => Number.isNaN(Date.parse(time)) ? '—'
  : Date.now() - Date.parse(time) < 60_000 ? '刚刚' : formatDate.format(new Date(time))

export function VersionCards({ versions, selected, onPick }) {
  return <div className="md-result-versions" data-part="versions" role="group" aria-label="稿件版本">
    {versions.map(version => <button className="md-result-version" key={version.key} type="button" aria-pressed={version.key === selected}
      onClick={() => onPick(version.key)}>
      <span>{version.label}</span>
      <small data-tone={version.final || version.filmVersion ? 'ready' : version.plan ? 'waiting' : undefined}>
        {version.status}{version.final ? ' · 已定稿' : ''}
      </small>
    </button>)}
    <span className="md-result-version md-result-add">要加平台版本，在对话里说</span>
  </div>
}

function Words({ value, token, save, label, multiline = false, preview, buffer, id }) {
  const [entry, setEntry] = useState(() => buffer.get(id) || null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const update = text => {
    const next = { text, token: entry?.token ?? token }
    buffer.set(id, next)
    setEntry(next)
  }
  const discard = () => { buffer.delete(id); setEntry(null); setError(''); setEditing(false) }
  const commit = async () => {
    setEditing(false)
    if (lock.current || !entry) return
    const text = entry.text.trim()
    if (text === value.trim()) { discard(); return }
    if (!text) { setError('内容不能为空。'); return }
    lock.current = true
    setBusy(true)
    try { await save(text, entry.token); discard() }
    catch (e) { setError(e.message || '修改未保存，请重试。') }
    finally { lock.current = false; setBusy(false) }
  }
  if (preview && !editing && !entry) return <div className="md-result-preview" tabIndex={0} aria-label={label} onFocus={() => setEditing(true)}>{preview}</div>
  const Input = multiline ? 'textarea' : 'input'
  return <span className="md-result-editor">
    <Input className="md-result-words" {...(multiline ? { rows: 2 } : { type:'text' })}
      aria-label={label} value={entry?.text ?? value} autoFocus={Boolean(preview && editing)}
      aria-invalid={Boolean(error)} readOnly={busy} onChange={event => update(event.target.value)} onBlur={commit}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        if (event.key === 'Escape') { event.preventDefault(); discard() }
        if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) { event.preventDefault(); void commit() }
      }} />
    {error && <span className="md-result-error" role="status">{error}</span>}
  </span>
}

function VideoPlayer({ api, draftId, platform, asset, poster }) {
  const resume = useRef(null)
  const [fallback, setFallback] = useState(false)
  const [converted, setConverted] = useState('')
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (!fallback) return
    let active = true, timer
    const check = async () => {
      try {
        const result = await api({ op:'video-playback', draftId, platform, assetId:asset.id })
        if (!active) return
        if (result.file) setConverted(fileUrl(result.file))
        else if (result.error) setFailure(result.error)
        else timer = setTimeout(check, 700)
      } catch (error) { if (active) setFailure(error.message) }
    }
    void check()
    return () => { active = false; clearTimeout(timer) }
  }, [fallback, api, draftId, platform, asset?.id])
  return <div data-part="player">
    <ResultPlayer src={asset && (converted || fileUrl(asset.path))} tag={asset?.label || '还没有原片'}
      caption={asset?.caption} poster={poster} state={failure}
      onError={event => {
        if (converted) { setFailure('暂时无法播放这段视频。'); return }
        if (!fallback) { resume.current = event.currentTarget.currentTime || 0; setFallback(true) }
      }}
      onLoadedMetadata={video => {
        if (converted && resume.current != null) video.currentTime = Math.min(resume.current, video.duration || 0)
      }} />
  </div>
}

/** 5a 第 4 项：素材里每一行文件在就有 ▶，就地播放；视频行能放进上面的大播放器。 */
export function assetRows(draft, version, stems = []) {
  const audio = draft.remake?.[version.platform]?.audio || {}
  const platform = { douyin:'抖音', xiaohongshu:'小红书' }[version.platform]
  const rows = []
  if (version.ref?.video) rows.push({ id:'reference', name:'原片', kind:'video', file:version.ref.video,
    description:[platform, clock(version.ref.duration || 0), (version.ref.shots?.length || 0)+' 镜', version.ref.narrationStatus === 'ready' && '旁白已识别'].filter(Boolean).join(' · '), by:'自媒体工作台', accent:'desk' })
  if (version.take?.path) rows.push({ id:'take', name:'本人录制', kind:'video', file:version.take.path, description:'自己拍的', by:'自媒体工作台', accent:'desk' })
  const films = (draft.media || []).filter(item => item.platform === version.platform && item.role === 'video' && item.path)
  if (version.film?.path) rows.push({ id:'film', name:'成片 v'+version.filmVersion, kind:'video', file:version.film.path,
    description:[version.film.duration && clock(version.film.duration), version.film.width && version.film.height && version.film.width+'×'+version.film.height,
      draft.remake?.[version.platform]?.production?.stage === 'review' || version.film.review ? '待你看' : ''].filter(Boolean).join(' · ') || '视频工作台做好的', by:'视频工作台', accent:'video' })
  for (const old of films.filter(item => item.path !== version.film?.path).sort((a, b) => (b.at || '').localeCompare(a.at || '')))
    rows.push({ id:'film:'+old.id, name:'以前的成片', kind:'video', file:old.path, description:String(old.at || '').slice(5, 16).replace('T', ' '), by:'视频工作台', accent:'video' })
  if (audio.noBgm) rows.push({ id:'bgm', name:'伴奏', description:'这一版不要伴奏' })
  else if (audio.bgm?.file) rows.push({ id:'bgm', name:'伴奏', kind:'audio', file:audio.bgm.file, description:audio.bgm.label || clock(audio.bgm.seconds || 0), by:audio.bgm.by || '声音工作台', accent:'voice' })
  for (const stem of stems.filter(stem => stem.file !== audio.bgm?.file))
    rows.push({ id:'stem:'+stem.id, name:stem.label, kind:'audio', file:stem.file, description:stem.seconds ? clock(stem.seconds) : '分离出来的', by:'声音工作台', accent:'voice' })
  const narrations = Array.isArray(audio.narrations) && audio.narrations.length ? audio.narrations : audio.narration?.file ? [audio.narration] : []
  if (audio.noNarration) rows.push({ id:'narration', name:'旁白', description:'这一版不要旁白' })
  else narrations.forEach((item, index) => rows.push({ id:'narration:'+index, name:'旁白 v'+(index+1), kind:'audio', file:item.file,
    adopted:item.file === audio.narration?.file, description:narrationNote(item, audio.narration) || clock(item.seconds || 0),
    by:item.by || '声音工作台', accent:'voice' }))
  return rows
}

function AssetRows({ api, draft, version, onShow }) {
  const [stems, setStems] = useState([])
  const [playing, setPlaying] = useState('')
  useEffect(() => {
    let live = true
    Promise.resolve(api?.({ op:'draft-stems', draftId:draft.id, platform:version.platform })).then(r => { if (live) setStems(r?.stems || []) }).catch(() => {})
    return () => { live = false }
  }, [api, draft.id, version.platform, draft.updatedAt])
  const rows = assetRows(draft, version, stems)
  return <section className="md-result-section" data-part="assets">
    <h3>素材</h3><div className="md-result-assets">
      {rows.map(row => <div className="md-result-asset" key={row.id} data-asset={row.id}>
        {row.file ? <button type="button" className="md-result-asset-play" aria-label={(playing === row.id ? '收起' : '播放')+row.name} aria-pressed={playing === row.id}
          onClick={() => setPlaying(current => current === row.id ? '' : row.id)}>{playing === row.id ? '■' : '▶'}</button>
          : <span className="md-result-asset-icon" aria-hidden="true">·</span>}
        <span>{row.name}{row.adopted && <em className="md-result-adopted">采用中</em>}<small>{row.description || '还没有'}</small></span>
        {row.kind === 'video' && onShow && <button type="button" className="md-result-asset-big" aria-label={'放进大播放器：'+row.name} onClick={() => onShow(row)}><ShellIcon name="fullscreen" size={13}/></button>}
        {row.by && row.file ? <span className="md-result-credit"><WorkbenchMark accent={row.accent}/>{row.by}</span> : null}
        {playing === row.id && row.file && (row.kind === 'audio'
          ? <audio className="md-result-asset-media" controls autoPlay src={fileUrl(row.file)} />
          : <video className="md-result-asset-media" controls autoPlay playsInline src={fileUrl(row.file)} />)}
      </div>)}
      {!rows.length && <p className="md-result-muted">还没有素材。</p>}
    </div>
  </section>
}

function VideoResult({ api, draft, version, words, save, suggest }) {
  const { film, ref, take, current } = version
  const sources = [
    film?.path && { id:'film', name:'成片', label:`成片 v${version.filmVersion}`+(film.duration ? ' · '+clock(film.duration) : ''), caption:film.caption || draft.title, path:film.path },
    ref?.video && { id:'reference', name:'原片', label:['原片', {douyin:'抖音',xiaohongshu:'小红书'}[version.platform], ref.duration && clock(ref.duration)].filter(Boolean).join(' · '), caption:ref.title, path:ref.video },
    take?.path && { id:'take', name:'本人录制', label:'本人录制', path:take.path },
  ].filter(Boolean)
  const [pick, setPick] = useState('')
  const [extra, setExtra] = useState(null)
  const asset = (extra && pick === extra.id ? extra : null) || sources.find(item => item.id === pick) || sources[0] || null
  const showBig = row => {
    const known = sources.find(item => item.path === row.file)
    if (known) { setExtra(null); setPick(known.id); return }
    setExtra({ id:row.id, name:row.name, label:row.name, path:row.file }); setPick(row.id)
  }
  const lines = current?.body?.shots || []
  const shots = resultShots(draft, version)
  const gaps = shots.filter(shot => shot.missing)
  const poster = asset?.id === 'reference' ? fileUrl(ref?.shots?.[0]?.path) : undefined
  return <>
    <div className="md-result-video">
      <div className="md-result-player">
        {sources.length > 1 && <div className="md-result-sources" role="group" aria-label="大播放器放哪个">{sources.map(item =>
          <button type="button" key={item.id} aria-pressed={asset?.id === item.id} onClick={() => { setExtra(null); setPick(item.id) }}>{item.name}</button>)}</div>}
        <VideoPlayer key={asset?.path || 'empty'} api={api} draftId={draft.id} platform={version.platform} asset={asset} poster={poster} />
      </div>
      <section className="md-result-section md-result-narration" data-part="copy">
        <h3>旁白 {version.index >= 0 && <small>· 第 {version.index + 1} 版</small>}</h3>
        {draft.remake?.[version.platform]?.audio?.noNarration ? <p className="md-result-muted">这一版不要旁白</p> : lines.length ? <ol className="md-result-lines">{lines.map((shot, index) => <li key={index}>
          <time>{shot.time || (ref?.shots?.[index] ? clock(ref.shots[index].start || 0) : '—')}</time>
          <Words {...words} id={`${version.key}:shot:${index}`} multiline label={`第 ${index + 1} 段旁白`} value={shot.line || ''}
            save={(line, expected) => save({ shots: lines.map((item, i) => i === index ? { ...item, line } : item) }, expected)} />
        </li>)}</ol> : <p className="md-result-muted vw-fold">原片取到后，旁白会先写在这里。</p>}
      </section>
    </div>
    {shots.length > 0 && <section className="md-result-section" data-part="shots">
      <h3>逐镜方案 <small>· {shots.length} 镜{ref?.shots?.length === shots.length && "，和原片一一对应"}{gaps.length > 0 && <span className="md-result-missing"> · 缺 {gaps.length} 镜</span>}</small></h3>
      <div className="md-result-shots">{shots.map(shot => <button className="md-result-shot" key={shot.index} type="button"
        data-missing={shot.missing || undefined} onClick={() => suggest(shot.prompt)} aria-label={shot.prompt} title={shot.detail}>
        <span className="md-result-shot-frame">
          {!shot.missing && shot.path && <img alt="" src={fileUrl(shot.path)} loading="lazy" />}
          <em>{shot.index + 1}</em>
        </span><span>{shot.description}</span><span className="md-result-shot-source">{shot.missing && <ShellIcon name="alert" size={11}/>}
          {shot.missing ? '缺' : ({ 'AI 生图':'AI 图', '本人素材':'我的', '代码字卡':'代码' }[shot.source] || shot.source)}</span>
      </button>)}</div>
      {gaps.length > 0 && <p className="md-result-gap"><ShellIcon name="alert" size={13}/>第 {gaps.map(shot => shot.index + 1).join('、')} 镜还没有素材。在对话里发一段，或者说「AI 生成」。</p>}
    </section>}
    {(ref?.video || take?.path || film?.path || draft.remake?.[version.platform]?.audio) && <AssetRows api={api} draft={draft} version={version} onShow={showBig} />}
  </>
}

function NoteResult({ draft, version, words, save, suggest }) {
  const body = version.current.body
  const media = (draft.media || []).filter(item => item.platform === version.platform)
  return <>
    <div className="md-result-pages" data-part="pages">{body.pages.map((page, index) => {
      const picture = media.find(item => item.role === 'page' && item.slot === index) || (!index && media.find(item => item.role === 'cover'))
      return <button className="md-result-page" key={index} type="button" onClick={() => suggest(`第 ${index + 1} 张：`)}>
        <span className="md-result-page-frame">{picture?.path
          ? <img alt={page.heading || ''} src={fileUrl(picture.path)} loading="lazy" />
          : <b>{page.heading || page.text}</b>}</span>
        <span>第 {index + 1} 张{index === 0 ? ' · 封面' : ''}</span>
      </button>
    })}</div>
    <section className="md-result-section" data-part="copy">
      <h3>正文</h3>
      <Words {...words} id={`${version.key}:body`} label="正文" multiline value={body.body || ''}
        save={(body, expected) => save({ body }, expected)} />
    </section>
  </>
}

function ArticleResult({ version, draft, words, save }) {
  const markdown = version.current.body.markdown || ''
  const media = (draft.media || []).filter(item => item.platform === 'wechat' && item.path)
    .map(item => ({ id:item.id, mimeType:item.mime || '', file:fileUrl(item.path) }))
  let preview
  try { preview = <div dangerouslySetInnerHTML={{ __html:renderArticle(markdown, media, false, draft.wechatTheme) }} /> }
  catch { preview = <p>{markdown}</p> }
  return <section data-part="copy" className="md-result-section">
    <h3>长文预览</h3>
    <Words {...words} id="wechat:markdown" label="长文正文" value={markdown} preview={preview} multiline
      save={(markdown, expected) => save({ markdown }, expected)} />
  </section>
}

export function Showcase({ api, draft, params, load, say, suggest, dock, focusPart }) {
  const root = useRef(null)
  const buffer = useRef(new Map())
  const [selected, select] = useState('')
  const versions = resultVersions(draft)
  const platform = params?.platform || draft.platform
  const preferred = kindOf(draft, platform).key
  const version = versions.find(item => item.key === selected) || versions.find(item => item.key === preferred) || versions[0]
  const key = version?.key
  const saved = version?.current
  const words = { buffer:buffer.current, token:editVersionToken(saved) }
  const source = referenceUrl(draftSourceLink(draft, version?.platform || platform))
  useEffect(() => {
    if (focusPart?.id !== draft.id || !root.current) return
    const part = partAliases[focusPart.part] || focusPart.part
    const match = Array.from(root.current.querySelectorAll('[data-part]')).find(element => element.dataset.part === part)
    if (!match) return
    match.scrollIntoView({ block:'nearest', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    match.dataset.wbHighlight = ''
    const timer = setTimeout(() => { delete match.dataset.wbHighlight }, 1450)
    return () => { clearTimeout(timer); delete match.dataset.wbHighlight }
  }, [draft.id, focusPart, key])

  const save = async (body, expected) => {
    const target = { id:draft.id, platform:version.platform, form:version.form }
    const result = await api({ op:'draft-edit', ...target, body, expected, note:'手动修改' })
    await load()
    const stored = result.versions?.[key]?.[result.current?.[key]]
    if (editVersionToken(stored) === expected) return
    say({ text:'已存为新版本 · 可以撤回', action:{ label:'撤回', run:async () => {
      try { await api({ op:'draft-step', ...target, delta:-1, expected:editVersionToken(stored) }); await load(); say('已撤回') }
      catch (e) { say(e.message) }
    } } })
  }
  const title = async (text, expected) => {
    if (saved) return save({ title:text }, expected)
    await api({ op:'draft-title', id:draft.id, title:text, expected })
    await load()
    say('标题已保存')
  }
  return <><ResultTabs accent="desk" label="成稿" link={source}
    linkLabel={version?.platform === 'xiaohongshu' ? '小红书原帖' : version?.platform === 'wechat' ? '公众号原帖' : '抖音原帖'}
    onLink={url => dock.link(url).catch(error => say(error.message))} />
    <div className="md-tabscroll"><div className="md-result" data-wb-object={draft.id} ref={root}>
    <header className="md-result-heading">
      <div>
        <h2><Words key={key || 'draft'} {...words} id={`${key || 'draft'}:title`} value={draft.title} label="稿件标题" token={saved ? words.token : draft.title} save={title} /></h2>
        <p>一个选题 · {versions.length} 个版本 · 最后改动 {changedAt(draft.updatedAt)}</p>
      </div>
    </header>
    <VersionCards versions={versions} selected={key} onPick={select} />
    {!version ? <p className="md-result-muted">这篇还没有版本。可以在对话里说想做的内容。</p>
      : version.form === 'video' ? <VideoResult key={key} api={api} draft={draft} version={version} words={words} save={save} suggest={suggest} />
        : version.form === 'note' ? <NoteResult key={key} draft={draft} version={version} words={words} save={save} suggest={suggest} />
          : <ArticleResult key={key} draft={draft} version={version} words={words} save={save} />}
  </div></div></>
}
