// 多个插件共享，原样复制。
import React, { useEffect, useId, useState } from 'react'
import {useSyncExternalStore} from 'react'
import {jobOutcome,subscribeOutcomes,watchJournalChanges} from './notifications.js'
import { callArgs, cardText, isRead } from './card-policy.js'
import { pairAskAnswers } from './ask-answers.js'
import { mediaUrl } from './pick-media.js'
import { changesNodes, watchCanvasTargets, watchPresence, watchSections } from './dom-changes.js'
import { bgDoneLabel, doneRow } from './done-labels.js'
import { WorkbenchMark, marks } from './header.jsx'
import { ShellIcon } from './pieces.jsx'
import { savedCopySummary } from '../response-card.js'
import { fileUrl, ORIGINAL_MEDIA_PATH } from '../local-file.js'
import { activityText, collaboration } from '../workbench-activity.js'

const SLOT = 'tool.call.toolview'
export const SHOW_RECEIPT = 'dsh:workbench:receipt-show'

function json(content) {
  const text = content?.filter(part => part.type === 'text').map(part => part.text).join('')
  try { return JSON.parse(text) } catch { return null }
}

export function safeText(value, registered) {
  if (typeof value !== 'string') return ''
  return value.replace(/https?:\/\/[^\s<>"]+|[a-z\d_][\w-]*/giu, token => {
    if (/^https?:\/\//i.test(token)) return token
    return token.startsWith('dshdesk-') || registered?.has(token) ? '' : token
  })
}

/** Answered question card. The host unmounts its panel after submit, so the workbench draws the answer from the tool result. */
export function WorkbenchAsked({ props }) {
  const { block, phase } = props
  if (phase !== 'result' || !block || block.isError) return null
  const args = callArgs(block)
  const questions = Array.isArray(args.questions) ? args.questions : []
  const question = questions[0]
  if (!question || !question.question) return null
  const result = json(block.content)
  const answers = Array.isArray(result?.answers) ? result.answers : []
  const picked = answers.find(item => item && (item.id === question.id || (item.id == null && item.selected))) || answers[0]
  const selected = Array.isArray(picked?.selected) ? picked.selected[0] : picked?.selected ?? picked?.answer
  if (!selected) return null
  const badges = String(question.header || '').match(/^价格[：:]\s*([^｜]+?)(?:\s*｜\s*用时[：:]\s*(.+))?$/u)
  const price = badges ? [badges[1], badges[2]].filter(Boolean).map(part => part.trim()) : []
  return (
    <div className="wb-ask-answered">
      {price.length > 0 && <div className="wb-ask-price">{price.map((part, i) => <span key={i}>{part}</span>)}</div>}
      <div className="wb-ask-q">{safeText(question.question, new Set())}</div>
      <div className="wb-ask-chose">你选了：{safeText(String(selected), new Set())}</div>
    </div>
  )
}

function Thumb({ value }) {
  if (typeof value !== 'string') return null
  const local = value.startsWith('/') && !value.startsWith('//')
  if (!local && !/^data:image\/(?:jpeg|png|webp);base64,/i.test(value)) return null
  const src = local ? new URL('api/file?path=' + encodeURIComponent(value), document.baseURI).href : value
  return <img src={src} alt="" loading="lazy" />
}

const REMAKE_LABELS = {
  submitted: '复刻请求已提交', analysing: '正在分析原片和编排分镜',
  'preparing-original': '正在预处理原片',
  'waiting-result': '等待逐镜方案写回', 'waiting-answer': '视频工作台有待回答的问题',
  'analysis-ready': '逐镜方案已写好', 'status-unavailable': '暂时无法读取视频工作台进度', stopped: '原片分析已停止',
  building: '正在制作视频', review: '成片待查看', accepted: '已采用成片',
  preparing: '正在准备视频制作', prepared: '制作文件已准备', checked: '执行清单已检查', quoted: '已获取制作报价',
  previous: '历史任务',
}

function Handoff({ message }) {
  if (!message) return null
  const data = typeof message === 'string' ? { text: message, from: '自媒体工作台', to: '视频工作台' } : message
  const clean = collaboration(data)
  if (!clean) return null
  return <div className="md-activity-handoff">
    <b>{clean.from} → {clean.to}</b>
    {clean.text && <pre tabIndex={0} aria-label="发送正文">{clean.text}</pre>}
    {clean.attachmentCount > 0 && <small>{clean.attachments.length ? clean.attachments.join('、') : `附 ${clean.attachmentCount} 项素材`}</small>}
  </div>
}

function ActivitySteps({ steps }) {
  const visible = Array.isArray(steps) ? steps.filter(step => step?.text) : []
  if (!visible.length) return null
  return <ol className="md-activity-steps" aria-label="运行过程">
    {visible.map((step, index) => <li key={index}>{activityText(step.text)}</li>)}
  </ol>
}

function ShotReview({ review }) {
  if (!review?.shots?.length) return <p role="status">{review === undefined ? '正在读取逐镜方案…' : '这次任务的逐镜方案暂时无法查看。'}</p>
  return <>
    {review.plannedDuration && <div className="md-shot-lengths"><span>原片 {review.originalDuration}</span><span>新片 {review.plannedDuration}</span></div>}
    <ol className="md-shot-review" aria-label="逐镜方案">
    {review.shots.map(shot => {
      const frame = fileUrl(shot.frame, ORIGINAL_MEDIA_PATH)
      return <li key={shot.number}>
        <header><b>第 {shot.number} 镜</b></header>
        <div className="md-shot-compare">
          <section aria-label="原片" className="md-shot-original">
            {frame && <img src={frame} alt={`原片第 ${shot.number} 镜`} loading="lazy" decoding="async" />}
            <div><strong>原片</strong> <span className="md-shot-time">{shot.time}</span>
              {shot.original && <p>{shot.original}</p>}
              {shot.purpose && <p><span>作用</span> {shot.purpose}</p>}
            </div>
          </section>
          <section aria-label="复刻画面">
            <strong>新片</strong> {shot.plannedTime && <span className="md-shot-time">{shot.plannedTime}</span>}
            {shot.picture && <p>{shot.picture}</p>}
            {shot.line && <p><span>口播</span> {shot.line}</p>}
            <small>{[shot.source, shot.material, shot.status].filter(Boolean).join(' · ')}</small>
          </section>
        </div>
      </li>
    })}
    </ol>
  </>
}

function RemakeReceipt({ config, sessionId, result, build, finalCard, preparationId }) {
  const [review, setReview] = useState(false)
  const [state, setState] = useState(null)
  const regionId = useId()
  const { draftId, platform, jobId } = result
  useEffect(() => {
    let active = true, timer, misses = 0, version = 0
    async function read() {
      if (!review && globalThis.document?.visibilityState === 'hidden') {
        timer = setTimeout(read, 3000)
        return
      }
      const request = ++version
      let next
      try {
        next = await config.remakeProgress({ draftId, platform, sessionId, jobId, build, ...(preparationId && { preparationId }), review })
      } catch { next = { stage: 'status-unavailable' } }
      if (!active || request !== version) return
      misses = next?.stage && next.stage !== 'status-unavailable' ? 0 : misses + 1
      if (misses >= 5) next = { stage: 'status-unavailable' }
      setState(review ? { ...next, review: next?.review ?? null } : next)
      const complete = build ? next?.filmReady : preparationId
        ? ['prepared', 'checked', 'quoted', 'building', 'review', 'accepted'].includes(next?.stage)
        : next?.stage === 'analysis-ready'
      if (!finalCard && !complete && misses < 5 && !['failed', 'stopped', 'previous'].includes(next?.stage)) {
        timer = setTimeout(read, 3000)
      }
    }
    void read()
    const refreshPlan = () => { clearTimeout(timer); void read() }
    if (review) globalThis.window?.addEventListener?.('dsh:media-desk:changed', refreshPlan)
    return () => {
      active = false; clearTimeout(timer)
      if (review) globalThis.window?.removeEventListener?.('dsh:media-desk:changed', refreshPlan)
    }
  }, [config, draftId, platform, sessionId, jobId, build, preparationId, review, finalCard])

  const stage = state?.stage
  const label = finalCard?.title || (stage === 'failed' ? build || preparationId ? '视频制作未完成' : '原片分析未完成' : '') ||
    (build && stage === 'review' && !state?.filmReady ? '正在将成片交回成稿' : '') ||
    REMAKE_LABELS[stage] || (build ? '制作请求已提交' : preparationId ? REMAKE_LABELS.preparing : REMAKE_LABELS.submitted)
  const open = state?.project && state?.sessionId && config.videoProject?.(state.project, state.sessionId)
  const ready = !build && !preparationId && (review || stage === 'analysis-ready' || finalCard?.title === REMAKE_LABELS['analysis-ready'])
  return <div className="wb-receipt md-task-receipt" data-dialogue-activity data-review-open={review || undefined}>
    <div className="md-task-head">
      <b role="status">{label}</b>
      <div className="md-task-actions">
        {state?.filmReady && config.showRemakeFilm && <button type="button" onClick={() => config.showRemakeFilm(draftId, platform, sessionId)}>在成稿查看</button>}
        {ready && <button type="button" aria-expanded={review} aria-controls={regionId} onClick={() => setReview(value => !value)}>逐镜方案</button>}
        {open && <button type="button" onClick={open}>查看视频工作台对话</button>}
      </div>
    </div>
    <Handoff message={state?.handoff || result.handoff} />
    <ActivitySteps steps={state?.steps} />
    {state?.error && <small role="alert">{state.error}</small>}
    {review && <div id={regionId} className="md-task-details"><ShotReview review={state?.review} /></div>}
  </div>
}

const PICTURE_STEPS = {
  sending: '正在发送', accepted: '生图工作台已接收，正在生成', succeeded: '生图工作台已生成',
  returned: '已回填成稿', failed: '这张图未完成', rejected: '请求未提交', uncertain: '结果待核对',
}

function CreationReceipt({ config, result, sessionId, finalCard, kind, open }) {
  const [state, setState] = useState(null)
  const { draftId, jobId, handoff } = result
  const read = kind === 'picture' ? config.pictureProgress : kind === 'voice' && jobId ? config.voiceProgress : undefined
  useEffect(() => {
    if (!read) return undefined
    let active = true, timer
    async function refresh() {
      let value
      try { value = await read({ draftId, jobId, sessionId }) } catch {}
      if (!active) return
      if (value) setState(value)
      if (!finalCard && value !== null && !['done', 'failed', 'stopped'].includes(value?.stage)) timer = setTimeout(refresh, 2300)
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [read, draftId, jobId, sessionId, finalCard])
  const title = finalCard?.title || (kind === 'picture'
    ? { queued: '配图已排队', running: '正在配图', done: '配图已回填成稿', failed: '配图未完成', stopped: '配图回填已中断' }[state?.stage] || '配图已排队'
    : { running: '声音工作台正在处理', done: '声音工作台已完成', failed: '声音任务未完成' }[state?.stage] || result.card?.title || '已发送任务')
  return <div className="wb-receipt md-task-receipt" data-dialogue-activity>
    <b role="status">{activityText(title)}</b>
    {open && (finalCard && !finalCard.failed || state?.stage === 'done') && <button type="button" onClick={open}>在成稿查看</button>}
    <Handoff message={handoff} />
    {state?.items?.map(item => <div className="md-activity-item" key={item.slot}>
      <Handoff message={item.handoff} />
      <small>{`第 ${item.slot + 1} 张 · `}{(item.stages || [item.stage]).map(stage => PICTURE_STEPS[stage]).filter(Boolean).join(' → ')}</small>
      {item.error && <small role="alert">{item.error}</small>}
    </div>)}
    <ActivitySteps steps={state?.steps} />
    {state?.error ? <small role="alert">{state.error}</small> : finalCard?.summary && <small>{activityText(finalCard.summary, result)}</small>}
    {Array.isArray(finalCard?.thumbs) && finalCard.thumbs.length > 0 && <span className="wb-thumbs">
      {finalCard.thumbs.slice(0, 4).map((value, index) => <Thumb value={value} key={index} />)}
    </span>}
  </div>
}

function runningLabel(name, op) {
  switch (name) {
    case 'video_remake': return { start: '正在提交原片分析', followup: '正在续接原项目', final: '正在确认逐镜方案', shot: '正在更新分镜' }[op]
    case 'video_build': return { start: '正在提交制作', quote: '正在检查制作条件和报价', accept: '正在交回成片' }[op]
    case 'video_generate': return { start: '正在提交生视频任务', quote: '正在准备生视频报价' }[op]
    case 'desk_origin': return { video: '正在读取原片和切镜', attach: '正在接收附件', audio: '正在提取音轨', images: '正在接收参考图' }[op]
    case 'desk_pictures': return op !== 'attach' ? '正在准备配图' : '正在回填图片'
    case 'voice_narrate': return { start: '正在提交配音', redo: '正在重配旁白', preview: '正在生成试听', quote: '正在核对配音范围' }[op]
    case 'voice_separate': return op === 'start' ? '正在提交人声和伴奏分离' : ''
    case 'voice_clone': return op === 'create' ? '正在创建音色' : ''
    case 'image_generate': return '正在生成图片'
    case 'image_edit': return '正在编辑图片'
    default: return ''
  }
}

export function WorkbenchReceipt({ config, props, toolNames }) {
  const { block, phase, sessionId } = props
  const result = json(block?.content)
  const finalCard=useSyncExternalStore(subscribeOutcomes,()=>jobOutcome(result?.jobId),()=>undefined)
  const ready = finalCard || result?.card
  const title = safeText(cardText(ready?.title, result), toolNames)
  const [canShow,setCanShow] = useState(false)
  // The read-only canvas always follows the current version. A historical save is a receipt, not a version link.
  const isCopy = block?.name === 'desk_write' && result?.saved
  const show = isCopy ? null : result?.show
  const open = canShow && show ? () => window.dispatchEvent(new CustomEvent(SHOW_RECEIPT, {
    detail: { sessionId, show: { kind: show.kind, id: show.id, part: show.part } },
  })) : null
  useEffect(() => {
    if (!show?.id || !show.part || !config.target || typeof document === 'undefined') { setCanShow(false); return }
    const check = () => setCanShow(Boolean(config.target(show,sessionId)))
    return watchCanvasTargets(check)
  },[config,sessionId,show?.id,show?.part])
  const args = callArgs(block)
  const running = runningLabel(block?.name, args.op)
  if (!running && isRead(block?.name, args)) return null
  if (phase !== 'result') return running ? <div className="wb-background" data-dialogue-activity role="status">{running}</div> : null
  const preparationId = block?.name === 'video_build' && args.op === 'quote' ? result?.preparationId : undefined
  if (config.remakeProgress && result?.draftId && (preparationId || result.started && result.jobId && args.op === 'start' &&
      (block.name === 'video_remake' || block.name === 'video_build'))) {
    return <RemakeReceipt key={result.jobId || preparationId} config={config} result={result} sessionId={sessionId}
      build={!preparationId && block.name === 'video_build'} preparationId={preparationId} finalCard={finalCard} />
  }
  if (block?.name === 'desk_pictures' && result?.started && result.jobId && config.pictureProgress) {
    return <CreationReceipt key={result.jobId} config={config} result={result} sessionId={sessionId} finalCard={finalCard} kind="picture" open={open} />
  }
  if (result?.handoff) {
    return <CreationReceipt key={result.jobId || block?.id} config={config} result={result} sessionId={sessionId} finalCard={finalCard}
      kind={block?.name?.startsWith('voice_') ? 'voice' : 'handoff'} open={open} />
  }
  if (running && (block?.isError || result?.error) && !title) {
    return <div className="wb-receipt md-task-receipt" data-dialogue-activity role="alert">{activityText(result?.error?.message || result?.message, result) || '这次操作未完成'}</div>
  }
  // A call that failed did not finish anything: no 「· 完成」 row for it.
  const doneOnly = !title.trim() ? doneRow(block, result) : ''
  if (doneOnly) return <div className="wb-bg-done"><span className="wb-bg-dot" aria-hidden="true" /><span className="wb-bg-lbl">{doneOnly} · 完成</span></div>
  if (!title.trim()) return null
  const failed = Boolean(block.isError || result?.error)
  const summary = safeText(cardText(isCopy ? savedCopySummary(result, callArgs(block)) : ready.summary,result), toolNames)
  const by = safeText(ready.by, toolNames)
  const owners = { '自媒体工作台':'desk', '视频工作台':'video', '声音工作台':'voice', '生图工作台':'image', '爆款雷达':'radar' }
  if (result.jobId && !finalCard && /^开始/u.test(title)) return <div className="wb-background" data-wb-status={result.statusKey}>
    <span className="wb-background-dot" aria-hidden="true" /><span>{'后台 · '+title.replace(/^开始/u,'')}</span>
    <progress aria-label={title}/><small>可以继续说话</small>
  </div>
  const Tag = canShow ? 'button' : 'div'
  const doneLabel = !failed ? bgDoneLabel(block?.name, { ...callArgs(block), shot: callArgs(block).shot ?? result?.shot }, block) : ''
  return <>
    {doneLabel && <div className="wb-bg-done"><span className="wb-bg-dot" aria-hidden="true" /><span className="wb-bg-lbl">{doneLabel} · 完成</span></div>}
    <Tag className="wb-receipt" data-wb-status={result.statusKey || undefined} data-wb-accent={config.accent} data-wb-failed={failed || undefined}
    {...(open ? { type: 'button', onClick: open } : {})}>
    <span className="wb-receipt-mark" aria-hidden="true">{failed ? '!' : <ShellIcon name="check" />}</span>
    <b>{title}</b>
    {canShow && <span className="wb-receipt-go">查看成果</span>}
    {summary && <small className="wb-receipt-summary">{summary}</small>}
    {Array.isArray(ready.thumbs) && ready.thumbs.length > 0 &&
      <span className="wb-thumbs">{ready.thumbs.slice(0, 4).map((value, i) => <Thumb value={value} key={i} />)}</span>}
    {by && by !== config.name && <small className="wb-receipt-by">由 {owners[by] && <WorkbenchMark accent={owners[by]} />}{by} 完成</small>}
    </Tag>
  </>
}

function toolName({ event }) {
  const { type, data } = event
  if (type === 'tool/call' || type === 'tool/ptc-dispatch-start' || type === 'tool/ptc-dispatch') return data.name
  if (type === 'assistant/live-chunk' && data.chunk?.type === 'tool-call-delta') return data.chunk.name
  return ''
}

/** A keyed slot's fallback is restored by disposing its registration. */
export function watchWorkbenchReceipts(scope, sessions, sessionId, Receipt, handled = []) {
  if (!sessions) return
  const registrations = new Map()
  let source, off
  const bind = () => {
    const next = sessions.binding(sessionId)?.eventSource
    if (next === source) return
    off?.()
    source = next
    if (!next) return
    let revision
    const update = () => {
      const { revision: current, entries, change } = next.getSnapshot()
      const events = current === revision + 1 ? change.entries ?? entries : entries
      revision = current
      for (const entry of events) {
        const name = toolName(entry)
        if (!name || name === 'skill' || handled.includes(name) || registrations.has(name)) continue
        const View = name === 'ask_user_question'
          ? props => props.sessionId === sessionId ? <WorkbenchAsked props={props} /> : null
          : props => props.sessionId === sessionId ? <Receipt props={props} toolName={name} /> : null
        registrations.set(name, scope.slots.inject(SLOT, () => scope.slots.register({ name: SLOT, key: name, priority: name === 'ask_user_question' ? 10 : -10 }, View)))
      }
    }
    off = next.subscribe(update)
    update()
  }
  const offList = sessions.list.subscribe(bind)
  bind()
  return () => {
    offList()
    off?.()
    for (const dispose of registrations.values()) dispose()
  }
}


/** The workbench mark (accent square with its icon) as plain DOM, for nodes the workbench adds to the host chat. */
function markNode(root, className) {
  const accent = root?.closest?.('[data-wb-accent]')?.getAttribute('data-wb-accent') || ''
  const mark = document.createElement('span')
  mark.className = 'wb-mark ' + className
  mark.setAttribute('data-wb-accent', accent)
  mark.setAttribute('aria-hidden', 'true')
  if (marks[accent]) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    for (const [k, v] of Object.entries({ viewBox: accent === 'desk' || accent === 'video' ? '0 0 24 24' : '0 0 20 20', width: '11', height: '11', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' })) svg.setAttribute(k, v)
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', marks[accent])
    svg.append(path)
    mark.append(svg)
  }
  return mark
}

function answerCard(record, root) {
  const holder = document.createElement('div')
  holder.className = 'wb-ask-answered'
  holder.setAttribute('data-wb-answer', record.callId)
  const badges = String(record.header || '').match(/^价格[：:]\s*([^｜]+?)(?:\s*｜\s*用时[：:]\s*(.+))?$/u)
  const price = badges ? [badges[1], badges[2]].filter(Boolean).map(part => part.trim()) : []
  if (price.length) {
    const row = document.createElement('div')
    row.className = 'wb-ask-price'
    for (const part of price) {
      const chip = document.createElement('span')
      chip.textContent = part
      row.append(chip)
    }
    holder.append(row)
  }
  const question = document.createElement('div')
  question.className = 'wb-ask-q'
  question.append(markNode(root, 'wb-ask-mark'), document.createTextNode(record.question))
  const chose = document.createElement('div')
  chose.className = 'wb-ask-chose'
  chose.textContent = '你选了：' + record.answer
  // Prototype order: price, question, detail, what was chosen.
  holder.append(question)
  if (record.description) {
    const hint = document.createElement('div')
    hint.className = 'wb-ask-hint'
    hint.textContent = record.description
    holder.append(hint)
  }
  if (record.thumb) {
    const img = document.createElement('img')
    img.className = 'wb-ask-thumb'
    img.alt = ''
    img.src = mediaUrl(record.thumb)
    holder.append(img)
  }
  holder.append(chose)
  return holder
}

export function watchWorkbenchAnswers(root, sessions, sessionId) {
  if (!root || !sessions) return () => {}
  const calls = new Map()
  const results = new Map()
  let source, off, cards = []
  const paint = () => {
    for (const record of cards) {
      const id = CSS.escape(record.callId)
      const node = root.querySelector(`[data-chat-call-id="${id}"],[data-chat-anchor-key="call:${id}"]`)
      if (!node || node.querySelector('.wb-ask-answered')) continue
      const slot = node.querySelector('[data-slot="tool.call.toolview"]') || node
      slot.append(answerCard(record, root))
      const flow = node.closest('[data-chat-flow-kind="tool-call"]') || node
      flow.removeAttribute('hidden')
    }
  }
  const bind = () => {
    const next = sessions.binding(sessionId)?.eventSource
    if (next === source) return
    off?.()
    source = next
    if (!next) return
    off = watchJournalChanges(next, (events, reset) => {
      if (reset) { calls.clear(); results.clear() }
      let changed = reset
      for (const {event} of events) {
        const data = event?.data
        if (!data) continue
        if (event.type === 'tool/call' && data.name === 'ask_user_question') {
          try { calls.set(data.callId, JSON.parse(data.arguments)?.questions || []); changed = true } catch { /* partial arguments */ }
        } else if (event.type === 'tool/result') {
          const id = data.message?.toolCallId
          if (!id) continue
          const text = data.message?.content?.filter(part => part.type === 'text').map(part => part.text).join('')
          if (!text?.includes('"answers"')) continue
          try { const answer = JSON.parse(text); if (Array.isArray(answer.answers)) { results.set(id, answer.answers); changed = true } } catch { /* not an answer */ }
        }
      }
      if (changed) { cards = pairAskAnswers(calls, results); paint() }
    })
  }
  const offList = sessions.list.subscribe(bind)
  bind()
  const stop = watchPresence(root, '[data-chat-call-id],[data-chat-anchor-key],[data-slot="tool.call.toolview"],.wb-ask-answered', paint)
  const stopMark = watchSections(root, '[data-question-key] h2', title => {
    if (!title.querySelector(':scope > .wb-ask-mark')) title.prepend(markNode(root, 'wb-ask-mark'))
  }, [])
  return () => { offList(); off?.(); stop(); stopMark() }
}

const AGENT_LABEL = 'wb-agent-label'
function agentLabel(name, root) {
  const row = document.createElement('div')
  row.className = AGENT_LABEL
  const mark = markNode(root, 'wb-agent-mark')
  const text = document.createElement('span')
  text.textContent = name
  row.append(mark, text)
  return row
}

/** One label above the first reply after each user message, inside this workbench frame only. */
export function watchWorkbenchAgentLabels(root, name) {
  if (!root || !name) return () => {}
  const selector = '[data-chat-flow-kind]'
  let pending = new WeakSet(), frame, stale = false
  const closed = () => root.hasAttribute('data-rope-active') && root.dataset.ropeView !== 'chat'
  const paint = () => {
    frame = undefined
    if (closed()) { stale = true; return }
    stale = false
    pending = new WeakSet()
    // Read visibility before inserting labels, otherwise each insert can force synchronous layout.
    const visible = [...root.querySelectorAll(selector + ', .' + AGENT_LABEL)].filter(node => node.getClientRects().length)
    const targets = []
    let awaiting = false
    for (const node of visible) {
      const kind = node.dataset.chatFlowKind
      if (kind === 'user') { awaiting = true; continue }
      if (!awaiting || kind !== 'assistant-step') continue
      const label = node.previousElementSibling
      if (label?.classList.contains(AGENT_LABEL)) { awaiting = false; continue }
      if (!node.textContent?.trim() || !node.innerText.trim()) { pending.add(node); continue }
      targets.push(node)
      awaiting = false
    }
    for (const node of targets) node.before(agentLabel(name, root))
    for (const label of visible) {
      if (label.classList.contains(AGENT_LABEL)) label.toggleAttribute('data-wb-lead', label === visible[0])
    }
    if (targets[0] && targets[0] === visible[0]) targets[0].previousElementSibling.setAttribute('data-wb-lead','')
  }
  const schedule = () => {
    if (closed()) { stale = true; return }
    if (frame == null) frame = requestAnimationFrame(paint)
  }
  const observer = new MutationObserver(records => {
    if (stale && !closed()) { schedule(); return }
    if (changesNodes(records, selector) || records.some(record => {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement
      if (record.type === 'attributes') return target?.matches(selector)
      return pending.has(target?.closest(selector))
    })) schedule()
  })
  observer.observe(root, {childList:true, characterData:true, subtree:true, attributes:true,
    attributeFilter:['data-rope-view','hidden','data-wb-host-input','data-wb-old-status','data-chat-flow-kind']})
  paint()
  return () => { observer.disconnect(); if (frame != null) cancelAnimationFrame(frame) }
}
