import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Doc from './magazine/Doc'
import Topics from './magazine/Topics'
import IslandInbox, { hasInboxIsland } from './IslandInbox'
import { watchVisible } from './visible-refresh.js'
import Schedule from './magazine/Schedule'
import WeekCanvas from './WeekCanvas'
import { SAY, stageSchedule, stageTopics } from './desk-model.js'
import { finalPreview } from './final-preview.js'
import { filmOf, polledFilmJob } from '../flow.js'
import { ScheduleButton } from '../forms.jsx'

const PAGE_TAB = { home: 'week', write: 'doc', cal: 'schedule', review: 'review', study: 'topics', inbox: 'topics' }
const DAY = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

const pad = (n) => String(n).padStart(2, '0')
const isoAt = (weekStart, day, time) => {
  const base = new Date(`${weekStart}T00:00:00`)
  base.setDate(base.getDate() + Number(day || 0))
  const [h, m] = String(time || '20:00').split(':').map(Number)
  base.setHours(Number.isFinite(h) ? h : 20, Number.isFinite(m) ? m : 0, 0, 0)
  return base.toISOString()
}

export function DeskStage({ api, owner, page, open, suggest, dock, onDoc, review, sessionId, onRebind, previewPlatform }) {
  const tab = PAGE_TAB[page] || 'doc'
  const [weekOffset, setWeekOffset] = useState(0)
  const [data, setData] = useState(null)
  const [draft, setDraft] = useState(null)
  const [toast, setToast] = useState('')
  const [readError, setReadError] = useState('')
  const toastTimer = useRef(0)
  const readRevision = useRef(0)
  const draftSnapshot = useRef('')
  const overviewSnapshot = useRef('')
  const island = tab === 'topics' && hasInboxIsland()
  const needsOverview = tab === 'week' || tab === 'schedule' || (tab === 'topics' && !island) || Boolean(sessionId && owner?.kind !== 'draft' && onRebind)
  const seenFilms = useRef(new Set())

  const say = useCallback((text) => {
    setToast(text)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 3200)
  }, [])

  /* ── 读：总览 + 这一篇稿子 ─────────────────────────────────────── */
  const read = useCallback(async () => {
    const revision = ++readRevision.current
    try {
      const [overview, doc] = await Promise.all([
        needsOverview ? api({ op: 'overview', surface: 'stage' }) : null,
        owner?.kind === 'draft' ? api({ op: 'draft', id: owner.id,
          ...(tab === 'doc' ? (onDoc ? { previewAudio: true } : { previewOnly: true, previewAudio: true }) : !onDoc && { monitorOnly: true }),
          ...(previewPlatform && { platform: previewPlatform }),
        }) : Promise.resolve(null),
      ])
      if (revision !== readRevision.current) return
      if (overview) {
        const key = new Date().toDateString() + JSON.stringify(overview)
        if (key !== overviewSnapshot.current) { overviewSnapshot.current = key; setData(overview) }
      }
      setReadError('')
      const snapshot = doc ? JSON.stringify(doc) : ''
      if (snapshot !== draftSnapshot.current) {
        draftSnapshot.current = snapshot
        setDraft(doc)
        if (doc) onDoc?.(doc)
      }
      // 对话中开稿后，接着读取这段会话绑定的作品。
      const mine = sessionId ? overview?.sessions?.[sessionId] : null
      if (mine && mine.kind === 'draft' && owner?.kind !== 'draft' && mine.id !== owner?.id) onRebind?.(mine)
    } catch (e) {
      if (revision === readRevision.current) setReadError(e?.message || '读不到工作台的数据。')
    }
  }, [api, owner?.kind, owner?.id, onDoc, sessionId, onRebind, tab, previewPlatform, needsOverview])

  useEffect(() => {
    if (!needsOverview && owner?.kind !== 'draft') return
    const stop = watchVisible(read)
    return () => { readRevision.current++; stop(); window.clearTimeout(toastTimer.current) }
  }, [read, needsOverview, owner?.kind])

  const shown = owner?.kind === 'draft' && draft?.id === owner.id &&
    (!draft.previewPlatform || draft.previewPlatform === (previewPlatform || draft.platform)) ? draft : null

  const platform = previewPlatform || shown?.platform
  const project = shown?.monitor?.project || (shown && polledFilmJob(shown, platform))?.project
  const draftId = shown?.id
  const mediaId = shown?.reviewMediaId || (shown?.remake?.[platform]?.production?.stage === 'review' ? filmOf(shown, platform)?.mediaId : undefined)
  const markFilmSeen = useCallback(async () => {
    if (!draftId || !sessionId || !mediaId) return
    const key = JSON.stringify([draftId, platform, sessionId, mediaId])
    if (seenFilms.current.has(key)) return
    seenFilms.current.add(key)
    let seen
    try { ({ seen } = await api({ op: 'film-seen', id: draftId, platform, sessionId, mediaId })) }
    catch { /* A later playback can retry a failed report. */ }
    if (!seen) seenFilms.current.delete(key)
  }, [api, draftId, platform, sessionId, mediaId])
  useEffect(() => {
    if (!draftId || !project) return undefined
    let live = true
    let pending = false
    const check = async () => {
      if (pending || document.visibilityState !== 'visible') return
      pending = true
      try {
        const result = await api({ op: 'job-state', draftId, platform })
        if (live && result?.arrived) await read()
      } catch {
        // The next poll can recover an unavailable producer.
      } finally { pending = false }
    }
    void check()
    const timer = window.setInterval(check, 3000)
    return () => { live = false; window.clearInterval(timer) }
  }, [api, draftId, platform, project, read])

  // 排期只算当前停着的那一周；翻周、落位都以这份 weekStart 为准。
  const schedule = useMemo(() => tab === 'schedule' || tab === 'week' ? stageSchedule(data, new Date(), { weekOffset: tab === 'schedule' ? weekOffset : 0 }) : null, [data, weekOffset, tab])

  const ask = useCallback((text) => {
    Promise.resolve(suggest?.(text)).catch(() => {})
  }, [suggest])

  const openLink = useCallback((url) => {
    if (!/^https?:\/\//i.test(String(url || ''))) return
    if (dock?.link) dock.link(url).catch(() => {})
    else window.open(url, '_blank', 'noopener,noreferrer')
  }, [dock])

  const captureTopic = useCallback(async (text) => {
    const title = text.trim()
    if (!title) return false
    const link = (title.match(/https?:\/\/[^\s，。！？、；「」（）]+/) || [])[0]
    // 存成了才回 true；失败把原因抛回去，输入框里的原话不动。
    await api({ op: 'idea-add', text: title, link })
    await read()
    say('记进选题箱了')
    return true
  }, [api, read, say])

  const writeTopic = useCallback(async (topic) => {
    try {
      // 拆解记录本身是一场对话：打开它，接着拆、接着定选题。
      if (topic.study) { await open?.(topic.id); return }
      // 动过笔的卡也先按选题找到稿子：选题 id 和稿子 id 不是一回事，直接 open 会找不到稿子。
      const idea = await api({ op: 'draft-open', ideaId: topic.id, sessionId })
      if (idea?.id) {
        // 在项目对话里点：这段对话已经交给新稿了，打开它只是把画布换到这篇。
        await open?.(idea.id)
        say(idea.claimed ? '稿子开好了，接着在这段对话里写' : '稿子开好了')
      }
    } catch (e) { say(e.message) }
  }, [api, open, say, sessionId])

  const findSlot = useCallback((id) => {
    const slots = data?.schedule || []
    const direct = slots.find((slot) => slot.id === id)
    if (direct) return { draftId: direct.draftId, platform: direct.platform }
    const [draftId, slotPlatform] = String(id).split(':')
    return { draftId, platform: slotPlatform }
  }, [data])

  const moveSlot = useCallback(async (id, day, time, placed) => {
    const target = findSlot(id)
    if (!target?.draftId) { say('这一条还没落到稿子上，先开稿子再排时间。'); return false }
    // 落位按画布正在显示的那一周算：翻到下周拖进去，存的就是下周的日期。
    const at = isoAt(schedule.weekStart, day, time)
    try {
      await api({ op: 'schedule', draftId: target.draftId, platform: target.platform, at })
      await read()
      say(placed ? SAY.placed(DAY[day], time) : SAY.rescheduled(DAY[day], time))
      return true
    } catch (e) { say(e.message); return false }
  }, [api, findSlot, read, say, schedule?.weekStart])

  const unscheduleSlot = useCallback(async (id) => {
    try {
      await api({ op: 'unschedule', id })
      await read()
      return true
    } catch (e) { say(e.message); return false }
  }, [api, read, say])

  /** 到点的排期标成已发布：宿主只记账，不代发；三天后本周页会提醒贴数据。 */
  const markPublished = useCallback(async (id) => {
    try {
      await api({ op: 'published', id })
      await read()
      say('记下了：这条已经发了。三天后我提醒你贴数据。')
    } catch (e) { say(e.message) }
  }, [api, read, say])

  const topics = useMemo(() => tab === 'topics' && !island ? stageTopics(data) : [], [data, tab, island])
  // 选题箱（并进爆款雷达）：数据从宿主读，画在 HeroUI 隔离岛里。
  const [inbox, setInbox] = useState(null)
  const [inboxStudy, setInboxStudy] = useState('')
  const [inboxError, setInboxError] = useState('')
  const inboxRequest = useRef(0), inboxSnapshot = useRef('')
  const loadInbox = useCallback(async (studyId = '') => {
    const request = ++inboxRequest.current
    try {
      const r = await api({ op: 'inbox', studyId })
      if (request !== inboxRequest.current) return
      const next = r.state || r
      const snapshot = JSON.stringify(next)
      if (snapshot !== inboxSnapshot.current) { inboxSnapshot.current = snapshot; setInbox(next) }
      setInboxError('')
    } catch (e) { if (request === inboxRequest.current) setInboxError(e?.message || '选题箱没读出来。') }
  }, [api])
  useEffect(() => {
    if (!island) return
    const stop = watchVisible(() => loadInbox(inboxStudy))
    return () => { inboxRequest.current++; stop() }
  }, [island, owner?.kind, inboxStudy, loadInbox])
  const preview = useMemo(() => tab === 'doc' ? (shown && Object.hasOwn(shown, 'preview') ? shown.preview : finalPreview(shown, platform)) : null, [shown, platform, tab])
  let pane
  if (tab === 'doc') pane = readError && !preview
    ? <p className="stage-empty" role="status">{readError}</p>
    : <Doc key={`${shown?.id || sessionId}:${platform || ''}`} state={preview}
      analysis={platform === shown?.platform ? shown?.referenceAnalysis : undefined}
      onFilmPlaying={mediaId ? markFilmSeen : undefined}
      onPickWay={suggest ? (text) => ask(text) : undefined} />
  if (tab === 'week') pane = <WeekCanvas api={api} suggest={suggest} openDraft={open}
    calendar={<Schedule compact state={schedule} actions={{
      reschedule: (id, day, time) => moveSlot(id, day, time, false), markPublished,
    }} />} />
  // 选题箱：顶栏单独的一页，任何对话里都能随时选题；有岛就用岛，没打包岛时用旧页面。
  if (island) {
    pane = (
      <IslandInbox
        bare
        state={inbox ? { ...inbox, error: inboxError || inbox.error } : { topics, studies: [], samples: [], accounts: [], keywords: [], collect: null, error: inboxError }}
        actions={{
          say: (text) => ask(text),
          capture: async (text) => { const ok = await captureTopic(text); await loadInbox(inboxStudy); return ok !== false },
          write: (topic) => writeTopic(topic),
          study: setInboxStudy,
          open: (url) => openLink(url),
        }}
      />
    )
  } else if (tab === 'topics') {
    pane = (
      <Topics
        state={{ topics, error: readError }}
        actions={{
          onCapture: captureTopic,
          onAsk: (topic) => ask(`「${topic.title}」——这一篇我想先从哪儿说起？`),
          onWrite: writeTopic,
          onRadar: () => ask('帮我找一批选题样本，先和我确认关键词和平台。'),
          onRetry: () => { read().catch(() => {}) },
          onBreakdown: (topic) => ask(topic._link
            ? `先拆解这条：${topic.title}\n${topic._link}`
            : `把「${topic.title}」拆开：钩子、节奏、证明、结尾。`),
        }}
      />
    )
  }

  if (tab === 'schedule') {
    pane = (
      <Schedule
        state={{ ...schedule, weekOffset, traffic: [], peaks: [] }}
        actions={{
          reschedule: (id, day, time) => moveSlot(id, day, time, false),
          place: (id, day, time) => moveSlot(id, day, time, true),
          unschedule: unscheduleSlot,
          markPublished,
          shiftWeek: (delta) => setWeekOffset((v) => v + delta),
          thisWeek: () => setWeekOffset(0),
          addToCalendar: () => { ask('把这一周的排期写进日历。') },
          // 待排的稿子：挑个日期和时间，直接排进去；不再只靠拖。
          arrange: (slot) => {
            const target = findSlot(slot.id)
            if (!target?.draftId || !target.platform) return null
            return (
              <ScheduleButton
                api={api}
                draftId={target.draftId}
                title={slot.title}
                platforms={[target.platform]}
                reload={() => read()}
                say={say}
                label="定个时间"
                className="rounded-[7px] border border-line px-2 py-[3px] text-[10.5px] text-ink-2 transition-colors hover:border-[var(--stage-c-line-2)] hover:text-ink"
              />
            )
          },
        }}
      />
    )
  }

  if (tab === 'review') pane = review

  return (
    <div className="stage-scope studio-stage-bg" data-wb="desk" data-stage="" data-stage-tab={tab} data-wb-object={shown?.id}>
      <div className="stage-bench">
        <div className="stage-pane">
          <div key={tab} className="stage-page" data-part={tab === 'doc' ? 'body' : undefined} data-final-preview={tab === 'doc' && preview ? '' : undefined}>
            {pane}
          </div>
        </div>
      </div>
      <div className="stage-toast" role="status">{toast}</div>
    </div>
  )
}
