import type { ReactNode } from 'react'

export type CanvasTabItem = { key: string; label: string }

/**
 * 画布顶部的一排页签：成稿 / 选题 / 排期 ……
 * 只负责「现在在哪一页」与「点了去哪」，内容和状态都在外面。
 */
export default function CanvasTabs({
  tabs,
  active,
  onChange,
  trailing,
}: {
  tabs: CanvasTabItem[]
  active: string
  onChange: (key: string) => void
  trailing?: ReactNode
}) {
  return (
    <div className="canvas-tabs" role="tablist">
      {tabs.map((t) => {
        const on = t.key === active
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            data-on={on ? '1' : '0'}
            data-testid={`canvas-tab-${t.key}`}
            className="canvas-tab"
            onClick={() => {
              if (!on) onChange(t.key)
            }}
          >
            {t.label}
          </button>
        )
      })}
      <span className="tabs-grow" />
      {trailing}
    </div>
  )
}
