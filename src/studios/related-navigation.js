// Only a workbench-menu click follows an editorial source. Direct DSH entries still resume independently.
const destinations = new Map()
const openers = new Map()
let previous = null
let sequence = 0

export function registerRelatedStudio(panel, open) {
  destinations.set(panel, open)
  return () => { if (destinations.get(panel) === open) destinations.delete(panel) }
}

export function registerStudioOpener(panel, open) {
  openers.set(panel, open)
  return () => { if (openers.get(panel) === open) openers.delete(panel) }
}

export function relatedConversation(rows, source) {
  const candidates = rows.filter(row => !row.archived && !row.archivedAt && !row.legacy && !row.missing && row.source?.kind === 'creator' && row.source.id === source.id)
  const exact = source.sessionId && candidates.find(row => row.source.sessionId === source.sessionId)
  return exact || candidates.find(row => !row.source.sessionId) || candidates[0]
}

export async function switchRelatedStudio(panel, source, fallback, from) {
  const request = ++sequence
  const current = () => request === sequence && (!from?.active || from.active())
  const inherited = previous && from && previous.panel === from.panel && previous.sessionId === from.sessionId ? previous.source : null
  previous = null
  const openDirect = async () => {
    const direct = openers.get(panel)
    if (direct && await direct(current)) return
    if (request === sequence && current()) return fallback(panel)
  }
  if (source?.kind !== 'creator' || !source.id) return openDirect()
  const origin = { ...source, sessionId: source.sessionId || (inherited?.id === source.id ? inherited.sessionId : undefined) }
  const open = destinations.get(panel)
  const sessionId = open && await open(origin, current)
  if (request !== sequence) return
  if (sessionId) previous = { panel, sessionId, source: origin }
  else if (current()) return openDirect()
}
