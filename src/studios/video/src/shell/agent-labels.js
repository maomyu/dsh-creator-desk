/** Which node indexes need the agent label: first text reply after each user, once. */
export function labelTargets(nodes) {
  const targets = []
  let awaiting = false
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]
    if (!node) continue
    if (node.kind === 'user') { awaiting = true; continue }
    if (!awaiting) continue
    if (node.kind !== 'assistant-step' || !node.hasText) continue
    awaiting = false
    if (!node.labeled) targets.push(i)
  }
  return targets
}



/** Whether the label at index sits before any visible chat item (a reply to a hidden opening prompt): it is the first thing in the chat. */
export function labelLeads(visibleKinds, index) {
  return !visibleKinds.slice(0, index).some(Boolean)
}
