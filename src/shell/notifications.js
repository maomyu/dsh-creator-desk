import { changesNodes } from './dom-changes.js'
// 多个插件共享，原样复制。
export const noticePrefix = 'dsh-wb:v1:'

const outcomes = new Map()
const listeners = new Set()
export const subscribeOutcomes = fn => { listeners.add(fn); return () => listeners.delete(fn) }
export const jobOutcome = id => id ? outcomes.get(id) : undefined
export function indexOutcomes(entries) {
  let changed = false
  for (const {event} of entries) {
    const data=event.data, rpc=data.source?.rpcId
    if(event.type!=='user/message'||data.source?.kind!=='user'||!rpc?.startsWith(noticePrefix+'video:'))continue
    const id=rpc.slice((noticePrefix+'video:').length)
    if(outcomes.has(id))continue
    const line=data.content?.find(part=>part.type==='text')?.text?.split('\n').at(-1)
    if(!line?.startsWith('工作台回执 '))continue
    try {
      const {card}=JSON.parse(line.slice('工作台回执 '.length))
      if(card?.title && typeof card.summary==='string'){outcomes.set(id,card);changed=true}
    } catch {}
  }
  if(changed)for(const fn of listeners)fn()
}

export function noticeIds(entries) {
  const ids=new Set()
  for (const {event} of entries) {
    const message=event.data
    if (event.type==='user/message' && message.source?.kind==='user' &&
      message.source.rpcId?.startsWith(noticePrefix) && message.id) ids.add(message.id)
  }
  return ids
}

export function olderStatusRows(rows) {
  const latest=new Map(),older=[]
  for (const row of rows) {
    const key=JSON.stringify([row.turn,row.statusKey])
    if (latest.has(key)) older.push(latest.get(key))
    latest.set(key,row.element)
  }
  return older
}

export function watchNotices(frame,source) {
  if (!frame || !source) return
  let scheduled, ids = new Set()
  const render=()=>{
    scheduled=undefined
    for(const el of frame.querySelectorAll('[data-chat-flow-kind="user"]')) {
      const key=el.getAttribute('data-chat-node-key') || ''
      const id=key.split(':input-message')[1]
      el.toggleAttribute('data-wb-host-input',ids.has(id))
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
    if (reset) ids.clear()
    const added = noticeIds(entries)
    for (const id of added) ids.add(id)
    if (reset || added.size) schedule()
  })
  const observer=new MutationObserver(records => {
    if (records.some(record => record.type === 'attributes') ||
        changesNodes(records, '[data-wb-status],[data-chat-flow-kind="user"],[data-wb-old-status]')) schedule()
  })
  observer.observe(frame,{childList:true,subtree:true,attributes:true,attributeFilter:['data-wb-status','data-chat-node-key']})
  return ()=>{off();observer.disconnect();cancelAnimationFrame(scheduled);for(const el of frame.querySelectorAll('[data-wb-host-input],[data-wb-old-status]')){el.removeAttribute('data-wb-host-input');el.removeAttribute('data-wb-old-status')}}
}

/** On a straight append DSH supplies just the new journal entries. Reconnects and
 * replacements get a full pass so removed notice IDs are not retained. */
export function watchJournalChanges(source, update) {
  let revision, count
  const read = () => {
    const snapshot = source.getSnapshot()
    if (snapshot.revision != null && snapshot.revision === revision) return
    const delta = snapshot.change?.entries
    const append = snapshot.revision === revision + 1 && Array.isArray(delta) && count + delta.length === snapshot.entries.length
    revision = snapshot.revision
    count = snapshot.entries.length
    update(append ? delta : snapshot.entries, !append)
  }
  const off = source.subscribe(read)
  read()
  return off
}
