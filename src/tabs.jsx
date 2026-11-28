/**
 * 拆解内容随当前会话显示。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { StudyBody } from './study.jsx'
const POLL_MS = 2500

/** The last copy of each object this window has seen: a reopened tab shows it at once. */
const seen = new Map()

/** A copy the page already has (a draft just opened): its tab shows it without asking the host. */
export function primeObject(obj) {
  if (obj?.id && obj.versions) seen.set(obj.id, { text: JSON.stringify(obj), obj })
}

/**
 * Re-read an object while its tab is visible. The page redraws only when the object really
 * changed (same text, same object), so an idle tab costs nothing and scrolling never jumps.
 */
function useObject(api, id, visible) {
  const [obj, setObj] = useState(() => seen.get(id)?.obj ?? null)
  const [error, setError] = useState('')
  const lastRead = useRef(0)
  const load = useCallback(async () => {
    if (!id) return null
    const read = ++lastRead.current
    try {
      const d = await api({ op: 'draft', id })
      if (read !== lastRead.current) return d
      const text = JSON.stringify(d)
      const last = seen.get(id)
      setError('')
      // Unchanged: hand back the very same object (React skips the redraw); another copy of this
      // tab may have read it first, so this one still has to show it.
      if (last?.text === text) { setObj(last.obj); return last.obj }
      seen.set(id, { text, obj: d })
      setObj(d)
      // Cards in the conversation follow the page's changes too.
      if (last) window.dispatchEvent(new CustomEvent('dsh:media-desk:saved', { detail: id }))
      return d
    } catch (e) { if (read === lastRead.current) setError(e.message); return null }
  }, [api, id])
  useEffect(() => {
    if (!visible) return undefined
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, POLL_MS)
    const onFocus = () => load()
    // A card in the conversation changed this object: show it now rather than at the next poll.
    const onChanged = (e) => { if (e.detail === id) load() }
    window.addEventListener('focus', onFocus)
    window.addEventListener('dsh:media-desk:changed', onChanged)
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); window.removeEventListener('dsh:media-desk:changed', onChanged) }
  }, [visible, load])
  return { obj, error, load }
}

function useToast() {
  const [toast, setToast] = useState('')
  const timer = useRef(0)
  // An action (for example 撤销) keeps the note up longer so it can be clicked.
  const say = useCallback((t, action) => { setToast(action ? { text: t, action } : t); clearTimeout(timer.current); timer.current = setTimeout(() => setToast(''), action ? 6000 : 2800) }, [])
  return [toast, say]
}

/** While the object loads the first time: the page's outline, so nothing jumps when it arrives. */
function TabLoading() {
  return <div className="dsh-creator-desk md-tabpage" aria-busy="true"><div className="md-skel" aria-label="正在打开"><i /><i /><i /><i /><i /></div></div>
}

function TabState({ title, text }) {
  return <div className="dsh-creator-desk md-tabpage"><div className="md-tabstate"><b>{title}</b><p>{text}</p></div></div>
}

export function WorkbenchPages({ api, owner, dock }) {
  const id = owner.id
  const { obj, error } = useObject(api, id, true)
  const [toast, say] = useToast()
  if (error && !obj) return <TabState title="工作台内容暂时打不开" text={error} />
  if (!obj) return <TabLoading />
  const notice = <div className={'md-toast' + (toast ? ' md-on' : '')} role="status">{typeof toast === 'object' && toast ? <>{toast.text}<button className="md-toast-act" onClick={() => { const run = toast.action.run; say(''); run() }}>{toast.action.label}</button></> : toast}</div>
  return <section className="dsh-creator-desk md-tabpage" aria-label="拆解">
    <StudyBody study={obj} dock={dock} say={say} />{notice}
  </section>
}
