// A streamed token or a canvas repaint usually does not replace any of the native chat slots.
export function changesNodes(records, selector) {
  for (const record of records) {
    for (const nodes of [record.addedNodes, record.removedNodes]) {
      for (const node of nodes) {
        if (node.nodeType === 1 && (node.matches(selector) || (node.childElementCount !== 0 && node.querySelector(selector)))) return true
      }
    }
  }
  return false
}

export function watchPresence(root, selector, update) {
  const observer = new MutationObserver(records => {
    if (changesNodes(records, selector)) update()
  })
  observer.observe(root, { childList: true, subtree: true })
  update()
  return () => observer.disconnect()
}

// A newly mounted question can arrive as part of a complete conversation. Later host
// mutations only affect their enclosing question, including changed option text.
export function watchSections(root, selector, update, attributes) {
  const observer = new MutationObserver(records => {
    const sections = new Set()
    for (const record of records) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement
      const section = target?.closest(selector)
      if (section) sections.add(section)
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue
        if (node.matches(selector)) sections.add(node)
        else for (const nested of node.querySelectorAll(selector)) sections.add(nested)
      }
    }
    for (const section of sections) if (root.contains(section)) update(section)
  })
  observer.observe(root, {childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:attributes})
  for (const section of root.querySelectorAll(selector)) update(section)
  return () => observer.disconnect()
}

// A transcript can contain many receipts that link to the same mounted result.
const canvasListeners = new Set()
let canvasObserver, canvasQueued = false
function flushCanvasTargets() {
  canvasQueued = false
  for (const listener of canvasListeners) listener()
}
export function watchCanvasTargets(check) {
  if (!canvasObserver) {
    const selector = '[data-wb-object],[data-final-preview],[data-part],[data-result-parts],.wb-project-history'
    canvasObserver = new MutationObserver(records => {
      let relevant = false
      for (const record of records) {
        if (record.type === 'attributes') { relevant = true; break }
      }
      if (!relevant && !changesNodes(records, selector)) return
      if (!canvasQueued) {
        canvasQueued = true
        queueMicrotask(flushCanvasTargets)
      }
    })
    canvasObserver.observe(document.documentElement, {subtree:true, childList:true, attributes:true,
      attributeFilter:['data-wb-object','data-final-preview','data-part','data-result-parts']})
  }
  canvasListeners.add(check)
  check()
  return () => {
    canvasListeners.delete(check)
    if (!canvasListeners.size) { canvasObserver.disconnect(); canvasObserver = undefined }
  }
}
