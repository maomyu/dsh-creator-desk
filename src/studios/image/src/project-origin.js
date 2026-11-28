const creatorReference = /^(draft-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/(?:cover|page|inline|asset)\/\d+$/u
const nativeSessionReference = /^session-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu

export function generationSourceSessionId(generation) {
  const origin = generation?.origin
  return origin?.sourceSessionId || (origin?.kind === 'chat' && nativeSessionReference.test(origin.ref) ? origin.ref : '')
}

export function legacyCreatorOrigin(rounds = []) {
  let id
  for (const { origin } of rounds) {
    const draftId = origin?.kind === 'chat' && origin.label === '自媒体工作台' && creatorReference.exec(origin.ref)?.[1]
    if (!draftId || (id && id !== draftId)) return
    id = draftId
  }
  if (id) return { kind: 'creator', id }
}

export function sessionProjectOrigin(session) {
  if (session.projectOrigin && session.projectOrigin.kind !== 'unknown') return session.projectOrigin
  const external = session.external
  if (external?.caller === '自媒体工作台' && external.projectId) {
    return { kind: 'creator', id: external.projectId, title: session.title }
  }
  // Older sessions do not have projectOrigin. Their panel-generated rounds
  // still establish standalone provenance when no external binding exists.
  const rounds = session.generations || []
  const creator = legacyCreatorOrigin(rounds)
  if (creator) return creator
  if (!external && !session.chatRef && rounds.length && rounds.every(row => row.origin?.kind === 'panel')) {
    return { kind: 'standalone' }
  }
  return { kind: 'unknown' }
}

