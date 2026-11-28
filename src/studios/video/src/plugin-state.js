/**
 * What the host-side plugin API has to remember across a restart:
 *
 * - `roots`: the project roots the panel scanned last (in the panel's order),
 *   so a project created for another plugin lands where the panel will find
 *   it; `null` until the panel has scanned once;
 * - `tasks`: one task per target (a Hypit project root or `clip:<id>`), waiting
 *   to be put into the assistant's input the next time the panel shows it.
 *
 * File: <data dir>/plugin-handoff.json, mode 600.
 */
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const TASK_MAX = 2000
const MAX_TASKS = 40
const MAX_ROOTS = 12
const SKIP = Symbol('skip')

export function stateFile(base = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  return join(base, 'hypit-workbench', 'plugin-handoff.json')
}

export function cleanTask(value) {
  return typeof value === 'string' ? value.trim().slice(0, TASK_MAX) : ''
}

function projectSource(value) {
  if (value?.kind === 'standalone') return { kind: 'standalone' }
  if (!['creator', 'dsh'].includes(value?.kind) || typeof value.id !== 'string' || !value.id) return null
  return { kind: value.kind, id: value.id, title: typeof value.title === 'string' ? value.title : '',
    ...(typeof value.sessionId === 'string' && value.sessionId && { sessionId: value.sessionId }) }
}

function cleanRoots(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim()))].slice(0, MAX_ROOTS)
}

export class PluginState {
  constructor(file = stateFile()) {
    this.file = file
    this.data = { roots: null, tasks: {}, sources: {} }
    this.loaded = null
    this.queue = Promise.resolve()
  }

  load() {
    this.loaded ??= (async () => {
      try {
        const raw = JSON.parse(await readFile(this.file, 'utf8'))
        if (Array.isArray(raw?.roots)) this.data.roots = cleanRoots(raw.roots)
        for (const [key, entry] of Object.entries(raw?.tasks ?? {})) {
          const text = cleanTask(entry?.text)
          if (text) this.data.tasks[key] = { text, at: Number(entry.at) || Date.now() }
        }
        this.data.sources = Object.fromEntries(Object.entries(raw?.sources ?? {})
          .map(([key, value]) => [key, projectSource(value)]).filter(([, value]) => value))
      } catch {}
    })()
    return this.loaded
  }

  async roots() {
    await this.queue
    await this.load()
    return this.data.roots ? [...this.data.roots] : null
  }

  async sources() {
    await this.queue
    await this.load()
    return { ...this.data.sources }
  }

  setSource(key, value) {
    const source = projectSource(value)
    if (!source) return Promise.resolve()
    return this.write(() => { this.data.sources[key] = source })
  }

  /** Remember the roots the panel just scanned; no write when nothing changed. */
  setRoots(list) {
    const next = cleanRoots(list)
    return this.write(() => {
      if (this.data.roots && next.join('\n') === this.data.roots.join('\n')) return SKIP
      this.data.roots = next
      return undefined
    })
  }

  /** One waiting task per target; a newer one replaces it. Empty text removes it. */
  setTask(key, text) {
    const clean = cleanTask(text)
    return this.write(() => {
      if (!clean) {
        if (!(key in this.data.tasks)) return SKIP
        delete this.data.tasks[key]
        return undefined
      }
      this.data.tasks[key] = { text: clean, at: Date.now() }
      const keys = Object.keys(this.data.tasks).sort((a, b) => this.data.tasks[b].at - this.data.tasks[a].at)
      for (const stale of keys.slice(MAX_TASKS)) delete this.data.tasks[stale]
      return undefined
    })
  }

  /** The task waiting for a target ('' when none). */
  async task(key) {
    await this.queue
    await this.load()
    return this.data.tasks[key]?.text ?? ''
  }

  /** The panel has put the task into the assistant's input: forget it. */
  clearTask(key) {
    return this.setTask(key, '')
  }

  write(mutate) {
    const run = this.queue.then(async () => {
      await this.load()
      if (mutate() === SKIP) return
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 })
      const temporary = `${this.file}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, JSON.stringify({ version: 1, ...this.data }, null, 2), { mode: 0o600, flag: 'wx' })
        await rename(temporary, this.file)
        await chmod(this.file, 0o600)
      } finally {
        await rm(temporary, { force: true })
      }
    })
    this.queue = run.catch(() => {})
    return run
  }
}
