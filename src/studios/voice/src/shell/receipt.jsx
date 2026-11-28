import { watchCanvasTargets } from '../../../../shell/dom-changes.js'
// 多个插件共享，原样复制。
import React, { useEffect, useState } from 'react'
import {useSyncExternalStore} from 'react'
import {jobOutcome,subscribeOutcomes} from './notifications.js'
import { callArgs, cardText, isRead } from './card-policy.js'
import { bgDoneLabel, doneRow } from './done-labels.js'
import { WorkbenchMark } from './header.jsx'
import { ShellIcon } from './pieces.jsx'
import { publicVoiceText } from '../voice-card.js'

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

const voiceOperation = (name, op) => name === 'voice_narrate'
  ? { start: '配旁白', redo: '重读旁白', preview: '制作试听' }[op]
  : name === 'voice_separate' && op === 'start' ? '分离人声和伴奏' : ''

function VoiceHandoff({ handoff, config, sessionId, jobId }) {
  const [status, setStatus] = useState(null)
  useEffect(() => {
    if (!config.voiceProgress || !sessionId || !jobId) return
    let alive = true, timer
    const read = async () => {
      const next = await config.voiceProgress(jobId, sessionId).catch(() => null)
      if (!alive) return
      if (next) setStatus(next)
      if (next && ['queued', 'running'].includes(next.stage)) timer = setTimeout(read, 2000)
    }
    void read()
    return () => { alive = false; clearTimeout(timer) }
  }, [config, sessionId, jobId])
  const label = ['queued', 'running', 'done', 'failed'].includes(status?.stage)
    ? { queued: '排队中', running: '处理中', done: '本次处理已完成', failed: '本次处理未完成' }[status.stage] : '已提交'
  return <section className="wb-receipt-simple vo-handoff" aria-label="工作台交接">
    <strong>{handoff.from === handoff.to ? '声音工作台收到的任务' : `${handoff.from} → ${handoff.to}`}</strong>
    <p>{handoff.text}</p>
    {handoff.attachments?.length > 0 && <ul aria-label="本次素材">{handoff.attachments.map((file, index) => <li key={index}>{file}</li>)}</ul>}
    {label && <strong role="status">{label}</strong>}
    {status?.steps?.length > 0 && <ul aria-label="处理进度">{status.steps.map(({ text }, index) => <li key={index}>{text}</li>)}</ul>}
    {status?.error && <p>{status.error}</p>}
  </section>
}

export function WorkbenchReceipt({ config, props, toolNames, resolveOutcome }) {
  const { block, phase, sessionId } = props
  const result = json(block?.content)
  const args = callArgs(block)
  const noticeCard=useSyncExternalStore(subscribeOutcomes,()=>jobOutcome(result?.jobId),()=>undefined)
  const finalCard = resolveOutcome?.(result, args) || noticeCard
  const ready = finalCard || result?.card
  const title = safeText(cardText(ready?.title, result), toolNames)
  const [canShow,setCanShow] = useState(false)
  const show = result?.show
  useEffect(() => {
    if (!show?.id || !show.part || !config.target || typeof document === 'undefined') { setCanShow(false); return }
    const check = () => setCanShow(Boolean(config.target(show,sessionId)))
    return watchCanvasTargets(check)
  },[config,sessionId,show?.id,show?.part])
  const operation = voiceOperation(block?.name, args.op)
  if (phase !== 'result') return operation
    ? <div className="wb-background wb-receipt-simple" aria-label={operation} role="status">{operation}请求正在处理</div>
    : null
  if (isRead(block?.name, args) && !operation) return null
  const handoff = result?.handoff?.text ? <VoiceHandoff
    key={result.jobId} handoff={result.handoff} config={config} sessionId={sessionId} jobId={result.jobId} /> : null
  if (operation && !title.trim() && (block.isError || result?.error)) {
    return <div className="wb-receipt-simple vo-handoff" role="alert">
      <strong>{operation}未完成</strong>
      <p>{publicVoiceText(result?.error?.message, '声音工作台暂时无法完成，请稍后再试。')}</p>
    </div>
  }
  // A call that failed did not finish anything: no 「· 完成」 row for it.
  const doneOnly = !title.trim() ? doneRow(block, result) : ''
  if (doneOnly) return <div className="wb-bg-done"><span className="wb-bg-dot" aria-hidden="true" /><span className="wb-bg-lbl">{doneOnly} · 完成</span></div>
  if (!title.trim()) return handoff
  const failed = Boolean(block.isError || result?.error || finalCard?.failed)
  const summary = safeText(cardText(ready.summary,result), toolNames)
  const by = safeText(ready.by, toolNames)
  const owners = { '自媒体工作台':'desk', '视频工作台':'video', '声音工作台':'voice', '生图工作台':'image', '爆款雷达':'radar' }
  if (result.jobId && !finalCard && /^开始/u.test(title)) return <>{handoff || <div className="wb-background wb-receipt-simple" data-wb-status={result.statusKey}>
    <span className="wb-background-dot" aria-hidden="true" /><span>{title}</span>
    <progress aria-label={title}/><small>{safeText(cardText(result.projectContext, result), toolNames) || '可以继续说话'}</small>
  </div>}</>
  const Tag = canShow ? 'button' : 'div'
  const doneLabel = !failed ? bgDoneLabel(block?.name, { ...args, shot: args.shot ?? result?.shot }, block) : ''
  return <>
    {handoff}
    {doneLabel && <div className="wb-bg-done"><span className="wb-bg-dot" aria-hidden="true" /><span className="wb-bg-lbl">{doneLabel} · 完成</span></div>}
    <Tag className="wb-receipt" data-wb-status={finalCard ? undefined : result.statusKey || undefined} data-wb-accent={config.accent} data-wb-failed={failed || undefined}
    {...(canShow ? { type: 'button', onClick: () => window.dispatchEvent(new CustomEvent(SHOW_RECEIPT, {
      detail: { sessionId, show: { kind: show.kind, id: show.id, part: show.part } },
    })) } : {})}>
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


export { watchWorkbenchAnswers, watchWorkbenchAgentLabels } from '../../../../shell/receipt.jsx'
