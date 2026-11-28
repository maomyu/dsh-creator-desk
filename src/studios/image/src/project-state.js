import { randomUUID } from 'node:crypto'
import { legacyCreatorOrigin, sessionProjectOrigin } from './project-origin.js'

export function projectOf(state, session) {
  return session?.projectId ? state.projects?.find(project => project.id === session.projectId) : undefined
}

export function ensureProject(state, session, title) {
  const current = projectOf(state, session)
  if (current) return current
  const project = {
    id: 'image-project-' + randomUUID(), title, origin: sessionProjectOrigin(session), references: [],
    ...(session.source ? { referencePost: session.source } : {}),
    ...(session.chatRef ? { sourceSessionId: session.chatRef } : {}),
  }
  state.projects ||= []
  state.projects.push(project)
  session.projectId = project.id
  return project
}

export function projectGenerations(state, session) {
  const project = projectOf(state, session)
  if (!project) return session?.generations || []
  return state.sessions
    .filter(row => row.projectId === project.id)
    .flatMap(row => row.generations || [])
    .sort((first, last) => first.createdAt - last.createdAt)
}

export function sameProject(state, first, second) {
  if (!first || !second) return false
  return first.id === second.id || Boolean(first.projectId && first.projectId === second.projectId && projectOf(state, first))
}

export function migrateProjects(state) {
  let changed = !Array.isArray(state.projects)
  if (changed) state.projects = []
  for (const session of state.sessions) {
    if (projectOf(state, session) || !(session.generations || []).length) continue
    ensureProject(state, session, session.title || '图片项目')
    changed = true
  }
  for (const project of state.projects) {
    if (project.origin && project.origin.kind !== 'unknown') continue
    const rounds = state.sessions.filter(session => session.projectId === project.id)
      .flatMap(session => session.generations || [])
    const origin = legacyCreatorOrigin(rounds)
    if (origin) {
      project.origin = origin
      changed = true
    }
  }
  return changed
}
