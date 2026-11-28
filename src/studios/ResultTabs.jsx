import React from 'react'

/** A result link can also point to the view that owns it before its contents mount. */
export function resultTarget(root, part) {
  if (!root || !part) return null
  const key = CSS.escape(part)
  return root.querySelector('[data-part="' + key + '"]') || root.querySelector('[data-result-parts~="' + key + '"]')
}

export function revealResult(root, part) {
  const target = resultTarget(root, part)
  if (target?.hasAttribute('data-result-parts')) target.click()
  requestAnimationFrame(() => resultTarget(root, part)?.scrollIntoView({ block: 'nearest' }))
}

export function ResultTabs({ label, items, active, onChange, parts = {}, testPrefix }) {
  return <nav className="rs-view-tabs" aria-label={label}>
    {items.map(([id, text]) => <button key={id} type="button" aria-pressed={id === active}
      data-testid={testPrefix && testPrefix + id} data-result-parts={parts[id] || undefined}
      onClick={() => onChange(id)}>{text}</button>)}
  </nav>
}
