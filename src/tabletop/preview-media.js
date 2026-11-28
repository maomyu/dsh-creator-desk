// Chromium can continue downloading a paused media element after React removes it.
// Those downloads share the loopback HTTP/1.1 connection pool with conversation navigation.
export function watchPreviewMedia(canvas) {
  if (!canvas) return
  const selector = 'audio[src],video[src]'
  const removedPlayers = records => {
    const players = new Set()
    for (const {removedNodes} of records) for (const node of removedNodes) {
      if (node.isConnected || !node.matches) continue
      if (node.matches(selector)) players.add(node)
      else for (const player of node.querySelectorAll(selector)) players.add(player)
    }
    return players
  }
  const releaseDetached = players => {
    for (const player of players) {
      if (player.isConnected || !player.hasAttribute('src')) continue
      player.pause()
      player.removeAttribute('src')
      player.load()
    }
  }
  const changes = new MutationObserver(records => releaseDetached(removedPlayers(records)))
  changes.observe(canvas, {subtree:true, childList:true})
  return () => {
    const players = removedPlayers(changes.takeRecords())
    for (const player of canvas.querySelectorAll(selector)) players.add(player)
    changes.disconnect()
    // The enclosing table's layout cleanup can run before React detaches the DOM.
    queueMicrotask(() => releaseDetached(players))
  }
}
