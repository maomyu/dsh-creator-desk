import { watchPresence } from './dom-changes.js'
// 多个插件共享，原样复制。
import React, { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { WorkbenchMark } from './header.jsx'
import { styleWorkbenchQuestions, fitWorkbenchChat } from './question-presentation.js'
import { watchMediaQuestions } from './pick-media.js'

export function WorkbenchComposer({ frame, config }) {
  const [card, setCard] = useState(null)
  useLayoutEffect(() => styleWorkbenchQuestions(frame.current), [frame])
  useLayoutEffect(() => fitWorkbenchChat(frame.current), [frame])
  useLayoutEffect(() => watchMediaQuestions(frame.current), [frame])
  useLayoutEffect(() => {
    const root = frame.current
    if (!root) return
    const update = () => setCard(root.querySelector('[data-composer-card]'))
    return watchPresence(root, '[data-composer-card]', update)
  }, [frame])
  useLayoutEffect(() => {
    if (!card) return
    const editor = card.querySelector('[data-composer-input]')
    if (!editor) return
    card.style.setProperty('--wb-placeholder', JSON.stringify(config.placeholder))
    const attributes = ['data-placeholder', 'aria-label']
    const originals = new Map(attributes.map(key => [key, editor.getAttribute(key)]))
    const update = () => {
      for (const key of attributes) {
        const value = editor.getAttribute(key)
        if (value === config.placeholder) continue
        originals.set(key, value)
        editor.setAttribute(key, config.placeholder)
      }
    }
    update()
    const observer = new MutationObserver(update)
    observer.observe(editor, { attributes: true, attributeFilter: attributes })
    return () => {
      observer.disconnect()
      card.style.removeProperty('--wb-placeholder')
      for (const [key, value] of originals) {
        if (editor.getAttribute(key) !== config.placeholder) continue
        if (value === null) editor.removeAttribute(key)
        else editor.setAttribute(key, value)
      }
    }
  }, [card, config.placeholder])
  if (!card?.isConnected) return null
  return createPortal(<div className="wb-composer-label">
    <WorkbenchMark accent={config.accent} icon={config.icon} />
    <b>{config.agentName}</b>
  </div>, card)
}
