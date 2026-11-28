const attr = (value) => String(value ?? '').replace(/["\\]/g, '\\$&')
const finalParts = new Set(['body', 'copy', 'pages', 'pictures', 'film', 'player', 'video'])

export function canvasPartOf(part) {
  return finalParts.has(part) ? 'body' : ''
}

export function findCanvasTarget(root, id, part) {
  if (!root?.querySelector || !id || !canvasPartOf(part)) return null
  const scope = root.querySelector('[data-wb-object="' + attr(id) + '"]')
  return scope?.querySelector('[data-final-preview]') || null
}

export function scrollCanvasPart(preview, part) {
  const pane = preview?.querySelector('.stage-preview-doc')
  if (!pane) return
  const selector = ['film', 'video', 'player'].includes(part) ? '.stage-preview-film'
    : ['pages', 'pictures'].includes(part) ? '.stage-preview-gallery' : '.stage-preview-copy, .stage-preview-article'
  const target = pane.querySelector(selector)
  pane.scrollTop = target ? pane.scrollTop + target.getBoundingClientRect().top - pane.getBoundingClientRect().top : 0
}
