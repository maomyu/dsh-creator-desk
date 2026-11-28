import { watchPresence } from './dom-changes.js'
/**
 * 宿主原生输入框上的 `/` 菜单。
 *
 * 输入框本身是宿主的（[data-composer-card] 里的 Lexical contenteditable），
 * 不重画、不改宿主布局：只监听它的 input / keydown（capture），
 * 选中后把整段字写回原生草稿，菜单用 createPortal 挂在卡片上方。
 *
 * 菜单条目由插件传入（宿主 skills op）：{ name, title, hint }。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { convertSlashCommand, createSlashController } from './composer-slash.js'
import { putInComposer } from '../native-input.js'

const EMPTY = { open: false, index: 0, items: [] }

export function WorkbenchSlash({ frame, ctx, sessionId, items = [], commandItems = [], menu = true }) {
  const [card, setCard] = useState(null)
  const [editor, setEditor] = useState(null)
  const [view, setView] = useState(EMPTY)
  const controller = useRef(null)

  // 和 composer.jsx 一样在 frame 里找原生卡片；宿主换壳时跟着换。
  useEffect(() => {
    const root = frame?.current
    if (!root) return undefined
    const update = () => {
      const nextCard = root.querySelector('[data-composer-card]')
      const nextEditor = nextCard?.querySelector('[data-composer-input]') || null
      setCard((old) => (old === nextCard ? old : nextCard))
      setEditor((old) => (old === nextEditor ? old : nextEditor))
    }
    return watchPresence(root, '[data-composer-card],[data-composer-input]', update)
  }, [frame])

  const inputOf = useCallback(() => {
    try {
      const binding = ctx.get?.('sessions')?.binding?.(sessionId)
      const resolver = ctx.get?.('conversation')?.input
      if (!binding || !resolver) return null
      return resolver.for(binding.ctx) || null
    } catch {
      return null
    }
  }, [ctx, sessionId])

  /** 以宿主草稿为准；读不到才退到 DOM 文字。 */
  const readText = useCallback(() => {
    const input = inputOf()
    try {
      const draft = input?.state?.getSnapshot?.()?.draft
      if (typeof draft === 'string') return draft
    } catch {}
    return editor?.innerText ?? editor?.textContent ?? ''
  }, [editor, inputOf])

  /** 当前主栏挂的是不是这条会话：切走以后补全和清空都不写回去。 */
  const isCurrent = useCallback(() => {
    try {
      const mounted = ctx.get?.('sidebarRight')?.mounted
      if (!mounted?.getSnapshot) return true
      return mounted.getSnapshot() === sessionId
    } catch {
      return true
    }
  }, [ctx, sessionId])

  /**
   * 整段写回，和回填走同一个 putInComposer：
   * 宿主的 setDraft 以 selectEnd 收尾，所以光标在末尾；写完保持聚焦。
   */
  const applyText = useCallback((text) => {
    if (!isCurrent()) return
    const value = String(text ?? '')
    try {
      const result = putInComposer(ctx, sessionId, value, { replace: true, isCurrent })
      if (result !== 'skipped') return
    } catch {}
    const input = inputOf()
    if (input?.setDraft) {
      try {
        input.setDraft(value)
        input.focus?.()
        return
      } catch {}
    }
    if (!editor) return
    editor.textContent = value
    editor.focus()
    try {
      const selection = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(editor)
      range.collapse(false)
      selection?.removeAllRanges?.()
      selection?.addRange?.(range)
    } catch {}
    try { editor.dispatchEvent(new Event('input', { bubbles: true })) } catch {}
  }, [ctx, editor, inputOf, isCurrent, sessionId])

  const send = useCallback(async (text) => {
    const binding = ctx.get?.('sessions')?.binding?.(sessionId)
    if (typeof binding?.session?.prompt !== 'function') throw new Error('会话还没准备好，请稍后再试。')
    const result = await binding.session.prompt([{ type: 'text', text }], 'queue')
    if (result && result.ok === false) throw new Error(result.error?.message || '发送失败，请再试一次。')
  }, [ctx, sessionId])

  const notify = useCallback((level, text) => {
    const input = inputOf()
    try {
      if (input?.notify) {
        input.notify(level, text)
        return
      }
    } catch {}
    try { console.warn('DSH_CREATOR_DESK_SLASH', text) } catch {}
  }, [inputOf])

  useEffect(() => {
    if (!editor) return undefined
    // menu=false：菜单交给宿主的 / 来源，这一层只保留「回车把 /名字 参数 换成一句话」。
    const live = createSlashController({
      items: menu ? items : [],
      applyText,
      send,
      notify,
      onState: (state) => setView(state),
      onCommand: (text) => {
        const hit = convertSlashCommand(text, commandItems)
        if (!hit) return false
        // 先发，成功了再清输入框；失败把原话留着并说原因。
        Promise.resolve()
          .then(() => send(hit.prompt))
          .then(() => applyText(''))
          .catch((error) => notify('error', error?.message || '没能发出去，再试一次。'))
        return true
      },
    })
    controller.current = live
    // capture 比宿主的 input 监听先跑：等宿主把这一下写进草稿再读，免得菜单慢一个字。
    const onInput = () => queueMicrotask(() => { if (controller.current === live) live.sync(readText()) })
    const onKeyDown = (event) => {
      if (!live.keydown(event, readText())) return
      // 菜单打开时的方向键 / Enter / Tab / Escape，以及命令发送，都不交给宿主。
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation?.()
    }
    const onFocus = () => live.sync(readText())
    editor.addEventListener('input', onInput, true)
    editor.addEventListener('keydown', onKeyDown, true)
    editor.addEventListener('focus', onFocus, true)
    live.sync(readText())
    return () => {
      editor.removeEventListener('input', onInput, true)
      editor.removeEventListener('keydown', onKeyDown, true)
      editor.removeEventListener('focus', onFocus, true)
      if (controller.current === live) controller.current = null
      setView(EMPTY)
    }
  }, [editor, items, commandItems, menu, applyText, send, notify, readText])

  if (!card?.isConnected || !view.open || view.items.length === 0) return null
  return createPortal(
    <div className="wb-slash" role="listbox" aria-label="技能" onMouseDown={(event) => event.preventDefault()}>
      {view.items.map((item, index) => (
        <button
          key={item.name}
          type="button"
          role="option"
          aria-selected={index === view.index}
          className={'wb-slash-item' + (index === view.index ? ' is-on' : '')}
          onMouseEnter={() => controller.current?.point(index)}
          onClick={() => controller.current?.choose(index)}
        >
          <b>/{item.name}</b>
          <span><strong>{item.title || item.name}</strong>{item.hint ? <small>{item.hint}</small> : null}</span>
        </button>
      ))}
    </div>,
    card,
  )
}
