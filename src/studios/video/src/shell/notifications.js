// 多个插件共享，原样复制。
import { workerDispatch } from '../worker-activity.js'

import { changesNodes } from '../../../../shell/dom-changes.js'
import { indexOutcomes, noticeIds, olderStatusRows, watchJournalChanges } from '../../../../shell/notifications.js'
export { indexOutcomes, jobOutcome, noticeIds, noticePrefix, olderStatusRows, subscribeOutcomes } from '../../../../shell/notifications.js'

export function workerInputs(entries) {
  const inputs = new Map()
  for (const { event } of entries) {
    const message = event.data
    if (event.type !== 'user/message' || message.source?.kind !== 'user' || !message.id) continue
    const dispatch = workerDispatch(message.content, message.source.rpcId)
    if (dispatch) inputs.set(message.id, dispatch)
  }
  return inputs
}

function workerMessage({ from, to, text, attachmentCount }) {
  const message = document.createElement('section')
  message.className = 'wb-worker-message'
  const title = document.createElement('b')
  title.textContent = `${from} → ${to}`
  const body = document.createElement('p')
  body.textContent = text
  message.append(title, body)
  if (attachmentCount) {
    const attachments = document.createElement('small')
    attachments.textContent = `随任务发送了 ${attachmentCount} 个附件`
    message.append(attachments)
  }
  return message
}

export function watchNotices(frame,source) {
  if (!frame || !source) return
  let scheduled, ids = new Set(), workers = new Map()
  const render=()=>{
    scheduled=undefined
    for(const el of frame.querySelectorAll('[data-chat-flow-kind="user"]')) {
      const key=el.getAttribute('data-chat-node-key') || ''
      const id=key.split(':input-message')[1]
      const dispatch = workers.get(id)
      const existing = el.querySelector(':scope > .wb-worker-message')
      el.toggleAttribute('data-wb-host-input',ids.has(id) && !dispatch)
      el.toggleAttribute('data-wb-worker-input',Boolean(dispatch))
      if (dispatch && !existing) el.append(workerMessage(dispatch))
      if (!dispatch && existing) existing.remove()
    }
    const rows=[]
    for (const card of frame.querySelectorAll('[data-wb-status]')) {
      const element=card.closest('[data-chat-call-id]'),turn=card.closest('[data-chat-turn]')?.dataset.chatTurn
      if(element && turn) rows.push({element,turn,statusKey:card.dataset.wbStatus})
    }
    const hidden=new Set(olderStatusRows(rows))
    for(const el of frame.querySelectorAll('[data-wb-old-status],[data-chat-call-id]')) el.toggleAttribute('data-wb-old-status',hidden.has(el))
  }
  const schedule=()=>{if(scheduled===undefined)scheduled=requestAnimationFrame(render)}
  const off = watchJournalChanges(source, (entries, reset) => {
    indexOutcomes(entries)
    if (reset) { ids.clear(); workers.clear() }
    const added = noticeIds(entries), tasks = workerInputs(entries)
    for (const id of added) ids.add(id)
    for (const [id, task] of tasks) workers.set(id,task)
    if (reset || added.size || tasks.size) schedule()
  })
  const observer = new MutationObserver(records => {
    if (records.some(record => record.type === 'attributes') ||
        changesNodes(records, '[data-wb-status],[data-chat-flow-kind="user"],[data-wb-old-status]')) schedule()
  })
  observer.observe(frame,{childList:true,subtree:true,attributes:true,attributeFilter:['data-wb-status','data-chat-node-key']})
  return ()=>{
    off();observer.disconnect();cancelAnimationFrame(scheduled)
    for(const el of frame.querySelectorAll('[data-wb-host-input],[data-wb-old-status],[data-wb-worker-input]')){
      el.removeAttribute('data-wb-host-input');el.removeAttribute('data-wb-old-status');el.removeAttribute('data-wb-worker-input')
      el.querySelector(':scope > .wb-worker-message')?.remove()
    }
  }
}
