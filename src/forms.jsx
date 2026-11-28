import React, { useEffect, useId, useRef, useState } from 'react'

import { PLATFORMS as PLATFORM } from './platforms.js'

function ActionDialog({ title, fields, onClose, save, returnFocus }) {
  const ref = useRef(null)
  const heading = useId()
  const busy = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (!ref.current.open) ref.current.showModal() }, [])
  const close = () => { ref.current?.close(); onClose(); requestAnimationFrame(() => returnFocus?.current?.focus()) }
  return <dialog className="md-form-dialog" ref={ref} aria-labelledby={heading} onCancel={(event) => {
    event.preventDefault()
    if (!busy.current) close()
  }}>
    <form onSubmit={async (event) => {
      event.preventDefault()
      if (busy.current) return
      const data = new FormData(event.currentTarget)
      busy.current = true
      setSaving(true)
      setError('')
      try { await save(data); close() } catch (e) {
        setError(e.message)
        busy.current = false
        setSaving(false)
      }
    }}>
      <h2 id={heading}>{title}</h2>
      {fields}
      {error ? <p className="md-form-error" role="alert">{error}</p> : null}
      <div className="md-form-actions">
        <button type="button" disabled={saving} onClick={close}>取消</button>
        <button type="submit" disabled={saving}>{saving ? '正在保存…' : '保存'}</button>
      </div>
    </form>
  </dialog>
}

function localDate(date) {
  const two = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** The calendar and draft page both use the store's per-draft, per-platform slot. */
export function ScheduleButton({ api, draftId, title, platforms, entry, reload, say, label = '安排排期', className = 'md-btn md-line md-sm' }) {
  const trigger = useRef(null)
  const [slots, setSlots] = useState(null)
  const [platform, setPlatform] = useState(platforms[0])
  const [loading, setLoading] = useState(false)
  const previous = slots?.find((slot) => slot.platform === platform)
  const date = previous ? new Date(previous.at) : new Date()
  const time = previous ? date.toTimeString().slice(0, 5) : '20:00'
  if (!platforms.length) return null
  const open = async () => {
    setPlatform(platforms[0])
    if (entry) { setSlots([entry]); return }
    setLoading(true)
    try { setSlots((await api({ op: 'overview', surface: 'stage' })).schedule.filter((slot) => slot.draftId === draftId)) }
    catch (error) { say(error.message) }
    finally { setLoading(false) }
  }
  return <>
    <button ref={trigger} type="button" className={className} disabled={loading} onClick={open}>{label}</button>
    {slots ? <ActionDialog returnFocus={trigger} title={previous ? '修改排期' : '安排排期'} onClose={() => setSlots(null)}
      fields={<>
        <p>{title}</p>
        {platforms.length === 1 ? <input type="hidden" name="platform" value={platform} /> : <label>平台<select name="platform" value={platform} onChange={(e) => setPlatform(e.target.value)}>
          {platforms.map((key) => <option key={key} value={key}>{PLATFORM[key]}</option>)}
        </select></label>}
        <div className="md-form-pair" key={platform}>
          <label>日期<input type="date" name="date" required defaultValue={localDate(date)} /></label>
          <label>时间<input type="time" name="time" required defaultValue={time} /></label>
        </div>
      </>}
      save={async (data) => {
        const at = new Date(`${data.get('date')}T${data.get('time')}`)
        if (!Number.isFinite(at.getTime())) throw new Error('请填写有效的日期和时间。')
        await api({ op: 'schedule', draftId, platform: data.get('platform'), at: at.toISOString() })
        reload?.().catch(() => {})
        say('排期已保存。')
      }} /> : null}
  </>
}

export function ReviewEntry({ api, reload, say }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef(null)
  return <>
    <button ref={trigger} type="button" className="md-btn md-solid md-sm" onClick={() => setOpen(true)}>录入数据</button>
    {open ? <ActionDialog returnFocus={trigger} title="录入作品数据" onClose={() => setOpen(false)}
      fields={<>
        <label>标题<input name="title" maxLength={200} required /></label>
        <div className="md-form-pair">
          <label>平台<select name="platform">{Object.entries(PLATFORM).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>发布日期<input name="publishedAt" type="date" defaultValue={localDate(new Date())} /></label>
        </div>
        <div className="md-form-metrics">
          <label>播放<input type="number" name="views" min="0" step="1" /></label>
          <label>点赞<input type="number" name="likes" min="0" step="1" /></label>
          <label>收藏<input type="number" name="collects" min="0" step="1" /></label>
        </div>
      </>}
      save={async (data) => {
        const { title, platform, publishedAt, views, likes, collects } = Object.fromEntries(data)
        await api({ op: 'work-save', title, platform, publishedAt, views, likes, collects })
        reload().catch(() => {})
        say('作品数据已录入。')
      }} /> : null}
  </>
}
