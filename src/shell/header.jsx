import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'

export const marks = {
  desk: 'M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16z',
  video: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM7 5v14M17 5v14M3 9.5h4M17 9.5h4M3 14.5h4M17 14.5h4',
  voice: 'M3 9v2m3-5v8m4-11v14m4-11v8m3-5v2',
  image: 'M3 4h14v12H3zM3 13l4-4 4 4 2-2 4 4M13 7h.1',
  radar: 'M17 10a7 7 0 1 1-7-7m4 7a4 4 0 1 1-4-4m0 4 6-6',
}

export function WorkbenchMark({ accent, icon }) {
  return <span className="wb-mark" data-wb-accent={accent} aria-hidden="true">
    {icon || <svg viewBox={accent === "desk" || accent === "video" ? "0 0 24 24" : "0 0 20 20"} width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={marks[accent]} /></svg>}
  </span>
}

// Prototype icons (i-doc, i-cal): 13px, stroke 1.7.
const DocIcon = () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" /></svg>
const Chev = () => <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>

/** 工作台切换、业务页面和当前项目状态。 */
export function WorkbenchHeader({ config, object, workbenches }) {
  const root = useRef(null)
  const trigger = useRef(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false) }
    const escape = event => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  const toggle = (event) => {
    trigger.current = event.currentTarget
    setOpen(current => !current)
  }
  const go = (action) => { setOpen(false); action() }
  if (config.headOnly) return <div className="wb-header" data-wb-accent={config.accent}>
    <span className="wb-brand"><WorkbenchMark accent={config.accent} icon={config.icon} /><b>{config.name}</b></span>
  </div>
  const status = config.status?.(object)
  const pages = config.pages?.() || []
  const page = pages.length ? config.page?.(object) : ''
  const onPage = pages.some(item => item.id === object.page)
  return <nav className="wb-header" data-wb-accent={config.accent} ref={root} aria-label="工作台导航">
    <div className="wb-switch">
      <button type="button" className="wb-brand" aria-expanded={open} onClick={toggle}>
        <WorkbenchMark accent={config.accent} icon={config.icon} /><b>{config.name}</b><Chev />
      </button>
      {open && <div className="wb-menu" aria-label="切换工作台">
        {workbenches.map(item => <button key={item.id} type="button" aria-current={item.id === config.id ? 'page' : undefined}
          disabled={!item.home} onClick={() => go(item.home)}>
          <WorkbenchMark accent={item.accent} icon={item.icon} /><span>{item.name}</span>
        </button>)}
      </div>}
    </div>
    <span className="wb-separator" aria-hidden="true" />
    {pages.length > 0 && <nav className="wb-pages" aria-label="工作台页面">
      {pages.map(item => <button type="button" key={item.id} aria-current={page === item.id ? 'page' : undefined}
        onClick={() => config.openPage(item.id)}>{item.label}{item.count ? <small>{item.count}</small> : null}</button>)}
    </nav>}
    {!(pages.length && (object.home || onPage)) && <>
      {pages.length > 0 && <span className="wb-separator" aria-hidden="true" />}
      <span className="wb-object wb-object-label"><DocIcon /><span>{object.title}</span></span>
      {status && <span className="wb-status">{status}</span>}
    </>}
  </nav>
}

export function installWorkbenchHeader(scope, { active, subscribe, render, priority = 0 }) {
  function Leading() {
    useSyncExternalStore(subscribe, active.version)
    const object = active.object()
    return object ? render(object) : null
  }
  const name = 'conversation.header.leading'
  // The host provides a single slot. Hold it only while one of our objects is visible.
  return scope.effect(() => {
    let mounted
    const sync = () => {
      if (active.object()) {
        if (!mounted) mounted = scope.slots.inject(name, () => scope.slots.register({ name, priority }, Leading))
      } else if (mounted) { mounted(); mounted = null }
    }
    const off = subscribe(sync)
    sync()
    return () => { off(); mounted?.() }
  })
}
