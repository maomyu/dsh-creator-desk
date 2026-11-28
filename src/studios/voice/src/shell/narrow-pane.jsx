// 多个插件共享，原样复制。
import React from 'react'

export const WORKBENCH_VIEW = 'dsh:workbench-view'

export function showWorkbenchView(sessionId, view) {
  window.dispatchEvent(new CustomEvent(WORKBENCH_VIEW, { detail: { sessionId, view } }))
}

export function NarrowWorkbenchTabs({ view, onView }) {
  return <div className="wb-narrow-tabs" role="group" aria-label="切换工作台区块">
    <button type="button" aria-pressed={view === 'chat'} onClick={() => onView('chat')}>对话</button>
    <button type="button" aria-pressed={view === 'results'} onClick={() => onView('results')}>成果</button>
  </div>
}
