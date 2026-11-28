import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { receiveStudio, studioDigest, studioInput, targetFor } from './studio-delivery.js'
import { kindOf } from './flow.js'
import { filmInput, receiveMovie } from './presented-films.js'
import { sniffMedia, VIDEO_TYPES } from './store/core.js'

// The parent fixes the bytes and reserves the child id before DSH starts it.
async function fingerprint(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat(), header = Buffer.alloc(12)
    if (!info.isFile() || !info.size || info.size > 800 * 1024 * 1024 ||
      (await file.read(header, 0, 12, 0)).bytesRead !== 12 || !VIDEO_TYPES[sniffMedia(header)])
      throw new Error('已有文件不是可交付的成片。')
    const hash = createHash('sha256')
    for await (const chunk of file.createReadStream({ start: 0, autoClose: false })) hash.update(chunk)
    return hash.digest('hex')
  } finally { await file.close() }
}

// Only the reserved child's first completed turn may deliver the file. Later
// messages to the child cannot reuse the parent's one-time assignment.
export function childMovie(events, job) {
  let turn, result
  const calls = new Set(), cards = new Map()
  for (const { type, data, time, seq } of events || []) {
    if (type === 'turn/start') { if (turn !== undefined) return null; turn = data.turn }
    if (turn === undefined || data.turn !== turn) continue
    if (type === 'tool/call' && data.name === 'present') calls.add(data.callId)
    if (type === 'deliverables/presented' && calls.has(data.callId) && data.files?.length === 1 &&
      data.files[0]?.path === job.path) cards.set(data.callId, { time, seq, path: job.path, name: job.name })
    if (type === 'tool/result' && data.message?.role === 'tool' && data.message.isError === false &&
      cards.has(data.message.toolCallId)) result = cards.get(data.message.toolCallId)
    if (type === 'turn/end') return data.reason?.kind === 'completed' ? result || null : null
  }
  return undefined
}

export class VideoDelegations {
  constructor({ desk, host, resolveFile, readChild, report, studio }) {
    Object.assign(this, { desk, host, resolveFile, readChild, report, studio })
    this.field = studio?.field || 'videoDelegations'
    this.settling = new Map()
    this.active = new Set()
  }

  tool(defineTool) {
    return defineTool({
      name: 'desk_delegate_' + (this.studio?.key || 'video'),
      description: this.studio ? `委派${this.studio.label} Agent 将已完成的${this.studio.output}原样交回本稿，保留旧版。省略 file 查询最近任务。` : '委派视频 Agent 接收并交回本稿已有成片。只传已经完成的成片文件或附件 ID，沿用原文件；不要重新生成或另行挂片。省略 file 可查本稿最近一次委派。',
      parameters: { file: { type: 'string', description: '已完成的本机文件路径或附件 ID。' }, ...(this.studio?.key === 'image' && {
        role: { type: 'string', enum: ['cover', 'page', 'inline', 'asset'], description: '封面、图文页、正文配图或分镜。' },
        slot: { type: 'integer', description: '位置，从 0 开始。封面填 0。' },
      }) },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      execute: async (args, exec) => JSON.stringify(await this.dispatch(args, exec)),
    })
  }

  async dispatch(args, exec) {
    const { file } = args, studio = this.studio
    const label = studio?.label || '视频', output = studio?.output || '成片'
    const parent = exec.agent, sessionId = parent?.session?.id
    const id = sessionId && await this.desk.readSessionOwner(sessionId)
    if (!id || !exec.callId || parent.session.header?.origin === 'subagent') throw new Error(`请从这条稿的自媒体主对话发起${label}委派。`)
    const draft = await this.desk.draft(id), platform = draft.platform, kind = kindOf(draft, platform)
    if (draft.kind === 'desk' || draft.sessionId !== sessionId || (!studio && kind.form !== 'video')) throw new Error('请先打开对应的视频稿。')
    if (!file) {
      const last = draft[this.field]?.at(-1)
      return last ? { status: last.status, name: last.name, error: last.error, childId: last.childId } : { status: 'empty' }
    }
    const service = this.host()
    if (!service?.getProvider('spawn')) throw new Error(`当前宿主没有可用的本地${label}子 Agent。`)
    const prefs = studio && (await this.desk.load(state => state.prefs))
    const target = studio ? targetFor(draft, platform, studio, args, prefs) : {}
    const input = (d, preferences) => studio ? studioInput(d, platform, target, preferences) : filmInput(d, platform)
    const source = await this.resolveFile(file)
    const sha256 = studio ? await studioDigest(source.path, studio) : await fingerprint(source.path)
    exec.signal.throwIfAborted()
    const job = { draftId: id, sessionId, platform, way: kind.way, base: input(draft, prefs), sha256, ...target,
      callId: exec.callId, childId: 'session-' + randomUUID(), status: 'pending', startedAt: Date.now(),
      path: source.path, name: source.name || basename(source.path) }
    const receipt = await this.desk.update(state => {
      const d = state.drafts.find(item => item.id === id)
      if (d?.sessionId !== sessionId || d.platform !== platform || input(d, state.prefs) !== job.base)
        throw new Error('原稿已切换，请重新确认交付位置。')
      const jobs = d[this.field] ||= []
      const existing = jobs.find(j => j.sessionId === sessionId && j.callId === exec.callId) ||
        jobs.findLast(j => j.status === 'pending' && j.platform === platform && j.base === job.base && j.sha256 === sha256)
      if (existing) return existing
      this.active.add(job.childId)
      jobs.push(job)
      return job
    }).catch(error => { this.active.delete(job.childId); throw error })
    if (receipt.childId === job.childId) {
      try {
        const activation = await service.startActivation({ provider: 'spawn', parent, childId: job.childId,
          label: `${label}工作台 · 交付已有${output}`, name: (studio?.key || 'video') + '-' + randomUUID().slice(0, 12), delivery: 'parent',
          signal: exec.signal, maxDepth: service.resolveMaxDepth(),
          prompt: [{ type: 'text', text: `你是本稿的${label}交付 Agent。文件已经生成。只调用一次 present，用 files 声明下面这个原始文件为最终${output}，然后结束。不要生成、编辑、复制、改名或调用其他制作工具。文件路径以 JSON 字符串给出：` + JSON.stringify(job.path) }] })
        const complete = () => { this.active.delete(job.childId); return this.settle(job, true) }
        void activation.result.then(complete, complete).catch(this.report)
        if (studio) await this.desk.update(state => {
          const task = state.drafts.find(d => d.id === id)?.[this.field]?.find(j => j.childId === job.childId)
          if (task?.status === 'pending') task.acceptedAt = new Date().toISOString()
        })
      } catch (error) {
        this.active.delete(job.childId)
        await this.fail(job, error.message)
        throw error
      }
    }
    return { draftId: id, childId: receipt.childId, name: receipt.name, status: receipt.status }
  }

  async fail(job, message) {
    await this.desk.update(state => {
      const task = state.drafts.find(d => d.id === job.draftId)?.[this.field]?.find(j => j.childId === job.childId)
      if (task?.status === 'pending') { task.status = 'failed'; task.error = String(message).slice(0, 300) }
    })
  }

  settle(job, finished = false) {
    const prior = this.settling.get(job.childId)
    if (prior) return finished ? prior.then(() => this.settle(job, true)) : prior
    const run = this.readDelivery(job, finished).finally(() => this.settling.delete(job.childId))
    this.settling.set(job.childId, run)
    return run
  }

  async readDelivery(job, finished) {
    const current = await this.desk.draft(job.draftId)
    if (!current?.[this.field]?.some(j => j.childId === job.childId && j.status === 'pending')) return
    const child = await this.readChild(job.childId)
    let receipt
    if (child?.header?.origin === 'subagent' && child.header.parentSession === job.sessionId) {
      receipt = childMovie(child.events,job)
      if (receipt === null) {
        // Native present canonicalizes parent directories; keep the reserved basename
        // and the original no-follow file read and digest checks for adoption.
        let directory
        try { directory = await realpath(dirname(job.path)) }
        catch (error) { if (!['ENOENT','ENOTDIR','ELOOP','EACCES','EPERM'].includes(error.code)) throw error }
        if (directory) {
          const canonical = join(directory,basename(job.path))
          if (canonical !== job.path) {
            receipt = childMovie(child.events,{...job,path:canonical})
            if (receipt) receipt.path = job.path
          }
        }
      }
    }
    if (!receipt) {
      if (finished || receipt === null || (!child?.live && !this.active.has(job.childId))) await this.fail(job, `${this.studio?.label || '视频'} Agent 未成功交付派单时指定的${this.studio?.output || '成片'}。`)
      return
    }
    const delivery = this.studio ? receiveStudio(this.desk, job, this.studio) : receiveMovie(this.desk, job.draftId, job.platform, job.way, {
      ...receipt, sessionId: job.sessionId, startedAt: job.startedAt, job,
    })
    const accepted = await delivery.catch(async error => {
      if (this.studio) { await this.fail(job, error.message); return false }
      if (['ENOENT', 'ELOOP'].includes(error.code)) return false
      throw error
    })
    if (!accepted) await this.fail(job, '交付文件或稿件归属已改变。')
  }

  recover(draft) {
    for (const job of draft[this.field] || []) {
      if (job.status === 'pending' && !this.active.has(job.childId)) void this.settle(job).catch(this.report)
    }
  }
}
