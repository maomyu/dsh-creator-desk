import { LIMITS } from './store.js'
import { splitRoots } from './view.js'
import { checkProject, describeProjects, planProject } from './tool-logic.js'

/**
 * The project read/check/plan commands behind video_remake(op=projects|check|plan).
 * They are plain functions, not agent tools: only the merged video tool is
 * registered, so no hypit_* tool exists on its own.
 */
export function createProjectCommands(configuredRoots = [], { project } = {}) {
  return {
    projects: async args => {
      const requested = splitRoots(args?.roots).slice(0, LIMITS.roots)
      const roots = requested.length ? requested : (configuredRoots.length ? configuredRoots : splitRoots('~/Hypit'))
      return describeProjects(roots)
    },
    check: (args, exec) => checkProject(args, exec, project),
    plan: (args, exec) => planProject(args, exec, project),
  }
}
