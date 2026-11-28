import { useEffect, useRef, useState } from 'react'

// Compiled only into the shipped client. Mounting the other workbenches never
// downloads the inbox's separate React runtime, components or styles.
const asset = typeof __DSH_INBOX_ASSET__ === 'string' ? __DSH_INBOX_ASSET__ : ''
let loading
export function hasInboxIsland() {
  return Boolean(asset || (typeof window !== 'undefined' && window.__dshDeskIsland))
}
function loadIsland() {
  if (!asset) return Promise.resolve(window.__dshDeskIsland)
  if (!loading) loading = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL(asset, document.baseURI).href
    script.onload = () => {
      script.remove()
      if (window.__dshDeskIsland?.mount) resolve(window.__dshDeskIsland)
      else reject(new Error('选题箱组件未就绪。'))
    }
    script.onerror = () => { script.remove(); reject(new Error('选题箱加载失败。')) }
    document.head.appendChild(script)
  }).catch(error => { loading = undefined; throw error })
  return loading
}

export default function IslandInbox({ state, actions, bare = false }) {
  const host = useRef(null), island = useRef(null)
  const latest = useRef(null)
  latest.current = { state, actions, bare }
  const [missing, setMissing] = useState(''), [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    const el = host.current
    if (!el) return
    loadIsland().then(view => {
      if (live) island.current = view.mount(el, { view: 'inbox', ...latest.current })
    }).catch(error => { if (live) setMissing(error?.message || '选题箱加载失败。') })
    return () => { live = false; island.current?.unmount(); island.current = null }
  }, [attempt])

  useEffect(() => { island.current?.update(latest.current) }, [state, actions, bare])

  if (missing) {
    return (
      <div className="rounded-instrument border border-dashed border-line-2 px-4 py-5 text-[12.5px] leading-[1.7] text-ink-3">
        {missing} <button type="button" onClick={() => { setMissing(''); setAttempt(n => n + 1) }}>重试</button>
      </div>
    )
  }
  return <div ref={host} data-testid="desk-island-inbox" className="h-full w-full" />
}
