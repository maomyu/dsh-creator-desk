export function sessionActivityAt(session) {
  const latest = session.generations?.at(-1)
  return Math.max(
    session.activityAt || 0,
    latest?.createdAt || 0,
    // Older state used the restart time as the completion time of interrupted rounds.
    latest?.status === 'uncertain' ? 0 : latest?.completedAt || 0,
  )
}

export function compareRecentConversations(a, b) {
  return sessionActivityAt(b) - sessionActivityAt(a)
    || (a.createdAt || 0) - (b.createdAt || 0)
    || String(a.id).localeCompare(String(b.id))
}
