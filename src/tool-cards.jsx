/**
 * 对话里的工作台卡片：DSH 按工具名把工具调用交给插件画（slot `tool.call.toolview`）。
 *
 *   desk_look  op=directions：助手给的 2–3 个画风方向，点一个就用一个，默认第 1 个；
 *              其余操作（记下画风、换方向、确认）是一行回执
 *   desk_origin  已保存原件的状态与原帖链接
 *
 * 卡片读取稿子当前的画风，选择方向后同步更新。
 * 同一篇里后来又给了新方向时，旧卡显示「已换成新一组方向」，不能再点。
 */
import React, { useCallback, useEffect, useState } from 'react'
import { useOpenLink } from './links.js'
import { referenceUrl } from './source-link.js'

const SLOT = 'tool.call.toolview'

function parse(content) {
  const text = (Array.isArray(content) ? content : []).filter((c) => c?.type === 'text').map((c) => c.text).join('')
  try { return JSON.parse(text) } catch { return null }
}

function OriginCard({ props }) {
  const { phase, block } = props
  const openLink = useOpenLink()
  const ready = phase === 'result'
  const result = ready ? parse(block.content) : null
  const op = block.args?.text?.('op') || 'read'
  const url = referenceUrl(result?.url || block.args?.text?.('url'))
  let status = op === 'link' || op === 'obtain' ? '正在核对原件与出处…' : '正在读取原帖…'
  if (ready && !result?.pending) {
    if (result?.available === false && (op === 'obtain' || op === 'link')) status = '请把原视频或原图发到这段对话'
    else if (result?.available && (op === 'obtain' || op === 'link')) status = result.kind === 'images' ? `已保存 ${result.count} 张原图` : `原视频已就绪 · ${result.count} 个镜头`
    else if (!result?.ok && !result?.available) status = '未读取到原帖资料'
    else status = op === 'refresh' ? '原帖链接已更新' : '已读取原帖资料'
  }
  const reason = result?.error?.message || result?.reason
  return (
    <div className="dsh-creator-desk md-tcard">
      <div className="md-tcard-head">
        {!ready || result?.pending ? <span className="md-spin" aria-hidden="true" /> : null}
        <b role="status">{status}</b>
        {reason ? <small>{reason}</small> : null}
      </div>
      {url ? <a className="md-tcard-link" href={url} title={url} onClick={e => { e.preventDefault(); openLink(url) }}>{url.replace(/^https?:\/\/(www\.)?/, '').split('?')[0]}</a> : null}
    </div>
  )
}

function DirectionsCard({ props, api, ownerOf }) {
  const { phase, block } = props
  const sid = props.sessionId || ''
  const args = phase === 'preparing' ? null : (() => { try { return block.args.value('directions') } catch { return null } })()
  const result = phase === 'result' ? parse(block.content) : null
  const [draftId, setDraftId] = useState('')
  const [look, setLook] = useState(null)
  const [busy, setBusy] = useState(false)
  const platform = result?.platform || (() => { try { return block.args?.text?.('platform') || '' } catch { return '' } })()

  // The tool says which draft it worked on (it runs in any conversation); a desk session knows its own.
  useEffect(() => { setDraftId(result?.draftId || ownerOf(sid)?.id || '') }, [sid, ownerOf, result?.draftId])
  const load = useCallback(async () => {
    if (!draftId) return
    try {
      const d = await api({ op: 'draft', id: draftId })
      const p = platform || d.platform
      setLook({ ...(d.looks?.[p] || {}), platform: p })
    } catch {}
  }, [api, draftId, platform])
  useEffect(() => { if (phase === 'result') load() }, [phase, load])
  useEffect(() => {
    const on = (e) => { if (e.detail === draftId) load() }
    window.addEventListener('dsh:media-desk:saved', on)
    return () => window.removeEventListener('dsh:media-desk:saved', on)
  }, [draftId, load])

  const op = (() => { try { return block.args?.text?.('op') || '' } catch { return '' } })()
  if (phase !== 'result') {
    return <div className="dsh-creator-desk md-tcard md-tcard-wait"><span className="md-spin" />{op === 'directions' || !op ? '正在想画风方向…' : '画风…'}</div>
  }
  if (result?.error) return <div className="dsh-creator-desk md-tcard md-tcard-err">{result.error.message || '没有完成。'}</div>
  // Everything but a set of directions is a one-line receipt.
  if (op !== 'directions') {
    const line = op === 'styles' ? `风格库 · ${result?.styles?.length || 0} 个风格`
      : op === 'pick' ? `画风 · 换成「${result?.using || ''}」`
      : op === 'confirm' ? '画风 · 已确认，其余的图按这个出'
      : `画风 · ${result?.look?.from === 'source' ? '跟对标' : result?.look?.from === 'library' ? `风格库「${result?.look?.title || result?.look?.style || ''}」` : '助手定'}`
    return <div className="dsh-creator-desk md-tcard md-tcard-line">{line}</div>
  }
  if (!result?.shown) return <div className="dsh-creator-desk md-tcard md-tcard-err">{result?.error?.message || '没有给出方向。'}</div>
  const dirs = look?.directions || []
  const names = Array.isArray(args) ? args.map((x) => x?.name).filter(Boolean) : result.directions || []
  const current = dirs.length && dirs.map((x) => x.name).join('|') === names.join('|')
  const cur = Number.isInteger(look?.pick) ? look.pick : 0
  const choose = async (i) => {
    if (!current || busy || i === cur || !draftId) return
    setBusy(true)
    try { await api({ op: 'draft-look', id: draftId, platform: look.platform, look: { from: 'auto', pick: i } }); await load(); window.dispatchEvent(new CustomEvent('dsh:media-desk:changed', { detail: draftId })) }
    catch {} finally { setBusy(false) }
  }
  const shown = current ? dirs : (Array.isArray(args) ? args : [])
  return (
    <div className="dsh-creator-desk md-tcard md-dircard" data-stale={current ? undefined : ''}>
      <div className="md-tcard-head"><b>画风 · {shown.length} 个方向</b><small>{current ? '选择这组图的画风' : look ? '已换成新一组方向' : ''}</small></div>
      <div className="mf-dirs" role="radiogroup" aria-label="画风方向">
        {shown.map((d, i) => (
          <button key={i} role="radio" aria-checked={current && i === cur} disabled={!current || busy} className={'mf-dir' + (current && i === cur ? ' mf-on' : '')} onClick={() => choose(i)}>
            <span className="mf-dir-sw" aria-hidden="true">{(Array.isArray(d.colors) && d.colors.length ? d.colors : ['#d8d2cb']).slice(0, 4).map((c, k) => <i key={k} style={{ background: /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#d8d2cb' }} />)}</span>
            <b>{d.name}<em>方向 {i + 1}</em></b>
            {d.why ? <small>{d.why}</small> : null}
            {current && i === cur ? <span className="mf-dir-using">正在用</span> : null}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Register the desk's cards in the conversation. `ownerOf(sessionId)` says which draft a desk
 * session belongs to; outside the desk's sessions DSH's own row is used.
 */
export const LEGACY_CARD_TOOLS = ['desk_look', 'desk_origin']

export function installToolCards(scope, { api, ownerOf, useReceipt }) {
  const DirectionsView = (props) => useReceipt(props) || <DirectionsCard props={props} api={api} ownerOf={ownerOf} />
  const OriginView = (props) => useReceipt(props) || <OriginCard props={props} />
  scope.slots.inject(SLOT, () => {
    scope.slots.register({ name: SLOT, key: 'desk_look' }, DirectionsView)
    scope.slots.register({ name: SLOT, key: 'desk_origin' }, OriginView)
  })
}
