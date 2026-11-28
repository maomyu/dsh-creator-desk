import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
const need = (ok, code, message) => { if (!ok) throw Object.assign(new Error(message), {code}) }

const shotOutput = (index) => `shot${String(index + 1).padStart(2, '0')}`
const generated = (shot) => shot.source === 'image' || shot.source === 'video'
const BuildActive = new Set(['queued', 'running', 'unknown'])
const commands = new Set(['check', 'quote', 'build', 'studio', 'accept', 'revise'])

/**
 * 复刻制作只依赖自媒体工作台交出来的窄门面：`draft(id)` 读稿，`remake.*` 受控写入。
 * 旧版自媒体工作台没有 `remake`，直接解引用只会抛 TypeError；这里换成用户读得懂的一句话。
 */
export const DESK_UPDATE_MESSAGE = '自媒体工作台需要更新到支持受控写入的版本。请到 DSH Deck 更新「自媒体工作台」后再试。'

function controlledDesk(desk) {
  if (!desk || typeof desk.draft !== 'function' || !desk.remake || typeof desk.remake !== 'object') {
    throw Object.assign(new Error(DESK_UPDATE_MESSAGE), { code: 'DESK_UPDATE_REQUIRED' })
  }
  return desk
}

function readMedia(raw, shots) {
  const records = Array.isArray(raw) ? raw : []
  const seen = new Set()
  for (const record of records) {
    const { shot, output } = record || {}
    const names = ['image', 'video', 'media'].map(kind => `${shotOutput(shot)}.${kind}`)
    need(Number.isInteger(shot) && shots[shot] && (generated(shots[shot]) || shots[shot].source === 'upload') && !seen.has(shot) && names.includes(output),
      'BAD_MEDIA_OUTPUT', '执行清单的镜头素材编号不对应，请让 Hypit 修正。')
    seen.add(shot)
  }
  need(shots.every((shot, i) => !generated(shot) || seen.has(i)), 'MISSING_MEDIA_OUTPUT', '生成素材缺少可复用的公用输出，请让 Hypit 修正。')
  return records.map(({ shot, output }) => ({ shot, output }))
}

export class RemakeProduction {
  constructor(desk, video, model) {
    this.model = model
    // 只用 draft(id) 和 remake.*：自媒体工作台可以用一个小对象交过来，不必交出整个 DeskStore。
    this.desk = controlledDesk(desk)
    this.video = video
    this.pending = new Map()
  }

  publicProduction(draft, platform) {
    const job = draft.remake?.[platform]
    const current = job?.production
    if (!current || current.inputKey !== this.model.remakeInputKey(draft, platform)) {
      if (current?.stage === 'building') {
        return { stage: 'building', build: current.build, error: '素材有更新。本次构建仍在进行，结束后可为当前定稿重新准备制作。' }
      }
      return { stage: 'idle', changedShot: job?.changedShot, ...(current && { error: '分镜或素材有更新，请为当前版本重新准备制作。' }) }
    }
    const { stage, requestId, hypitSessionId, error, run, check, quote, build, results, reviewed, accepted, changedShot, changedShots, reuseCount } = current
    // Evidence the desk and the user can check after a single-shot revision: the per-shot
    // material keys the decision was made on, the previous outputs this version planned to
    // keep, the manifest the video workbench wrote back, and the outputs it confirmed as
    // reused. All of it is read from the stored production, never recomputed here.
    const reuse = Array.isArray(current.reuse) ? current.reuse : []
    const reused = Array.isArray(current.reused) ? current.reused : []
    const media = Array.isArray(current.media) ? current.media : []
    const materialKeys = Array.isArray(current.materialKeys) ? current.materialKeys : []
    return { stage, error, run, check, quote, build, results, reviewed, accepted, changedShot, changedShots, reuseCount, reuse, reused, media, materialKeys,
      ...(requestId && { requestId }), ...(hypitSessionId && { hypitSessionId }) }
  }

  get supported() { return typeof this.video()?.remakeCheck === 'function' }

  /** A publishing title is not a new render. Recover old snapshots only when
   * every render input still matches the recorded hash using its saved brief. */
  async withRenderTitle(draft, platform) {
    const job = draft.remake?.[platform]
    const p = job?.production
    if (!p || typeof p.renderTitle === 'string') return draft
    let title
    try {
      const brief = await this.model.readProjectText(job.project, `${p.folder}/BRIEF.md`)
      title = brief.match(/^# ([^\r\n]+)\r?\n/)?.[1]
    } catch { return draft }
    if (!title || this.model.remakeInputKey(draft, platform, title) !== p.inputKey) return draft
    return this.desk.remake.update(s => {
      const current = s.drafts.find(d => d.id === draft.id)
      const production = current?.remake?.[platform]?.production
      if (production?.requestId === p.requestId && production.inputKey === p.inputKey &&
          this.model.remakeInputKey(current, platform, title) === p.inputKey) production.renderTitle = title
      return current || draft
    })
  }

  async exclusive(id, platform, work) {
    const key = `${id}:${platform}`
    need(!this.pending.has(key), 'BUSY', '这篇稿件正在处理上一步，请稍等。')
    this.pending.set(key, true)
    try { return await work() } finally { this.pending.delete(key) }
  }

  async update(id, platform, requestId, change, { requireCurrent = true } = {}) {
    return this.desk.remake.update(s => {
      const draft = s.drafts.find(x => x.id === id)
      const job = draft?.remake?.[platform]
      const current = job?.production
      need(current?.requestId === requestId && (!requireCurrent || current.inputKey === this.model.remakeInputKey(draft, platform)), 'REMAKE_CHANGED', '分镜或素材已更新，请为当前版本重新准备制作。')
      return change(current, job, draft)
    })
  }

  async prepare(id, platform) {
    return this.exclusive(id, platform, async () => {
      const draft = await this.withRenderTitle(await this.desk.draft(id), platform)
      const job = draft.remake?.[platform]
      const ref = draft.refs?.[platform]
      const plan = draft.plans?.[platform]
      let inputKey = this.model.remakeInputKey(draft, platform)
      need(job?.workflow && job.analysis?.ready && job.referenceKey === this.model.referenceKey(ref), 'NO_REMAKE_ANALYSIS', '先完成当前原片的分析和时间线，再定稿制作。')
      need(inputKey, 'NOT_FINAL', '先把复刻方案定稿。')
      if (job.production?.inputKey === inputKey && !(job.production.stage === 'failed' && !job.production.run)) {
        return { project: job.project, production: this.publicProduction(draft, platform) }
      }
      need(job.production?.stage !== 'building', 'BUILD_RUNNING', '这一版还在制作，等结束后再准备新版。')
      const renderTitle = draft.title
      inputKey = this.model.remakeInputKey(draft, platform, renderTitle)
      const requestId = randomUUID()
      const folder = `productions/remake/${requestId}`
      const expectedRun = `${folder}/render.svrun`
      const manifest = `${folder}/workbench.json`
      const assets = []
      await mkdir(join(job.project, folder), { recursive: true })
      await mkdir(join(job.project, 'assets/remake'), { recursive: true })
      for (const item of this.model.remakeAssets(draft, platform)) {
        const path = `assets/remake/${basename(item.file || item.path)}`
        await copyFile(item.path, join(job.project, path), constants.COPYFILE_EXCL).catch(error => {
          if (error.code !== 'EEXIST') throw error
        })
        assets.push({ ...item, path })
      }
      const brief = this.model.hypitBrief({ title: draft.title, platform: this.model.PLATFORMS[platform], seconds: plan.seconds || ref.duration, plan,
        look: draft.looks?.[platform], origin: this.model.originOf(draft), uploads: assets,
        reference: { file: `原片${ref.video.match(/\.[a-z0-9]+$/i)?.[0] || '.mp4'}`, duration: ref.duration, shots: ref.shots } })
      const context = [brief, '', `原片分析：${job.analysisFiles.analysis}`, `镜头时间线：${job.analysisFiles.timeline}`, `创意方案：${job.analysisFiles.treatment}`]
      if (job.brief) context.push('', '## 本次用户要求', job.brief)
      const { key } = this.model.kindOf(draft, platform)
      const saved = draft.versions[key]?.[draft.current[key]]
      if (saved?.scriptEdited) context.push('', '## 用户已保存的最新旁白', saved.body.title,
        ...saved.body.shots.map(shot => shot.line).filter(Boolean))
      // Narration and backing track the user chose (the voice workbench's file, or their own): copied
      // into the project so the Run refers to project-relative paths, and named in the brief.
      const sound = []
      for (const item of this.model.remakeAudio(draft, platform)) {
        await mkdir(join(job.project, 'assets/audio'), { recursive: true })
        const path = `assets/audio/${item.role}-${basename(item.file)}`
        await copyFile(item.file, join(job.project, path)).catch(error => { throw Object.assign(new Error(`${item.role === 'narration' ? '旁白' : '伴奏'}文件读不到了：${item.file}`), { code: 'AUDIO_MISSING', cause: error }) })
        sound.push(item.role === 'narration'
          ? `旁白：${path}（${item.label || '已配好'}，${item.seconds ? item.seconds + ' 秒' : '时长见文件'}）。整片用这条旁白，镜头时长跟着它的句子走；不要另外生成配音。`
          : `伴奏：${path}（${item.label || '用户提供'}）。压在旁白下面，结尾淡出。`)
      }
      const voiceless = draft.remake?.[platform]?.audio || {}
      if (voiceless.noNarration) sound.push('旁白：不要旁白，只用字幕。')
      if (voiceless.noBgm) sound.push('伴奏：成片里不放音乐（发布时在平台里选）。')
      if (sound.length) context.push('', '## 声音', ...sound)
      const previous = job.accepted
      const currentKeys = this.model.materialKeys(draft, platform)
      const reuse = (previous?.media || []).filter(({ shot }) => currentKeys[shot] && currentKeys[shot] === previous.materialKeys?.[shot])
      // Say "this round changes one shot" only when the stored material keys agree with the last
      // accepted render: a stale changedShot from an earlier revise must not hide other edits.
      const keyChanges = previous?.materialKeys
        ? currentKeys.map((key, shot) => key && key !== previous.materialKeys[shot] ? shot : -1).filter(shot => shot >= 0)
        : []
      const changedShots = [...new Set([...keyChanges, ...(Number.isInteger(job.changedShot) ? [job.changedShot] : [])])].sort((a, b) => a - b)
      const changedShot = changedShots.length === 1 ? changedShots[0] : undefined
      if (previous && Number.isInteger(changedShot)) {
        context.push('', `此轮只改第 ${changedShot + 1} 镜。原版 Run 在 ${previous.run}。其它镜头保持原来的编排和素材。`,
          `可以复用的素材输出：${reuse.map(item => item.output).join('、') || '原项目中的本地素材'}。`)
      }
      await writeFile(join(job.project, folder, 'BRIEF.md'), context.join('\n') + '\n', { flag: 'wx' })
      const production = { stage: 'preparing', requestId, inputKey, renderTitle, folder, manifest, expectedRun, materialKeys: currentKeys, reuse,
        fromBuild: previous?.buildId, changedShot, changedShots, at: new Date().toISOString() }
      await this.desk.remake.update(s => {
        const d = s.drafts.find(x => x.id === id)
        need(d?.remake?.[platform]?.requestId === job.requestId && this.model.remakeInputKey(d, platform, renderTitle) === inputKey, 'REMAKE_CHANGED', '分镜或素材已更新，请重试。')
        d.remake[platform].production = production
      })
      const names = plan.shots.map((shot, i) => generated(shot) ? `${i + 1}→${shotOutput(i)}.${shot.source}` : '').filter(Boolean).join(', ')
      const message = [
        `以 ${folder}/BRIEF.md 和其中链接的原片分析、时间线及创意方案为准，在原项目中制作这一次定稿。`,
        '按 Hypit 技能先查当前安装版本的素材、Script、时间轴、字幕、音频和合成组件，再根据目标做 Treatment 和可编辑的 Source/Run。',
        '方案中有软件录屏演示时，读取 dshdesk-video-build 的「实录剪辑」及其本地工具，用编译的镜头和字幕时间编排真实素材。',
        '原片仅是证据，画声不能成为新片素材；本地素材用 BRIEF 里列出的项目相对路径。字幕、镜头节奏、声音安排遵循定稿。帧级时长按目标画幅和帧率落在可运行的边界。',
        `把本版 Author、可选 Recipe、TREATMENT.md 与 Run 写入 ${folder}/，将 Run 保存为 ${expectedRun}，可播放的主输出命名 final.video。保留之前的 Run 以及其相对依赖。`,
        ...(Number.isInteger(changedShot) ? [`沿用 ${previous.run} 的其余镜头和原有素材，仅改第 ${changedShot + 1} 镜。为本版保存新的文件，不覆盖上版。`] : []),
        `每个生成镜头都要暴露稳定的素材输出供以后复用，约定前缀和常用后缀为：${names || '没有生成镜头'}。按组件实际公开的 .image、.video 或 .media 后缀，镜头序号和修订前一致。`,
        `最后写 ${manifest}，JSON 格式为 {"requestId":"${requestId}","run":"${expectedRun}","media":[{"shot":0,"output":"shot01.image"}]}。media 用实际提供的输出，shot 从 0 起；没有可复用输出时为空数组。`,
        '这一步只编写本地项目文件；可以运行 hypit check 或 hypit plan 验证。配置或费率不可用也要先写回可核对的本地清单，并简述具体缺项。用户决定在来源对话里处理。不要停下来等待回答，不开启新的远程通道，不执行 build，也不生成素材。后续由工作台独立检查并收集报价确认。',
      ].join('\n')
      try {
        const worker = await this.video().hypitChat({ project: job.project, message, clearHandoff: true, from: 'creator' })
        if (worker?.sessionId) await this.update(id, platform, requestId, p => {
          p.hypitSessionId = worker.sessionId
          if (worker.requestId) p.hypitRequestId = worker.requestId
          if (worker.dispatch) p.hypitDispatch = worker.dispatch
        })
      } catch (error) {
        await this.update(id, platform, requestId, p => { p.stage = 'failed'; p.error = error.message })
        throw error
      }
      await this.desk.remake.noteVideo(id, { platform, way: 'clone', studio: 'hypit', project: job.project, title: draft.title, production: true })
      return { project: job.project, production: this.publicProduction(await this.desk.draft(id), platform) }
    })
  }

  async state(draft, platform, chat) {
    draft = await this.withRenderTitle(draft, platform)
    const job = draft.remake?.[platform]
    const p = job?.production
    if (!p || this.pending.has(`${draft.id}:${platform}`)) return this.publicProduction(draft, platform)
    if (p.stage !== 'building' && p.inputKey !== this.model.remakeInputKey(draft, platform)) return this.publicProduction(draft, platform)
    if (p.stage === 'preparing' && chat?.running) {
      return { ...this.publicProduction(draft, platform), waiting: true, resumable: false }
    }
    if (p.stage === 'preparing' && chat && !chat.running) {
      return this.exclusive(draft.id, platform, async () => {
        try {
          const data = await this.model.readProjectJson(job.project, p.manifest)
          need(data.requestId === p.requestId && data.run === p.expectedRun, 'BAD_REMAKE_RUN', 'Hypit 写回的执行清单不是当前这一版。')
          const media = readMedia(data.media, draft.plans[platform].shots)
          const outputs = p.reuse.filter(item => media.some(m => m.output === item.output)).map(item => item.output)
          let run = data.run
          let reused = []
          if (outputs.length) {
            need(typeof this.video().remakeReuse === 'function', 'NO_REUSE', '当前视频工作台不能复用上次的素材。')
            const applied = await this.video().remakeReuse({ project: job.project, run, buildId: p.fromBuild, outputs })
            run = applied.run
            // Evidence: only the outputs the video workbench confirms it wired into this Run
            // count as reused. A host that cannot confirm them must not be reported as reuse.
            reused = Array.isArray(applied.reused) ? [...new Set(applied.reused.filter(output => outputs.includes(output)))] : outputs
            need(reused.length === outputs.length, 'BAD_REUSE', '视频工作台没有确认这些镜头输出已经复用。')
          }
          await this.update(draft.id, platform, p.requestId, current => {
            Object.assign(current, { stage: 'prepared', run, media, reuseCount: reused.length, reused })
          })
        } catch (error) {
          if (error.code === 'ENOENT') return { ...this.publicProduction(draft, platform),
            waiting: false, resumable: true, error: chat.error || (chat.stopped ? '当前准备已中断，可以在原项目续接。' : '执行清单尚未写回，可以在原项目追问进度。') }
          await this.update(draft.id, platform, p.requestId, current => {
            current.stage = 'failed'
            current.error = error.message
          })
        }
        return this.publicProduction(await this.desk.draft(draft.id), platform)
      })
    }
    if (p.stage === 'building') {
      return this.exclusive(draft.id, platform, async () => {
        const vw = this.video()
        const base = { project: job.project, run: p.run }
        let next
        try {
          // A timeout or restart can hide the Build ID. The engine only looks up the original approval in this case.
          if (!p.build?.id) {
            // The approval has not reached the engine yet: resubmitting is a new submission,
            // so it cannot carry a quote whose render input has since changed.
            need(p.inputKey === this.model.remakeInputKey(draft, platform), 'REMAKE_CHANGED',
              '分镜或素材有更新，旧报价已失效。请为当前定稿重新准备并确认报价。')
          }
          next = p.build?.id ? await vw.remakeBuildState({ project: job.project, buildId: p.build.id })
            : await vw.remakeBuild({ ...base, quoteId: p.quote.id, confirmed: true })
        } catch (error) {
          if (!p.build?.id && (error.code === 'stale-quote' || error.code === 'REMAKE_CHANGED')) {
            // Never resubmit a stale approval: record the readable reason and stop pretending
            // this version is still building, so the user can prepare the current input again.
            await this.update(draft.id, platform, p.requestId, current => { current.stage = 'failed'; current.error = error.message }, { requireCurrent: false })
          } else throw error
          return this.publicProduction(await this.desk.draft(draft.id), platform)
        }
        if (next.id && !p.build?.id && next.status === 'complete' && !next.results) next = await vw.remakeBuildState({ project: job.project, buildId: next.id })
        if (!BuildActive.has(next.status) || next.id !== p.build?.id || next.status !== p.build?.status || next.summary !== p.build?.summary ||
            JSON.stringify(next.progress) !== JSON.stringify(p.build?.progress)) {
          await this.update(draft.id, platform, p.requestId, current => {
            current.build = { id: next.id, status: next.status, summary: next.summary, progress: next.progress }
            if (next.status === 'complete') {
              current.results = (next.results || []).filter(result => result.buildId === current.build.id && result.output === 'final.video')
              current.stage = current.results.length ? 'review' : 'failed'
              if (!current.results.length) current.error = '构建已完成，但没有可播放的视频输出。'
            } else if (!BuildActive.has(next.status)) {
              current.stage = 'failed'
              current.error = next.summary || 'Hypit 构建没有完成。'
            }
          }, { requireCurrent: false })
        }
        return this.publicProduction(await this.desk.draft(draft.id), platform)
      })
    }
    return this.publicProduction(draft, platform)
  }

  async validateStart({draftId,platform,quoteId}) {
    const draft=await this.withRenderTitle(await this.desk.draft(draftId),platform)
    const p=draft.remake?.[platform]?.production
    need(p, 'CONFIRM_QUOTE', '请先为当前定稿准备执行清单并确认报价。')
    // A background start must refuse a quote whose render input no longer matches,
    // with the same readable reason as the interactive build action.
    need(p.inputKey===this.model.remakeInputKey(draft,platform), 'REMAKE_CHANGED',
      '分镜或素材有更新，旧报价已失效。请为当前定稿重新准备并确认报价。')
    need(p.stage==='quoted' && p.quote?.ready && p.quote.id===quoteId,
      'CONFIRM_QUOTE','请确认当前版本的有效报价。')
  }

  async advanceJob({draftId,platform,quoteId}) {
    const draft=await this.desk.draft(draftId)
    const p=draft.remake?.[platform]?.production
    need(p?.quote?.id===quoteId,'REMAKE_CHANGED','稿件已更新，本次报价已失效。')
    if (p.stage==='quoted') return (await this.action({draftId,platform,action:'build',quoteId,confirmed:true})).production.stage
    if (p.stage==='building') {
      try { return (await this.state(draft,platform)).stage }
      catch(e) { if(e.code==='REMAKE_CHANGED')throw e; throw Object.assign(new Error('正在回查已提交的制作。'),{code:'STATUS_UNAVAILABLE',cause:e}) }
    }
    return p.stage
  }

  async failJob(job,reason) {
    const p=(await this.desk.draft(job.draftId)).remake?.[job.platform]?.production
    if (!p || p.quote?.id!==job.quoteId || p.stage==='accepted') return
    await this.update(job.draftId,job.platform,p.requestId,current=>{
      if (current.quote?.id===job.quoteId && current.stage!=='accepted') {
        current.stage='failed'
        current.error=reason
      }
    },{requireCurrent:false})
  }

  async attachJobFilm({draftId,platform,quoteId}) {
    const draft=await this.desk.draft(draftId)
    const job=draft.remake?.[platform], p=job?.production
    need(p?.quote?.id===quoteId && p.inputKey===this.model.remakeInputKey(draft,platform),'REMAKE_CHANGED','稿件已更新，此次成片没有替换新版。')
    if (p.stage==='accepted') return
    const result=p.results?.find(r=>r.buildId===p.build?.id && r.output==='final.video')
    need(result,'BAD_OUTPUT','没有可用的成片。')
    const film=await this.video().remakeResult({project:job.project,buildId:result.buildId,output:result.output})
    need(film?.file && film.buildId===result.buildId && film.output===result.output && film.bytes<=500*1024*1024,'BAD_OUTPUT','成片文件不符合这次制作。')
    await this.desk.remake.addMedia(draftId,{role:'video',platform,mime:film.mime,data:await readFile(film.file),
      source:'Hypit · '+result.buildId,remakePreview:{requestId:p.requestId,quoteId,buildId:result.buildId}})
  }

  /**
   * 5a 第 5 项：接回卡住的成片。stage 为 review / accepted、results 里有 final.video、
   * 稿子里却没有这一版成片的，按 attachJobFilm 同款逻辑（remakeResult 取文件 → addMedia）拷回来，
   * 标「成片 vN · 待你看」；不替用户点采用。幂等：已挂回的（同一份文件）跳过。
   */
  async recoverFilms() {
    const report = { checked: 0, attached: [], skipped: [] }
    const state = await this.desk.remake.load()
    for (const draft of state.drafts || []) {
      for (const [platform, job] of Object.entries(draft.remake || {})) {
        const p = job?.production
        if (!p || !['review', 'accepted'].includes(p.stage)) continue
        report.checked++
        const label = `${draft.id}:${platform}`
        try {
          const result = p.results?.find(r => r.output === 'final.video' && (!p.build?.id || r.buildId === p.build.id)) || p.results?.find(r => r.output === 'final.video')
          if (!result) { report.skipped.push({ draft: label, reason: '没有 final.video' }); continue }
          const source = 'Hypit · ' + result.buildId
          const have = (draft.media || []).some(m => m.role === 'video' && m.platform === platform && m.source === source)
          const film = draft.videos?.[`${platform}:clone`]
          if (have && film?.path) { report.skipped.push({ draft: label, reason: '已挂回' }); continue }
          const vw = this.video()
          if (typeof vw?.remakeResult !== 'function') { report.skipped.push({ draft: label, reason: '视频工作台不可用' }); continue }
          const made = await vw.remakeResult({ project: job.project, buildId: result.buildId, output: result.output })
          if (!made?.file || made.buildId !== result.buildId || made.output !== result.output || made.bytes > 500 * 1024 * 1024) { report.skipped.push({ draft: label, reason: '成片文件不符合' }); continue }
          await this.desk.remake.recoverFilm(draft.id, { platform, mime: made.mime, data: await readFile(made.file), source, buildId: result.buildId })
          report.attached.push(label)
        } catch (e) { report.skipped.push({ draft: label, reason: e.message }) }
      }
    }
    return report
  }

  async action(input) {
    const id = String(input.draftId || '')
    need(commands.has(input.action), 'BAD_ACTION', '无法识别这个制作操作。')
    // 平台写法不在两套里就回一句可读的话；省略时跟着稿子走，绝不默认成抖音去改错版本。
    const platforms = ['douyin', 'xiaohongshu']
    if (input.platform !== undefined && input.platform !== null && input.platform !== '') {
      need(platforms.includes(input.platform), 'BAD_PLATFORM', `制作只能对抖音（douyin）或小红书（xiaohongshu）版本操作，收到的是「${String(input.platform).slice(0, 20)}」。`)
    }
    let platform = input.platform
    if (platform === undefined || platform === null || platform === '') {
      const draft = await this.desk.draft(id)
      platform = platforms.includes(draft.platform) ? draft.platform : 'douyin'
    }
    return this.exclusive(id, platform, async () => {
      const draft = await this.withRenderTitle(await this.desk.draft(id), platform)
      const job = draft.remake?.[platform]
      const p = job?.production
      const vw = this.video()
      need(this.supported && job?.workflow && this.model.kindOf(draft, platform).way === 'clone', 'NO_REMAKE', '请在当前稿件的复刻流程中操作。')
      need(p && p.inputKey === this.model.remakeInputKey(draft, platform) && p.run, 'REMAKE_CHANGED', '请先为当前定稿准备执行清单。')
      need(!input.preparationId || input.preparationId === p.requestId, 'REMAKE_CHANGED', '本次制作准备已被新版取代。')
      const save = (change) => this.update(id, platform, p.requestId, change)
      const base = { project: job.project, run: p.run }
      if (input.action === 'check') {
        need(['prepared', 'checked', 'quoted', 'review', 'accepted', 'failed'].includes(p.stage), 'BAD_STAGE', '当前阶段无需重复检查。')
        const check = await vw.remakeCheck(base)
        await save(current => {
          // The video workbench forks a completed Run when reviewing edits.
          // Subsequent pricing and approval must address that exact revision.
          if (check.run) current.run = check.run
          current.check = { ok: check.ok === true, summary: check.output || check.summary || '' }
          current.quote = null
          current.stage = check.ok ? 'checked' : 'failed'
          current.error = check.ok ? '' : current.check.summary || '检查没有通过。'
        })
      } else if (input.action === 'quote') {
        need(p.check?.ok && ['checked', 'quoted', 'failed'].includes(p.stage), 'CHECK_REQUIRED', '请先通过当前执行清单的检查。')
        const quote = await vw.remakeQuote(base)
        await save(current => {
          const groups = (quote.groups || quote.requests || []).map(group => ({ ...group, label: group.label || group.capability || group.endpoint }))
          current.quote = { id: quote.quoteId, ready: quote.canBuild === true, requiresPayment: quote.status !== 'free',
            summary: quote.summary, requests: groups, requestCount: quote.requestCount, freeCount: quote.freeCount }
          current.stage = 'quoted'
          current.error = ''
        })
      } else if (input.action === 'build') {
        need(p.stage === 'quoted' && p.quote?.ready && p.quote.id === input.quoteId && input.confirmed === true,
          'CONFIRM_QUOTE', '请确认当前执行清单的报价后开始构建。')
        await save(current => {
          current.stage = 'building'
          current.build = { id: '', status: 'queued', summary: '正在提交已确认的执行清单。' }
          current.results = []
          current.error = ''
        })
        const record = (change) => this.update(id, platform, p.requestId, change, { requireCurrent: false })
        try {
          const build = await vw.remakeBuild({ ...base, quoteId: p.quote.id, confirmed: true })
          await record(current => { current.build = build })
        } catch (error) {
          await record(current => {
            if (error.code === 'build-unconfirmed') {
              current.build = { id: '', status: 'unknown', summary: error.message }
            } else {
              current.stage = 'failed'
              current.error = error.message
            }
          })
          throw error
        }
      } else if (input.action === 'studio' || input.action === 'accept') {
        need(['review', 'accepted'].includes(p.stage), 'REVIEW_REQUIRED', '请选择本次生成的待审成片。')
        const result = p.results?.find(r => r.buildId === input.buildId && r.output === input.output)
        need(result, 'BAD_OUTPUT', '只能选择当前构建的成片。')
        if (input.action === 'studio') {
          const { url } = await vw.remakeStudio({ ...base, buildId: result.buildId, output: result.output, outputs: p.media.map(m => m.output) })
          need(url, 'STUDIO_NOT_READY', 'Studio 还没有打开，请重试。')
          await save(current => { current.reviewed = { buildId: result.buildId, output: result.output } })
          return { url, production: this.publicProduction(await this.desk.draft(id), platform) }
        }
        if (p.accepted?.buildId === result.buildId && p.accepted?.output === result.output) return { production: this.publicProduction(draft, platform) }
        need(p.reviewed?.buildId === result.buildId && p.reviewed?.output === result.output, 'REVIEW_REQUIRED', '先在 Studio 看过这版，再确认写回。')
        const film = await vw.remakeResult({ project: job.project, buildId: result.buildId, output: result.output })
        need(film?.file && film.buildId === result.buildId && film.output === result.output, 'BAD_OUTPUT', '视频工作台返回了另一份输出。')
        need(film.bytes <= 500 * 1024 * 1024, 'TOO_LARGE', '成片超过 500 MB，请导出一个较小的版本。')
        const accepted = { buildId: result.buildId, output: result.output, run: p.run, media: p.media, materialKeys: p.materialKeys }
        await this.desk.remake.addMedia(id, { role: 'video', platform, slot: 0, data: await readFile(film.file), mime: film.mime,
          source: `Hypit · ${film.label || result.output}`, remakeAcceptance: { requestId: p.requestId, accepted } })
      } else {
        need(p.stage === 'accepted', 'REVIEW_REQUIRED', '请先确认当前成片，再改其中一镜。')
        const index = input.shotIndex
        const old = draft.plans[platform]
        need(Number.isInteger(index) && old.shots[index], 'BAD_SHOT', '请选择需要修改的镜头。')
        const patch = Object.fromEntries(Object.entries(input.shot || {}).filter(([key]) => ['mine', 'line', 'source', 'asset', 'prompt', 'note'].includes(key)))
        const plan = this.model.cleanPlan({ ...old, shots: old.shots.map((shot, i) => i === index ? { ...shot, ...patch } : shot) })
        need(plan.shots.length === old.shots.length && JSON.stringify(plan.shots[index]) !== JSON.stringify(old.shots[index]), 'NO_SHOT_CHANGE', '请选择一个镜头并填写有效的修改。')
        await save((_current, savedJob, d) => {
          savedJob.changedShot = index
          d.plans[platform] = { ...plan, final: false, at: new Date().toISOString() }
          d.updatedAt = d.plans[platform].at
        })
      }
      return { production: this.publicProduction(await this.desk.draft(id), platform) }
    })
  }
}
