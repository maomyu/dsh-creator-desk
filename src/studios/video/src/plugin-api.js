/**
 * Host-side API for other plugins: `globalThis.__dshVideoWorkbenchHost`.
 *
 * It is a plain object in the host process, so only code running inside the
 * host can call it; nothing here is reachable through the Remote `request`
 * method. Paths are held to the same rules as the panel: a footage source
 * must be an absolute path to a regular file, a Hypit project must be one the
 * panel's scan of the known roots would find.
 *
 *   const vw = globalThis.__dshVideoWorkbenchHost            // version 5
 *   vw.animationStyles()                                      // sync
 *   await vw.importTalk({ file, title, lines, task })         // → { project, title }
 *   await vw.talkState({ project })
 *   await vw.createHypit({ title, brief, task })              // → { project, name }; task: false skips composer prefill
 *   await vw.hypitState({ project })
 *   await vw.environment()
 *   await vw.latestFilm({ studio, project })
 *   await vw.hypitChat({ project, sessionId, message, parts, clearHandoff }) // → { sessionId, requestId, dispatch }
 *   await vw.hypitChatState({ project, sessionId })            // → { messages, running, question, sessionId }
 *   await vw.hypitChatAnswer({ project, sessionId, answers })
 *   await vw.remakeCheck({ project, run })
 *   await vw.remakeQuote({ project, run })
 *   await vw.remakeBuild({ project, run, quoteId, confirmed: true })
 *   await vw.remakeBuildState({ project, buildId })
 *   await vw.remakeStudio({ project, run, buildId, outputs })
 *   await vw.remakeResult({ project, buildId, output })
 *   await vw.remakeReuse({ project, run, buildId, outputs, targetRun })
 */
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { animationStyles } from './animation-styles.js'
import { handoffProjectName, handoffTask } from './prompt.js'
import { cleanTask } from './plugin-state.js'
import { createProject, detectExecutor, discoverProjects, ensureRoot, findHandoffProject, runHypit } from './store.js'
import { RemakeProduction } from './remake-production.js'
import { createRemakeApi } from './remake-api.js'

export const API_VERSION = 5
export const DOCTOR_TIMEOUT_MS = 8000
const DOCTOR_TTL_MS = 20_000
const TALK_ENV_TTL_MS = 60_000
const MAX_IMPORT_BYTES = 2 * 1024 * 1024 * 1024
const MAX_SCRIPT_LINES = 500
const INSTALL_HINT = '没找到 hypit 执行器。先安装：npm install --global @hypit/hypit --registry=https://registry.npmjs.org'

/** Panel stage keys (write/check/render/review) under the names other plugins use. */
export function hypitStage(counts = {}) {
  if (!counts.source) return 'script'
  if (!counts.run) return 'check'
  if (!counts.result) return 'build'
  return 'film'
}

/** 0..1 from the transcriber's last `{"type":"progress","percent":n}` log line; 0 before the first one. */
export function transcribeProgress(log) {
  const lines = String(log ?? '').split('\n')
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!lines[index].includes('"progress"')) continue
    try {
      const percent = Number(JSON.parse(lines[index]).percent)
      if (Number.isFinite(percent)) return Math.max(0, Math.min(1, percent / 100))
    } catch {}
  }
  return 0
}

function lastLine(text) {
  return String(text ?? '').split(/\r?\n/u).map(line => line.trim())
    .filter(line => line && !/^\(node:|^\(Use `node|^Run with --debug|^Traceback|^File "/u.test(line)).at(-1)?.slice(0, 300) ?? ''
}

/** Read a `hypit doctor` run: has this project selected a Runtime Profile? */
export function runtimeFromDoctor(result, timeoutMs = DOCTOR_TIMEOUT_MS) {
  const output = [result?.stdout, result?.stderr].filter(Boolean).join('\n')
  if (result?.timedOut) return { ready: false, note: `hypit doctor 超过 ${Math.round(timeoutMs / 1000)} 秒没有结束，暂时确认不了 Runtime Profile。` }
  if (/Runtime Profile\s+not selected/u.test(output)) {
    return { ready: false, note: '这个项目还没有选 Runtime Profile。在项目目录里运行 hypit runtime use <profile>（还没有就先 hypit runtime init），选好后才能报价和出片。' }
  }
  const selected = /Runtime Profile\s+\S/u.test(output)
  if (!result?.ok) {
    const detail = lastLine(output)
    return { ready: false, note: (selected ? '已选 Runtime Profile，但 hypit doctor 报了问题' : 'hypit doctor 没有跑通') + (detail ? '：' + detail : '。') }
  }
  if (!selected) return { ready: false, note: 'hypit doctor 的输出里没有 Runtime Profile 一项，确认不了是否已选。' }
  return { ready: true, note: '' }
}

function stem(file) {
  return path.basename(file).replace(/\.[^.]+$/u, '')
}

function scriptLines(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\r?\n/u) : []
  return list.filter(line => typeof line === 'string').map(line => line.trim().slice(0, 1000)).filter(Boolean).slice(0, MAX_SCRIPT_LINES)
}

export function createPluginApi(host, options = {}) {
  const productions = new WeakMap()
  const doctorTimeout = options.doctorTimeout ?? DOCTOR_TIMEOUT_MS
  const findExecutor = options.detectExecutor ?? detectExecutor
  const doctors = new Map()
  let talkEnv = null
  const warn = (...args) => host.ctx?.logger?.warn?.(...args)

  function clips() {
    if (!host.clips) throw new Error('实录剪辑未启用。')
    return host.clips
  }

  /**
   * Where the panel looks: the roots it scanned last (this session, else as
   * remembered on disk). Before its first scan ever, the configured roots,
   * which is what that first scan will use.
   */
  async function rootCandidates() {
    const scanned = host.lastRoots ?? await host.handoffState().roots().catch(() => null)
    return scanned ?? host.roots ?? []
  }

  async function usableRoots() {
    const roots = []
    for (const item of await rootCandidates()) {
      const checked = await ensureRoot(item, { create: false })
      if (checked.ok && !roots.includes(checked.path)) roots.push(checked.path)
    }
    return roots
  }

  /**
   * Re-admit a handoff after restart from known scan roots and host configuration.
   * This resolves the exact project even when the current list is partial.
   */
  async function admit(project) {
    const root = typeof project === 'string' ? project.trim().replace(/(.)\/+$/u, '$1') : ''
    if (!root) return ''
    if (host.allowed.has(root)) return root
    const trustedRoots = [...new Set([...(await rootCandidates()), ...(host.roots || [])])]
    const projectPath = await findHandoffProject(root, trustedRoots)
    if (projectPath) host.allowed.add(projectPath)
    return projectPath
  }

  function doctor(root, executor) {
    const cached = doctors.get(root)
    if (cached && Date.now() - cached.at < DOCTOR_TTL_MS) return cached.value
    const value = (async () => {
      if (!executor?.found || !executor.path) return { ready: false, note: INSTALL_HINT }
      if (executor.error) return { ready: false, note: `hypit 执行器不能用（${executor.error}），确认不了 Runtime Profile。` }
      return runtimeFromDoctor(await runHypit(executor.path, ['doctor'], { cwd: root, timeout: doctorTimeout }), doctorTimeout)
    })()
    if (doctors.size > 50) doctors.clear()
    doctors.set(root, { at: Date.now(), value })
    return value
  }

  let executorMemo = null
  const cachedExecutor = (roots = []) => {
    const key = roots.join('\0')
    if (executorMemo && executorMemo.key === key && Date.now() < executorMemo.until) return executorMemo.value
    const pending = Promise.resolve().then(() => findExecutor(roots)).then(result => {
      const ttl = result?.found && !result?.error ? 600_000 : 15_000
      if (executorMemo?.value === pending) executorMemo.until = Date.now() + ttl
      return result
    })
    executorMemo = { key, until: Date.now() + 15_000, value: pending }
    return pending
  }

  async function talkEnvironment() {
    if (!host.clips) return { ready: false, reason: '实录剪辑未启用（插件配置里缺少存储目录）。' }
    const healthyTtl = talkEnv?.healthy ? 600_000 : TALK_ENV_TTL_MS
    if (!talkEnv || Date.now() - talkEnv.at > healthyTtl) {
      const entry = { at: Date.now(), healthy: false, value: host.clips.environment() }
      talkEnv = entry
      entry.value.then(v => { if (v?.ffmpeg?.ok && v?.asr?.ok) entry.healthy = true }).catch(() => {})
    }
    let env
    try { env = await talkEnv.value } catch { talkEnv = null; return { ready: false, reason: '本机环境检查没有跑完，稍后再试。' } }
    const missing = []
    if (!env?.ffmpeg?.ok) missing.push('没找到 ffmpeg')
    if (!env?.python?.ok) missing.push('Python 里没有 faster-whisper')
    else if (!env?.asr?.ok) missing.push('没有本地识别模型（small 或 base）')
    return missing.length
      ? { ready: false, reason: missing.join('；') + '。打开视频工作台，在视频上方查看缺项并补齐环境。' }
      : { ready: true, reason: '' }
  }

  const api = {
    version: API_VERSION,
    productionFor(desk, model) {
      if (!productions.has(desk)) productions.set(desk, new RemakeProduction(desk, () => this, model))
      return productions.get(desk)
    },
    ...createRemakeApi({
      admit, findExecutor, execute: options.runHypit, openStudio: options.openStudio,
      onDispose: dispose => host.ctx?.effect?.(() => dispose, 'video-workbench: remake Studio sessions'),
    }),

    latestFilm: input => host.latestFilm(input),

    /** Synchronous vertical explainer animation style library (bundled + custom). */
    animationStyles(overrides) {
      return animationStyles({
        ...(options.animationStylesDir ? { bundledDir: options.animationStylesDir } : {}),
        ...(options.customStylesDir ? { customDir: options.customStylesDir } : {}),
        ...overrides,
      })
    },

    /**
     * Import the user's own recording into the footage store, keep the final
     * script on it, and start local ASR transcription.
     */
    async importTalk({ file, title, lines, task, source } = {}) {
      const studio = clips()
      if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('file 需要是视频文件的绝对路径。')
      const info = await stat(file).catch(() => null)
      if (!info) throw new Error('找不到这个视频文件：' + file)
      if (!info.isFile()) throw new Error('file 需要指向一个视频文件，不能是文件夹。')
      if (info.size > MAX_IMPORT_BYTES) throw new Error('请选择不超过 2 GB 的视频')
      const script = scriptLines(lines)
      const name = (typeof title === 'string' ? title.trim() : '') || stem(file)
      const { project } = await studio.store.import({ source: file, owned: true, name }, undefined, {
        ...(script.length ? { script: { title: name.slice(0, 160), lines: script } } : {}),
      })
      await host.handoffState().setSource('clip:' + project.id, source)
      const waiting = cleanTask(task)
      if (waiting) await host.handoffState().setTask('clip:' + project.id, waiting).catch(error => warn('video-workbench: task not saved (%s)', error?.message ?? error))
      try {
        await studio.store.start(
          { op: 'transcribe', projectId: project.id, revision: project.revision, operationId: 'plugin-transcribe-' + randomUUID() },
          (target, jobSignal, log) => studio.store.transcribe(target, jobSignal, log),
        )
      } catch (error) {
        warn('video-workbench: transcription did not start (%s)', error?.message ?? error)
      }
      return { project: project.id, title: project.name }
    },

    async talkState({ project } = {}) {
      const missing = { status: 'missing', progress: null, title: '', sentences: [], versions: 0, error: '' }
      if (!host.clips || typeof project !== 'string' || !project) return missing
      const store = host.clips.store
      const clip = await store.get(project).catch(() => null)
      if (!clip || !Array.isArray(clip.transcript)) return missing
      const job = await store.latestJob(clip.id, 'transcribe').catch(() => null)
      const deleted = new Set(clip.deleted ?? [])
      const sentences = clip.transcript.map((line, index) => ({
        start: line.start,
        end: line.end,
        text: line.text,
        ...(Array.isArray(line.words) ? { words: line.words } : {}),
        deleted: deleted.has(index),
      }))
      const rest = { title: clip.name, sentences, versions: clip.versions?.length ?? 0 }
      if (job?.status === 'running') return { status: 'transcribing', progress: transcribeProgress(job.log), ...rest, error: '' }
      if (sentences.length) return { status: 'ready', progress: 1, ...rest, error: '' }
      const error = !job ? '这条实录还没有逐句文稿。请在视频工作台对话中让助手转写，或导入带内嵌字幕的视频。'
        : job.status === 'cancelled' ? '语音识别已取消。请在视频工作台对话中重新发起转写。'
        : job.status === 'succeeded' ? '识别跑完了，但没有听出任何句子。确认这条视频里有人声。'
        : '识别失败：' + (lastLine(job.error) || '原因未知')
      return { status: 'failed', progress: null, ...rest, error }
    },

    /**
     * What the panel does when it takes a handoff, without the panel: a new
     * project under the first usable root, the brief in notes/brief.md, and a
     * task waiting for the assistant the next time the panel shows the project.
     */
    async createHypit({ title, brief, task, platform, seconds, source } = {}) {
      let root = ''
      for (const item of await rootCandidates()) {
        const checked = await ensureRoot(item)
        if (checked.ok) { root = checked.path; break }
      }
      if (!root) throw new Error('还没有可用的项目根目录。在视频工作台的对话里说「把扫描目录设为…」，填好目录再试。')
      const made = await createProject(root, handoffProjectName(title), typeof brief === 'string' ? brief : '')
      host.allowed.add(made.root)
      await host.handoffState().setSource(made.root, source)
      if (task === false) return { project: made.root, name: made.name }
      const known = (typeof platform === 'string' && platform.trim()) || Number(seconds) > 0
      const waiting = cleanTask(task) || handoffTask(known
        ? { platform: typeof platform === 'string' ? platform.trim().slice(0, 20) : '', seconds: Number(seconds) > 0 ? Math.round(Number(seconds)) : 0 }
        : { spec: '平台、画幅和时长以里面写的为准' })
      await host.handoffState().setTask(made.root, waiting).catch(error => warn('video-workbench: task not saved (%s)', error?.message ?? error))
      return { project: made.root, name: made.name }
    },

    async hypitState({ project } = {}) {
      const root = await admit(project)
      if (!root) throw new Error('这个 Hypit 项目不在视频工作台的项目根目录里，或者已经不存在。')
      const [detail, film, executor] = await Promise.all([
        host.project({ path: root }),
        host.latestFilm({ studio: 'hypit', project: root }).catch(() => null),
        cachedExecutor([root]),
      ])
      const counts = { source: detail.counts?.source ?? 0, run: detail.counts?.run ?? 0, result: detail.counts?.result ?? 0, doc: detail.counts?.doc ?? 0 }
      return {
        stage: hypitStage(counts),
        counts,
        film: Boolean(film),
        executable: { found: executor.found, version: executor.version },
        runtime: await doctor(root, executor),
      }
    },

    /**
     * Talk to the Hypit assistant of a project this API created, the same conversation the
     * video workbench panel shows. `parts` may carry pictures ({ type: 'image', mediaType, data })
     * and captions ({ type: 'text', text }); pictures reach the model as images.
     */
    async hypitChat({ project, sessionId, message, parts, clearHandoff, analysisOnly, from } = {}) {
      const root = await admit(project)
      if (!root) throw new Error('这个 Hypit 项目不在视频工作台的项目根目录里，或者已经不存在。')
      host.allowed.add(root)
      const reply = await host.chat({ path: root, message, parts: Array.isArray(parts) ? parts : [], ...(sessionId && { sessionId }), ...(analysisOnly === true && { analysisOnly: true }), ...(from && { from }) })
      if (clearHandoff === true) await host.handoffState().clearTask(root).catch(error => warn('video-workbench: task not cleared (%s)', error?.message ?? error))
      return reply
    },

    async hypitChatState({ project, sessionId, requestId, runKey } = {}) {
      const root = await admit(project)
      if (!root) throw new Error('这个 Hypit 项目不在视频工作台的项目根目录里，或者已经不存在。')
      host.allowed.add(root)
      return host.chatPoll({ path: root, sessionId, requestId, runKey })
    },

    async hypitChatAnswer({ project, sessionId, answers } = {}) {
      const root = await admit(project)
      if (!root) throw new Error('这个 Hypit 项目不在视频工作台的项目根目录里，或者已经不存在。')
      return host.chatAnswer({ path: root, sessionId, answers })
    },

    async environment() {
      const [talk, roots] = await Promise.all([talkEnvironment(), usableRoots()])
      const projects = []
      for (const root of roots) projects.push(...(await discoverProjects(root)).projects)
      projects.sort((left, right) => (left.updatedAt < right.updatedAt ? 1 : -1))
      const executor = await findExecutor(projects.slice(0, 40).map(item => item.root))
      const hypit = { found: executor.found, version: executor.version, runtimeReady: false, note: '' }
      if (!executor.found) hypit.note = INSTALL_HINT
      else if (!projects.length) hypit.note = 'Runtime Profile 是按项目选的，现在还没有 Hypit 项目可以检查；建好项目后用 hypitState 看。'
      else {
        const runtime = await doctor(projects[0].root, executor)
        hypit.runtimeReady = runtime.ready
        hypit.note = runtime.ready ? '' : `按最近的项目「${projects[0].title}」检查：${runtime.note}`
      }
      return { talk, hypit, roots }
    },
  }
  return api
}
