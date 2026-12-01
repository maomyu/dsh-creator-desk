import {createHash,randomUUID} from 'node:crypto'
import {mkdir,readFile,rename,stat,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {SessionHub} from './session-hub.js'
import {discoverProjects,ensureRoot} from './store.js'
import {summarizeEvents,normalizeAnswers} from './session-access.js'
import {pendingQuestions} from './project-questions.js'
import {outcomeGuide} from './shell/card-policy.js'
import {mediaDeskOrNull} from './media-desk.js'
import {activityTime,SessionActivity} from './session-activity.js'
import {workerActivity,workerDispatch,workerRequestId} from './worker-activity.js'

export const projectKey = root => 'project:'+createHash('sha256').update(root).digest('hex')
export const homeObject={id:'home',kind:'home',title:'新视频'}

export const PIPELINE_LABELS = {
  animation: '讲解动画',
  footage: '实录剪辑',
  remake: '一比一复刻',
  generate: 'AI 生视频',
}

function inferFootageSubTag(object, extra = {}) {
  const explicit = extra?.subTag || object?.subTag
  if (explicit === '口播' || explicit === '录屏') return explicit
  const title = String(extra?.name || object?.title || '')
  return /录屏|screen\s*record|演示|操作教程/iu.test(title) ? '录屏' : '口播'
}

export function classifyPipeline(object, extra = {}) {
  if (object?.pipeline && Object.hasOwn(PIPELINE_LABELS, object.pipeline)) {
    return {
      pipeline: object.pipeline,
      pipelineLabel: PIPELINE_LABELS[object.pipeline],
      subTag: object.pipeline === 'footage' ? inferFootageSubTag(object, extra) : '',
    }
  }
  if (object?.kind === 'clip') {
    return { pipeline: 'footage', pipelineLabel: PIPELINE_LABELS.footage, subTag: inferFootageSubTag(object, extra) }
  }
  if (object?.kind === 'remake') {
    return { pipeline: 'remake', pipelineLabel: PIPELINE_LABELS.remake, subTag: '' }
  }
  if (object?.kind === 'home') {
    return { pipeline: 'generate', pipelineLabel: PIPELINE_LABELS.generate, subTag: '' }
  }
  if (extra?.way === 'animation' || extra?.hasAnimation) {
    return { pipeline: 'animation', pipelineLabel: PIPELINE_LABELS.animation, subTag: '' }
  }
  if (extra?.hasGenerated && !extra?.hasBuilds && !extra?.hasRemake) {
    return { pipeline: 'generate', pipelineLabel: PIPELINE_LABELS.generate, subTag: '' }
  }
  if (extra?.way === 'talk') {
    return { pipeline: 'footage', pipelineLabel: PIPELINE_LABELS.footage, subTag: inferFootageSubTag(object, extra) }
  }
  if (extra?.hasRemake || extra?.way === 'clone') {
    return { pipeline: 'remake', pipelineLabel: PIPELINE_LABELS.remake, subTag: '' }
  }
  if (/讲解动画|动画讲解/u.test(String(object?.title || ''))) {
    return { pipeline: 'animation', pipelineLabel: PIPELINE_LABELS.animation, subTag: '' }
  }
  if (/录屏|实录/u.test(String(object?.title || ''))) {
    return { pipeline: 'footage', pipelineLabel: PIPELINE_LABELS.footage, subTag: inferFootageSubTag(object, extra) }
  }
  return { pipeline: 'remake', pipelineLabel: PIPELINE_LABELS.remake, subTag: '' }
}

async function exists(file) {
  return stat(file).then(() => true, () => false)
}

export async function inspectProjectMarkers(dir) {
  if (!dir) return { hasAnimation: false, hasRemake: false }
  const [anim1, anim2, anim3, remake1] = await Promise.all([
    exists(join(dir, '作品.json')),
    exists(join(dir, '分镜.json')),
    exists(join(dir, '动画', '作品.json')),
    exists(join(dir, 'notes', 'remake-plan.json')),
  ])
  return { hasAnimation: anim1 || anim2 || anim3, hasRemake: remake1 }
}

export function clipVersions(project,root) {
  let cut=0,film=0
  const versions=(project.versions || []).map((v,seq)=>{
    const full=Boolean(v.creativeDirectory) || !/^剪辑版/u.test(v.label||'')
    const legacy=Boolean(v.creativeDirectory)
    return {
      id:v.id,
      label:full?(legacy?'历史成片 v':'成片 v')+(++film):'剪辑 v'+(++cut),
      full,
      ...(legacy?{legacy:true,readonly:true}:{}),
      revision:v.revision,
      ...(Array.isArray(v.deleted)?{deleted:v.deleted}:{}),
      file:join(root,'outputs',v.id+'.mp4'),
      duration:v.duration,
      seq,
    }
  })
  const adopted=versions.filter(v=>v.full).at(-1)?.id
  return [{id:'original',label:'原片',file:join(root,'assets/master.mp4'),duration:project.duration},...[...versions.filter(version=>!version.full),...versions.filter(version=>version.full)].map(version=>({...version,adopted:version.id===adopted}))]
}

export class NativeObjects {
  constructor(host,base,tools) {
    this.host=host;this.base=base;this.file=join(base,'native-sessions.json')
    this.sessions={};this.queue=Promise.resolve()
    this.ready=readFile(this.file,'utf8').then(raw=>{this.sessions=JSON.parse(raw)}).catch(e=>{if(e.code!=='ENOENT')throw e})
    this.hub=new SessionHub(host.ctx,{name:'video-workbench',workspace:'视频工作台',folder:join(base,'conversations'),
      lookup:sid=>this.sessions[sid]?.id,ready:this.ready,tools,
      guide:(owner,agent)=>['思考过程也用中文：你的内部思考（reasoning）必须用简体中文写，不要用英文思考。',outcomeGuide, this.sessions[agent?.session?.id]?.kind==='project'?'这是独立视频项目。查询 Hypit 整片制作价格时调用 video_build(op=quote)。用户明确选择 MAGI-2 生视频时使用 video_generate。独立项目不传 draftId，不找最近的稿子，不查询自媒体。项目标题、素材、费用和用时只取本次工具回执；没有返回的信息就说未提供。':'','你是剪辑 Agent。用户上传实录视频（口播或录屏）时必须先调用 video_edit，禁止用终端、文件工具或其他代理替代工作台的导入和粗剪，也不用申请额外权限。用户要看这条用了哪些素材，调用 video_edit 的 assets；要新建 Hypit 项目用 new_project；确认扫描目录用 roots，仅传用户当轮明确给的路径。原片附件交给 video_edit 的 import，先核对用户已说明素材归属或授权，缺授权时请用户用一句话确认，逐句用 edit，明确要求出粗剪版才用 cut。可用的本地字幕优先自动导入，不编造时间码。需要讲解动画时加载 dshdesk-video-animation（本机渲染不花钱）；需要实录精剪时加载 dshdesk-video-build；需要复刻原片用 video_remake；涉及付费制作时先报价并用 ask_user_question 确认，收到本版确认才开始。已绑定对象时不用再找稿。',owner.startsWith('project:')?'这是当前视频项目的原生会话，制作文件写在本项目的相对路径。项目内分析用 video_edit(op=reference) 读取原片镜头表，结合已给画面写出完整分析。用 video_edit(op=analysis,request=分析JSON字符串) 提交，无需命令行。项目内分析直接使用已提供的画面与文稿，禁止查找账户和外部配置。':''].join('\n')})
  }
  serial(work) {const pending=this.queue.then(work);this.queue=pending.catch(()=>{});return pending}
  async save() {await mkdir(this.base,{recursive:true});const tmp=this.file+'.'+randomUUID();await writeFile(tmp,JSON.stringify(this.sessions),{mode:0o600});await rename(tmp,this.file)}
  get journal() {return this.activityJournal ??= new SessionActivity(this.host)}

  chatActivity(sid, row=this.journal.peek(sid)) {
    return Math.max(row?.activityAt || 0,this.host.objectJobs?.finishedAt?.(sid) || 0)
  }

  async historyIndex() {
    const catalog=await this.catalog()
    const byId=new Map(catalog.map(object=>[object.id,object]))
    const archived=this.archivedSessions(), newest=new Map(), sessions={}
    const rows=await Promise.all(Object.entries(this.sessions).map(async ([sid,entry])=>{
      const row=await this.journal.read(sid)
      return {sid,entry,row,missing:row==null && !await this.journal.present(sid)}
    }))
    for(const {sid,entry,row,missing} of rows){
      const object=byId.get(entry.id) || entry
      const journalActivity=this.chatActivity(sid,row)
      const bound=object.kind!=='home'
      const blank=!bound && row!==null && !row?.turns && !journalActivity
      const conversationTitle=(row?.turns && row.title) || (bound && object.title) || row?.title || (blank ? '新对话' : '视频处理记录')
      const activityAt=journalActivity || (bound ? activityTime(object.updatedAt) : 0)
      if(activityAt>(newest.get(entry.id) || 0))newest.set(entry.id,activityAt)
      sessions[sid]={...entry,...object,conversationTitle,blank,missing,archived:archived.has(sid),activityAt}
    }
    const projects=catalog.filter(object=>!['home','archive'].includes(object.kind)).map(object=>({
      ...object,activityAt:Math.max(activityTime(object.updatedAt),newest.get(object.id) || 0),
    })).sort((a,b)=>b.activityAt-a.activityAt)
    const objects=[...catalog.filter(object=>object.kind==='home'),...projects,...catalog.filter(object=>object.kind==='archive')]
    return {objects,sessions,workspaceId:await this.hub.knownWorkspaceId()}
  }
  environment(path,api=globalThis.__dshVideoWorkbenchHost) {
    const checks=this.environmentChecks ??= new Map()
    const last=checks.get(path),now=Date.now()
    if(api?.hypitState && (!last || (!last.pending && now-last.at>=60000))){
      const check={at:now,pending:true}
      checks.set(path,check)
      Promise.resolve().then(()=>api.hypitState({project:path})).catch(()=>{
        this.host.environmentNotes.set(path,'无法检查当前项目的制作环境。请检查项目目录和 Runtime Profile。')
      }).finally(()=>{check.pending=false})
    }
    return this.host.environmentNotes?.get(path) || ''
  }
  async catalog() {
    await this.ready
    const desk=mediaDeskOrNull()
    const handoff=this.host.handoffState()
    const [clips,remakes,linked,sources]=await Promise.all([
      this.host.clips?.store.list(), desk?.videoObjects?.(), desk?.videoSources?.(), handoff.sources()
    ])
    const attached=new Map((linked || []).map(item=>[item.target,item.source]))
    const sourceOf=key=>{
      const linked=attached.get(key), stored=sources[key]
      return linked && stored?.kind===linked.kind && stored.id===linked.id ? {...stored,...linked}
        : linked || stored
    }
    const objects=[homeObject,...(clips || []).map(c=>{
      const id='clip:'+c.id
      return {id,kind:'clip',title:c.name,source:sourceOf(id),updatedAt:c.updatedAt,...classifyPipeline({kind:'clip',title:c.name},c)}
    })]
    const projects=new Map()
    for(const dir of (new Set([...(this.host.lastRoots || []),...(this.host.roots || []),...((await handoff.roots())||[])]))){
      const root=await ensureRoot(dir,{create:false});if(!root.ok)continue
      for(const p of (await discoverProjects(root.path)).projects)projects.set(p.root,{id:projectKey(p.root),path:p.root,title:p.title||'视频项目',kind:'project',updatedAt:p.updatedAt})
    }
    for(const path of this.host.allowed)if(!projects.has(path))projects.set(path,{id:projectKey(path),path,title:'视频项目',kind:'project'})
    for(const draft of remakes || [])projects.set(draft.path,{...projects.get(draft.path),...draft,id:projectKey(draft.path),kind:'remake'})
    const privateWorkspaces=new Set(Object.values(this.sessions).map(object=>object.privateWorkspace).filter(Boolean))
    const workspaces=new Map((this.host.ctx.workspaceRegistry?.list?.() || [])
      .filter(workspace=>!privateWorkspaces.has(workspace.id)).map(workspace=>[workspace.path,workspace]))
    await Promise.all([...projects.values()].map(async project=>{
      const workspace=workspaces.get(project.path)
      const source=sourceOf(project.path)
      project.source=project.draftId
        ? {...(source?.kind==='creator' && source.id===project.draftId ? source : {}),kind:'creator',id:project.draftId,title:project.title}
        : source || (workspace ? {kind:'dsh',id:workspace.id,title:workspace.title} : undefined)
      const markers=project.kind==='project' ? await inspectProjectMarkers(project.path) : {}
      Object.assign(project, classifyPipeline(project, markers))
    }))
    objects.push(...projects.values())
    await this.host.history.load()
    for(const entries of Object.values(this.host.history.targets)) for(const old of entries)
      objects.push({id:'archive:'+old.sessionId,kind:'archive',title:old.title,updatedAt:old.updatedAt,detail:'以前的对话'})
    return objects
  }
  async open(object) {
    await this.ready
    return this.serial(async()=>{
      if(object.kind==='archive')throw Error('以前的对话仅供查看。')
      const archived=this.archivedSessions()
      const candidates=this.chatEntries(object).filter(([sid])=>!archived.has(sid))
      const fallback=candidates.filter(([, row])=>row.past)
      const active=candidates.filter(([, row])=>!row.past)
      const tryReuse=async ([sid,row])=>{
        if (!(await this.hub.exists(sid))) return false
        const current={...object,...(row.privateWorkspace && {privateWorkspace:row.privateWorkspace})}
        if(JSON.stringify(current)!==JSON.stringify(row)){this.sessions[sid]=current;await this.save()}
        return true
      }
      for(const row of active)if(await tryReuse(row))return row[0]
      if(fallback.length>1){
        const activity=new Map(await Promise.all(fallback.map(async ([sid])=>[sid,this.chatActivity(sid,await this.journal.read(sid))])))
        fallback.sort(([a],[b])=>activity.get(b)-activity.get(a))
      }
      for(const row of fallback)if(await tryReuse(row))return row[0]
      const legacy=(active[0] || fallback[0])?.[1]?.privateWorkspace
      const sid=await this.hub.create(object.id,object.title,object.path)
      this.sessions[sid]={...object,...(legacy && {privateWorkspace:legacy})};await this.save()
      return sid
    })
  }
  /** 5a 第 2 项：同一条视频上开新对话；旧会话标成 past，仍归这条视频（工具和说明照常）。 */
  async fresh(object){
    await this.ready
    return this.serial(async()=>{
      const sid=await this.hub.create(object.id,object.title,object.path)
      const archived=this.archivedSessions()
      for(const [previous,v] of this.chatEntries(object))if(!v.past&&!archived.has(previous))this.sessions[previous]={...v,past:true}
      this.sessions[sid]={...object};await this.save()
      return sid
    })
  }
  async past(object){
    await this.ready
    const rows=this.chatEntries(object)
    const archiveState=this.archivedSessions()
    const out=await Promise.all(rows.map(async ([sid,v])=>{
      const archived=archiveState.has(sid)
      let row=await this.journal.read(sid)
      if(!archived){
        if(!await this.journal.present(sid))return null
        if(!row){
          if(!await this.hub.exists(sid))return null
          row=this.journal.peek(sid)
        }
      }
      const activityAt=this.chatActivity(sid,row)
      const title=row?.title || (activityAt ? '视频处理记录' : '还没说话')
      return {sessionId:sid,title:(v.past||archived?'':'当前 · ')+title,detail:(row?.turns || 0)+' 轮',archived,activityAt}
    }))
    return out.filter(Boolean).sort((a,b)=>b.activityAt - a.activityAt)
  }
  async switchTo(object,sid){
    await this.ready
    return this.serial(async()=>{
      if(this.sessions[sid]?.id!==object.id)throw Error('这段对话不属于这条视频。')
      const archived=this.archivedSessions()
      if(archived.has(sid))throw Error('请先恢复这段已归档的对话。')
      if(!(await this.hub.exists(sid)))throw Error('这段对话打不开了，可能在 DSH 里被删掉了。')
      for(const [other,v] of this.chatEntries(object))if(other!==sid&&!v.past&&!archived.has(other))this.sessions[other]={...v,past:true}
      const {past,...current}=this.sessions[sid];this.sessions[sid]=current;await this.save()
      return sid
    })
  }

  archivedSessions() { return new Set(this.host.ctx?.workspaceRegistry?.archivedSessionIds) }

  chatEntries(object) {
    return Object.entries(this.sessions).filter(([, entry]) => entry.id === object.id)
  }

  async setArchived(object, sessionId, archived) {
    await this.ready
    return this.serial(async () => {
      if (this.sessions[sessionId]?.id !== object.id) throw Error('这段对话不属于这条视频。')
      const registry = this.host.ctx.workspaceRegistry
      if (archived) {
        try { await registry.archiveSession(sessionId) }
        catch (error) {
          if (error.name !== 'WorkspaceActiveSessionError') throw error
          throw Error('这段对话正在处理任务，请等完成后再归档。')
        }
      } else {
        await registry.unarchiveSession(sessionId)
        const current = this.sessions[sessionId]
        const archiveState = this.archivedSessions()
        if (!current.past && this.chatEntries(object).some(([id, row]) => id !== sessionId && !row.past && !archiveState.has(id))) {
          this.sessions[sessionId] = { ...current, past: true }
          await this.save()
        }
      }
      return { sessionId, archived }
    })
  }

  async claimHome(sid,object,prepare=async()=>true){
    await this.ready
    const bound=await this.serial(async()=>{
      if(this.sessions[sid]?.kind!=='home'||this.archivedSessions().has(sid))return false
      if(!await prepare())return false
      this.sessions[sid]=object
      this.hub.owners.set(sid,object.id)
      await this.save()
      return true
    })
    if(bound)await this.hub.rename(sid,object.title)
    return bound
  }

  async bindClip(sid,project){
    const object={id:'clip:'+project.id,kind:'clip',title:project.name,...classifyPipeline({kind:'clip',title:project.name},project)}
    const bound=await this.claimHome(sid,object)
    // Importing from an existing object must keep that object's complete conversation.
    return bound ? sid : await this.open(object)
  }

  async bindProject(sid,made,exec){
    const object={id:projectKey(made.project),kind:'project',title:made.name,path:made.project,source:{kind:'standalone'},...classifyPipeline({kind:'project',title:made.name})}
    return this.claimHome(sid,object,async()=>{
      const folders=exec.agent.ctx?.get?.('workingDirectory') ?? this.host.ctx?.get?.('workingDirectory')
      if(!folders?.set)return false
      try {await folders.set(exec.agent,made.project,exec.signal);return true}
      catch {return false}
    })
  }
  async worker(input){
    const root=await this.host.requireProject(input.path)
    const object=(await this.catalog()).find(v=>v.path===root)
    if(!object)throw Error('找不到这个视频项目。')
    const sid=input.sessionId || await this.open(object)
    if(input.sessionId && (this.sessions[sid]?.id!==object.id || this.archivedSessions().has(sid) || !(await this.hub.exists(sid))))throw Error('这段对话不属于当前视频项目，或者已归档或删除。')
    const requestId=workerRequestId(input.from,randomUUID())
    let release=()=>{}
    let message=input.message
    if(input.analysisOnly){
      await this.hub.settled(sid)
      const {agent}=await this.host.ctx.sessionController.resolveAgent(sid)
      await this.hub.attach(agent)
      let restriction,admitted=false
      const off=this.host.ctx.on('session/event',(session,event)=>{
        if(session.id!==sid)return
        if(event.type==='user/message' && event.data.source?.rpcId===requestId){
          admitted=true;restriction ||= agent.ctx.tools.restrict({allow:['video_edit']})
        }
        if(admitted && event.type==='turn/end')release()
      })
      release=()=>{restriction?.();off()}
      message+='\n本轮为后台分析，只使用 video_edit：先 op=reference 读镜头表，再 op=analysis，request 传上述完整 JSON。文件名与请求号由工作台负责。图像已附在本消息中，直接据此分析，不需要终端或另找技能。提交成功即结束。'
    }
    let content
    try {content=await this.hub.prompt(sid,message,{parts:input.parts,requestId})}
    catch(error){release();throw error}
    return {sessionId:sid,running:true,cursor:0,requestId,dispatch:workerDispatch(content,requestId)}
  }
  async projectChat(input){
    await this.ready
    const root=await this.host.requireProject(input.path)
    const id=projectKey(root)
    const archived=this.archivedSessions()
    const entries=this.chatEntries({id}).filter(([sid])=>!archived.has(sid))
    const entry=input.sessionId?entries.find(([sid])=>sid===input.sessionId):(entries.find(([, row])=>!row.past) || entries[0])
    if(!entry)return null
    const [sid]=entry
    const events=await this.host.readSessionEvents(sid) || []
    const last=events.findLast(e=>['turn/end','turn/start','user/message'].includes(e.type))
    const agent=this.host.ctx.agents.get(sid)
    const questions=pendingQuestions(events)
    const activity=workerActivity(events,input)
    return {...summarizeEvents(events.slice(input.cursor||0)),sessionId:sid,exists:true,cursor:events.length,
      running:Boolean(agent?.inbox?.nextTurn?.length || last && last.type!=='turn/end'),question:questions?.length?questions[0]:null,
      ...(activity && {activity})}
  }
  async answer(input) {
    const chat=await this.projectChat(input),agent=this.host.ctx.agents.get(chat?.sessionId)
    const pending=chat?.question
    if(!pending || !agent)throw Error('当前没有待回答的问题。')
    return {answered:this.host.ctx.get('userQuestions').answer(agent,pending.callId,normalizeAnswers(pending.questions,input.answers))}
  }
}
