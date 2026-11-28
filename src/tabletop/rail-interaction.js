// The buttons and pegs stay still. Only the paper is animated, so a moving card
// cannot move the pointer onto another conversation or interrupt native focus.
export function bindRail(rail) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const swings = new Map()
  let held, previousX, brushed, dragged = false

  function settle(card, angle) {
    const sheet = card?.querySelector('.rt-slip')
    if (!sheet || motion.matches || !sheet.animate) return
    swings.get(sheet)?.cancel()
    const animation = sheet.animate([
      { rotate: '0deg' },
      { rotate: angle + 'deg', offset: .23 },
      { rotate: -angle * .28 + 'deg', offset: .59 },
      { rotate: '0deg' },
    ], { duration: 360, easing: 'ease-out' })
    swings.set(sheet, animation)
    animation.onfinish = () => { if (swings.get(sheet) === animation) swings.delete(sheet) }
  }

  function stopSwings() {
    for (const a of swings.values()) a.cancel()
    swings.clear()
  }
  function press(e) {
    dragged = false
    if (e.button !== 0 || e.pointerType !== 'mouse' || !e.target.closest('.rt-line') || rail.scrollWidth <= rail.clientWidth) return
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, scroll: rail.scrollLeft }
  }
  function move(e) {
    if (e.pointerType !== 'mouse') return
    const dx = e.clientX - (previousX ?? e.clientX - e.movementX)
    previousX = e.clientX
    if (held?.id === e.pointerId && e.buttons === 1) {
      const distance = e.clientX - held.x
      if (!dragged) {
        if (Math.abs(distance) < 7 || Math.abs(distance) < Math.abs(e.clientY - held.y)) return
        dragged = true
        rail.setPointerCapture(e.pointerId)
        rail.dataset.dragging = ''
      }
      rail.scrollLeft = held.scroll - distance
      return
    }
    const card = e.target.closest('button.rt-card:enabled')
    if (!e.buttons && card && card !== brushed && Math.abs(dx) >= 1) {
      settle(card, -Math.sign(dx) * Math.min(3.6, 1.4 + Math.abs(dx) * .075))
      brushed = card
    } else if (!card) brushed = null
  }
  function release() {
    held = null
    delete rail.dataset.dragging
  }
  function leave() {
    previousX = undefined
    brushed = null
    if (!dragged) release()
  }
  function click(e) {
    if (dragged && e.detail > 0) { e.preventDefault(); e.stopPropagation() }
  }
  function key(e) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !e.target.matches('button.rt-card')) return
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    const next = step < 0 ? e.target.previousElementSibling : e.target.nextElementSibling
    if (!next || next.disabled) return
    next.focus()
    settle(next, step * 2.5)
  }
  const events = { pointerdown: press, pointermove: move, pointerup: release, pointercancel: release,
    lostpointercapture: release, pointerleave: leave, keydown: key }
  for (const [type, fn] of Object.entries(events)) rail.addEventListener(type, fn)
  rail.addEventListener('click', click, true)
  motion.addEventListener('change', stopSwings)
  return () => {
    for (const [type, fn] of Object.entries(events)) rail.removeEventListener(type, fn)
    rail.removeEventListener('click', click, true)
    motion.removeEventListener('change', stopSwings)
    release()
    stopSwings()
  }
}
