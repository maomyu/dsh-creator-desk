/**
 * 画布上的「本周」页签：读宿主的 week（首页那几件真实的事），交给 WeekContent 摆出来。
 * 顺手把等你处理的件数写进 weekCount，顶栏的状态和它是一份数。
 */
import { useEffect, useState } from 'react'
import { WeekContent, weekCount } from '../week.jsx'

import { watchVisible } from './visible-refresh.js'

export default function WeekCanvas({ api, suggest, openDraft, calendar }) {
  const [week, setWeek] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    let snapshot
    const read = async () => {
      try {
        const next = await api({ op: 'week' })
        if (!live) return
        if (!next || typeof next !== 'object' || !Array.isArray(next.waiting)) throw new Error('这一周还没读出来，再试一次。')
        const key = JSON.stringify(next)
        if (snapshot !== key) { snapshot = key; setWeek(next) }
        setError('')
        weekCount.set(next.waiting.length)
      } catch (e) {
        if (live) setError(e?.message || '读不到这一周，再试一次。')
      }
    }
    const stop = watchVisible(read)
    return () => { live = false; stop() }
  }, [api, attempt])

  if (error) {
    return <div className="stage-empty">
      <p role="alert">{error}</p>
      <button type="button" onClick={() => setAttempt((n) => n + 1)}>重试</button>
    </div>
  }
  if (!week) return <div className="stage-empty"><p>正在读这一周…</p></div>
  return <div className="stage-week"><WeekContent week={week} suggest={suggest} openDraft={openDraft} calendar={calendar} /></div>
}
