import {homedir} from 'node:os'
import {attachedClip} from './clip-attachment.js'
import {basename,extname,join} from 'node:path'
import {readFile,realpath,stat} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {adoptedBuild,runProjectFilm} from './project-production.js'
import {projectAnalysis} from './project-analysis.js'
import {existingCutReceipt,queueCut} from './clip-production.js'
import {clipStatus} from './clip-status.js'
import {ObjectJobs,jobKey,assertAnalysisIntent} from './object-jobs.js'
import {NativeObjects,classifyPipeline,clipVersions,inspectProjectMarkers,projectKey} from './native-objects.js'
import {embeddedTranscript} from './clip-captions.js'
import {buildVideoPath,LOCAL_VIDEO_PREFIX,projectLocalVideos,readChunk,resolveLocalVideo,listBuilds} from './hypit-films.js'
import {summarizeEvents} from './session-access.js'
import {quoteContinuation,remakeDecision} from './video-tools.js'
import {cardText} from './shell/card-policy.js'
import {confirmedFootage,currentUserText,requireProjectIntent,saveScanRoots,workbenchAssets} from './workbench-actions.js'
import {mediaDeskOrNull,requireMediaDesk} from './media-desk.js'
import {videoShotReview} from './video-shot-review.js'
import {createGenerationTool, GENERATION_JOB, generatedVersions, generatedVideo, isGeneratedVersion, runGeneration} from './video-generation.js'
import {animationStyles} from './animation-styles.js'
import {readProjectQa,scanFootageQa} from './qa-reader.js'

const desk=()=>requireMediaDesk()
const stamp=(title,summary,id,part)=>({card:{title,summary,by:'视频工作台'},statusKey:id+':'+part,show:{kind:'video',id,part}})

async function availableFile(file) {
  if (!file) return false
  const info=await stat(file).catch(()=>null)
  return Boolean(info?.isFile() && info.size)
}

// Opening an existing film only needs its files. The same result reader can
// pick up local tool diagnostics once the FFmpeg and ASR probes finish.
function clipDiagnostics(host) {
  const cached = host.clipEnvironment
  const ttl = cached?.value?.ffmpeg?.ok && cached?.value?.asr?.ok ? 600_000 : 60_000
  if (cached && (cached.pending || Date.now() - cached.at < ttl)) return cached
  const check = { at: Date.now(), pending: true, value: cached?.value }
  host.clipEnvironment = check
  Promise.resolve().then(() => host.clips.environment()).then(
    value => { check.value = value; check.at = Date.now() },
    () => { check.value = null },
  ).finally(() => { check.pending = false })
  return check
}

function buildEditSummary(project, versions) {
  const deletedSet = new Set(project.deleted || [])
  const origDuration = Number(project.duration) || 0
  const cutSeconds = Number((project.transcript || []).reduce(
    (sum, line, index) => sum + (deletedSet.has(index) ? Math.max(0, (line.end || 0) - (line.start || 0)) : 0),
    0,
  ).toFixed(3))
  const editedDuration = Number(Math.max(0, origDuration - cutSeconds).toFixed(3))
  const hasWords = Boolean((project.transcript || []).some(line => Array.isArray(line.words) && line.words.length > 0))
  const latestCut = versions.filter(version => !version.full && version.id !== 'original').at(-1)
  return {
    origDuration,
    editedDuration,
    deletedCount: deletedSet.size,
    cutSeconds,
    hasWords,
    roughCutPath: latestCut?.file || '',
  }
}

async function clipView(host,object,project,sessionId) {
  const root=host.clips.store.root(project.id)
  const versions=clipVersions(project,root)
  const available=await Promise.all(versions.map(version=>availableFile(version.file)))
  const ready=versions.filter((_,index)=>available[index])
  return {root,versions:ready,...clipStatus(ready,host.objectJobs?.pendingKind(object,sessionId))}
}

async function projectView(host,object,sessionId) {
  const mediaDesk=mediaDeskOrNull()
  const [draft,builds,adopted,reference,generated,localVideos]=await Promise.all([
    object.draftId ? mediaDesk?.draft(object.draftId) : null,
    listBuilds(object.path), adoptedBuild(host,object),
    object.draftId ? mediaDesk?.remakeSource(object.draftId,object.platform,'reference').catch(()=>null) : null,
    generatedVersions(host.native.base,object,sessionId),
    projectLocalVideos(object.path),
  ])
  const plan=draft?.plans?.[object.platform]
    || await readFile(join(object.path,'notes','remake-plan.json'),'utf8').then(JSON.parse).catch(()=>null)
  const production=draft?.remake?.[object.platform]?.production
  const adoptedId=production?.accepted?.buildId || adopted
  const films=builds.filter(build=>build.video && build.outcome!=='failed' && build.outcome!=='cancelled').reverse()
  const versions=films.map((build,index)=>({
    id:build.id,label:'成片 v'+(index+1),full:true,chapters:build.chapters,duration:build.duration,
    file:join(build.dir,build.video.rel),adopted:build.id===adoptedId,createdAt:Date.parse(build.finishedAt) || 0,
  }))
  versions.push(...generated)
  const knownFiles=new Set((await Promise.all([...versions.map(v=>v.file),reference?.file].filter(Boolean).map(f=>realpath(f).catch(()=>f)))).filter(Boolean))
  const uniqueLocal=localVideos.filter(item=>!knownFiles.has(item.file))
  versions.push(...uniqueLocal)
  if(generated.length || uniqueLocal.length)versions.sort((a,b)=>a.createdAt-b.createdAt)
  const hasReference=await availableFile(reference?.file)
  const stage=production?.stage
  const pending=host.objectJobs?.pendingKind(object,sessionId) || host.objectJobs?.pendingKind(object,undefined,GENERATION_JOB)
  let progress
  if(pending==='analysis')progress={status:'正在分析原片',phase:'processing'}
  else if(pending===GENERATION_JOB)progress={status:'正在生成视频',phase:'processing'}
  else if(pending==='remake-quote')progress={status:'正在准备报价',phase:'processing'}
  else if(pending==='project-film'||stage==='building')progress={status:'正在制作',phase:'processing'}
  else if(stage==='preparing')progress={status:'正在准备制作',phase:'processing'}
  else if(stage==='failed')progress={status:'制作未完成'}
  else if(versions.length)progress=versions.at(-1)?.adopted?{status:'已采用',phase:'adopted'}:{status:'成片待查看',phase:'review'}
  else if(stage==='quoted')progress=production.quote?.ready?{status:'报价待确认',phase:'review'}:{status:'报价暂不可用'}
  else if(stage==='prepared'||stage==='checked')progress={status:'制作文件已就绪'}
  else if(plan?.final)progress={status:'方案已定稿'}
  else if(plan)progress={status:'方案待确认',phase:'review'}
  else progress={status:hasReference?'原片已导入':'待制作'}
  if(hasReference)versions.unshift({id:'original',label:'原片',file:reference.file,duration:draft?.refs?.[object.platform]?.duration})
  const review=videoShotReview(plan,draft?.refs?.[object.platform],draft?.media,object.platform)
  const way=draft?.kinds?.[object.platform]?.way
  return {plan,review,versions,reference:hasReference,hasBuilds:films.length>0,hasGenerated:generated.length>0,way,...progress}
}

export async function analyzeStep(job,host) {
  const {draftId,platform,original,assets,brief}=job.input
  const target={draftId,platform}
  const draft=await host.draft(draftId)
  if(job.phase==='queued' && draft.remake?.[platform]?.requestId!==job.id){
    if(original)await host.takeFile({...target,role:'reference',file:original,name:basename(original)})
    for(const file of assets)await host.takeFile({...target,role:'spare',file,name:basename(file),reuseSpare:true})
    await host.remake.start({...target,brief,requestId:job.id,...(job.sid && {sourceSessionId:job.sid})})
  }else if(job.phase!=='queued' && draft.remake?.[platform]?.requestId!==job.id)throw Error('原片或本次要求已经更新。')
  job.phase='running'
  const {remake}=await host.remake.state(target)
  if(remake?.analysis?.ready){
    const fresh=await host.draft(draftId)
    if(fresh.remake?.[platform]?.requestId!==job.id)return {title:'已换用新版分析',summary:'',silent:true}
    const decision=job.input.analysisOnly===true?null:remakeDecision(fresh,platform)
    return {title:'逐镜方案已写好',summary:'可以在当前对话查看逐镜方案。',...(decision&&{decision})}
  }
  if(remake?.error || remake?.unreachable)throw Error(remake.error||'视频项目暂时打不开。')
  if(!remake?.running && !remake?.question)throw Error('本次分析已经结束，但没有产出可用的逐镜方案。')
  return null
}

export function installNativeVideo(host,base) {
  const native=new NativeObjects(host,base,()=>[editTool(host),createGenerationTool(defineTool,host)])
  host.native=native
  native.assetViews=new Set()
  const jobs=new ObjectJobs(join(base,'object-jobs'),async job=>{
    if(job.kind===GENERATION_JOB)return runGeneration(host,job)
    if(job.kind==='project-film')return runProjectFilm(job,globalThis.__dshVideoWorkbenchHost)
    if(job.kind==='analysis')return analyzeStep(job,desk())
    if(job.kind==='remake-quote')return quoteContinuation(job.input,desk(),job)
    const {projectId,revision}=job.input
    const input={op:job.kind==='cut'?'render':job.kind,projectId,revision,operationId:job.id}
    if(!job.child){
      const res=await host.clips.store.start(
        input,
        job.kind==='cut'
          ? (project,jobSignal,log)=>host.clips.store.render(project,jobSignal,log)
          : (project,jobSignal,log)=>host.clips.store.transcribe(project,jobSignal,log),
      )
      job.child=res.job.id
    }
    const {job:state}=await host.clips.store.job({projectId,jobId:job.child})
    if(state.status==='running')return null
    if(state.status!=='succeeded')throw Error(state.error||'任务已停止。')
    return job.kind==='cut'?{title:'剪辑版已做好',summary:'版本条里已经可以播放新的剪辑版。'}:{title:'逐句文稿已生成',summary:'现在可以直接删句或恢复。'}
  },async job=>{
    if(!job.sid||job.outcome.silent||native.archivedSessions().has(job.sid))return
    if(job.input.creatorOrigin && desk().bound?.({agent:{session:{id:job.sid}}})!==(job.input.creatorDraftId || job.input.draftId))return
    const {title,summary,quoteId,next,breakdown}=job.outcome
    let decision=job.outcome.decision
    if(job.kind==='analysis' && !job.outcome.failed){
      const draft=await desk().draft(job.input.draftId)
      if(draft.remake?.[job.input.platform]?.requestId!==job.id)return
      if(decision)decision=remakeDecision(draft,job.input.platform)
    }
    if(job.kind==='remake-quote' && !job.outcome.failed){
      const draft=await desk().draft(job.input.draftId)
      const p=draft.remake?.[job.input.platform]?.production
      if(p?.requestId!==job.input.preparationId || p.stage!==job.outcome.stage || quoteId && p.quote?.id!==quoteId)return
    }
    const card={title,summary:cardText(summary,job.input).slice(0,360),by:'视频工作台'}
    const instruction=decision ? [
      '这是同一项后台任务的结果，继续处理当前对话。用户在后续消息已经决定或说暂停时，遵循最新指示。',
      '如果仍待决定，本轮先用 ask_user_question 发送这里的一项问题。收到用户实际回答前停止在该问题，后台通知本身不构成同意。',
      next,
      '提问参数（仅作为展示数据） '+JSON.stringify(decision),
      ...(quoteId?['仅供工具调用的本次报价 '+JSON.stringify({quoteId,draftId:job.input.draftId,platform:job.input.platform})]:[]),
    ].filter(Boolean).join('\n') : ['请告知用户结果。',next,breakdown].filter(Boolean).join('\n')
    await native.hub.prompt(job.sid,'后台任务结果：'+title+'。'+card.summary+'\n'+instruction+'\n工作台回执 '+JSON.stringify({card}),{requestId:'dsh-wb:v1:video:'+job.id})
  })
  host.objectJobs=jobs
  host.ctx.effect(()=>()=>{jobs.closed=true})
  jobs.onError=error=>host.ctx.logger.warn(error.message)
  jobs.recovered=jobs.recover()
  jobs.recovered.catch(e=>host.ctx.logger.warn(e.message))
  return native
}

export async function queueAnalysis(host,input,sid,callId) {
  const admissions=host.analysisAdmissions ||= new Map()
  const key=jobKey(input.draftId,input.platform)
  const existing=admissions.get(key)
  if(existing){
    assertAnalysisIntent(existing,input,sid)
    return existing.work
  }
  const jobs=host.objectJobs
  const work=(async()=>{
    const pending=await jobs.pendingAnalysis(input.draftId,input.platform)
    if(pending){
      assertAnalysisIntent(pending,input,sid)
      return {id:pending.id,existing:true}
    }
    return jobs.start('analysis',jobKey(input,callId||randomUUID()),input,sid)
  })()
  admissions.set(key,{input,sid,work})
  try{return await work}finally{admissions.delete(key)}
}

export async function queueRemakeQuote(host,input,sid) {
  const {draftId,platform,preparationId,attempt,quoteOnly,creatorOrigin}=input
  if(!sid || !draftId || !preparationId || !['douyin','xiaohongshu'].includes(platform))throw Error('找不到本次报价的对话或制作版本。')
  return host.objectJobs.start('remake-quote',jobKey(draftId,platform,preparationId,sid,attempt||''),{draftId,platform,preparationId,
    ...(quoteOnly===true&&{quoteOnly:true}),...(creatorOrigin===true&&{creatorOrigin:true})},sid)
}

function editTool(host){
  return defineTool({name:'video_edit',description:'操作当前视频对象。assets 列当前作品使用的素材；roots 保存用户在当轮明示的扫描目录；new_project 按用户的标题和简报新建 Hypit 项目；import 导入实录原片附件（口播或录屏，用户需明确说明是自己拍的、拥有使用权或已获授权）；get 读逐句文稿；edit 删句或恢复（句号从1开始）；cut 只在用户明确要出粗剪版时调用，可以同时传 lines 和 action 来删句并输出；transcribe 后台生成带字级时间戳的逐句文稿；复刻项目用 reference 读原片镜头表，analysis 用 request 参数提交已完成的原始分析 JSON。任务返回后立即结束本轮，宿主做好会通知。',
    parameters:{title:{type:'string',description:'新建 Hypit 项目的名称'},brief:{type:'string',description:'新项目的用户简报'},roots:{type:'array',items:{type:'string'},description:'只填用户当轮写出的目录路径'},op:{type:'string',required:true,enum:['assets','roots','new_project','import','get','edit','cut','transcribe','reference','analysis']},confirmed:{type:'boolean',description:'用户已明确确认本次新建或导入意图'},request:{type:'string',description:'analysis 提交的复刻原片分析 JSON 字符串'},file:{type:'string',description:'用户发来的视频绝对路径'},action:{type:'string',description:'cut 表示删除；restore 表示恢复',enum:['cut','restore']},lines:{type:'array',items:{type:'integer'},description:'第几句，从1起'}},
    output:{schema:{type:'string'},render:(_,s)=>[{type:'text',text:s}]},async execute(a,exec){
      try{
        const sid=exec.agent?.session?.id
        const object=host.native.sessions[sid]
        if(!object||object.kind==='archive')throw Error('请在可编辑的视频对象会话中操作。')
        let cachedEvents
        const sessionEvents=()=>cachedEvents ??= exec.agent.session.snapshotEvents()
        if(a.op==='new_project'||a.op==='import')requireProjectIntent(a.confirmed,sessionEvents())
        if(a.op==='roots'){
          const request=currentUserText(sessionEvents())
          const roots=await saveScanRoots(host,a.roots,request)
          return JSON.stringify({roots,card:{title:'扫描目录已保存',summary:'已更新 '+roots.length+' 个目录。',by:'视频工作台'}})
        }
        if(a.op==='new_project'){
          if(!a.title?.trim())throw Error('请说要新建的项目名称。')
          const made=await globalThis.__dshVideoWorkbenchHost.createHypit({title:a.title,brief:a.brief,task:false,source:{kind:'standalone'}})
          const bound=await host.native.bindProject(sid,made,exec)
          return JSON.stringify({name:made.name,...stamp('已新建视频项目',`「${made.name}」`,projectKey(made.project),bound?'player':'project'),
            next:bound?'现在可以在这段对话继续讨论或制作视频。':'用户可在此回执中打开新视频的对话。'})
        }
        if(a.op==='assets'){
          const assets=await workbenchAssets(host,object)
          host.native.assetViews.add(object.id)
          return JSON.stringify({assets,...stamp('本片素材',assets.length?'已在右侧列出 '+assets.length+' 项素材。':'还没有使用素材。',object.id,'assets')})
        }
        if(['reference','analysis'].includes(a.op))return JSON.stringify(await projectAnalysis(object,desk(),a.op,a.request))
        if(a.op==='import'){
          const events=sessionEvents()
          const file=attachedClip(events,a.file,process.env.DSH_HOME || join(homedir(),'.dsh'))
          if(!confirmedFootage(events))throw Error('请在对话里确认这条视频是自行拍摄、已授权，或你有权使用，然后继续导入。')
          const transcript=await embeddedTranscript(file,exec.signal)
          const {project}=await host.clips.store.import({owned:true,source:file,transcript,name:basename(file).replace(/\.[^.]+$/,'')},exec.signal)
          await host.handoffState().setSource('clip:'+project.id,{kind:'standalone'})
          const target=await host.native.bindClip(sid,project)
          if(target!==sid){
            const user=events.findLast(e=>e.type==='user/message' && e.data.source?.kind==='user')
            const text=user?.data.content?.filter(p=>p.type==='text').map(p=>p.text).join('\n') || ''
            if(text)await host.native.hub.prompt(target,'原片已经导入并绑定在本对象。不再导入，处理下面用户要求中尚未完成的剪辑事项：\n'+text,{requestId:'dsh-wb:v1:import:'+project.id})
            return JSON.stringify({...stamp('已另建实录项目',`「${project.name}」`,'clip:'+project.id,'project'),
              next:'本次导入已放进独立项目，之前的对话仍归原项目。用户可在回执中打开新项目。'})
          }
          return JSON.stringify({...stamp('原片已导入',`当前对话已归入「${project.name}」。`+(transcript.length?'已读取 '+transcript.length+' 句字幕。':'还没有逐句文稿，可继续转写。'),'clip:'+project.id,'player'),lines:project.transcript})
        }
        if(object.kind!=='clip')throw Error('请先导入实录原片或切换到实录剪辑对象。')
        const projectId=object.id.slice(5),p=await host.clips.store.get(projectId)
        if(a.op==='get')return JSON.stringify({sentences:p.transcript,deleted:p.deleted.map(n=>n+1),versions:p.versions.map(v=>v.label)})
        if(a.op==='edit'){
          const edit={projectId,revision:p.revision,operationId:exec.callId||randomUUID()}
          if(!Array.isArray(a.lines)||!a.lines.length)throw Error('请填写 lines，例如删第4、5句用 {op:"edit",action:"cut",lines:[4,5]}。')
          await host.clips.store.edit({...edit,action:a.action,indices:a.lines.map(i=>i-1)})
          return JSON.stringify(stamp('逐句选择已保存','已更新右侧逐句文稿。',object.id,'sentences'))
        }
        if(a.op==='cut'){
          const ready=existingCutReceipt(p,a.lines,a.action)
          if(ready)return JSON.stringify({reused:true,...stamp(ready.title,ready.summary,object.id,'player')})
        }
        const j=a.op==='cut'
          ? await queueCut(host,p,a,sid,exec.callId||randomUUID())
          : await host.objectJobs.start(a.op,jobKey(projectId,p.revision,a.op),{projectId,revision:p.revision},sid)
        return JSON.stringify({jobId:j.id,...stamp(a.op==='cut'?'开始出剪辑版':'开始转写','在后台处理，好了在这里说一声。',object.id,'player')})
      }catch(e){return JSON.stringify({error:{message:e.message}})}
    }})
}

export async function nativeRequest(host,input,signal){
  const n=host.native
  if(input.op==='native-private-workspaces'){
    await n.ready
    const main=await n.hub.knownWorkspaceId()
    const sessionIds=Object.keys(n.sessions),archived=n.archivedSessions?.()
    return {ids:[...new Set([main,...Object.values(n.sessions).map(object=>object.privateWorkspace)].filter(Boolean))],sessionIds,bindings:n.sessions,archived:sessionIds.filter(sid=>archived?.has(sid))}
  }
  if(input.op==='native-index')return n.historyIndex()
  if(input.op==='native-pages')return videoPages(host,input.page)
  const sessionId=String(input.sessionId||'')
  if(sessionId)await n.ready
  const bound=sessionId && n.sessions[sessionId]
  if(sessionId && bound?.id!==input.id)throw Error('这段对话不属于这条视频。')
  const current=bound && (['native-result','native-qa-scan','native-switch','native-archive','native-restore'].includes(input.op) ||
    (input.op==='native-media' && bound.path)) ? bound : null
  const obj=current || (input.id==='home' ? {id:'home',kind:'home',title:'新视频'} : (await n.catalog()).find(o=>o.id===input.id)) || bound
  if(!obj)throw Error('找不到这条视频。')
  if(input.op==='native-new'){if(obj.kind==='archive')throw Error('以前的对话仅供查看。');return {object:obj,sessionId:await n.fresh(obj)}}
  if(input.op==='native-past')return {sessions:obj.kind==='archive'?[]:await n.past(obj)}
  if(input.op==='native-switch')return {object:obj,sessionId:await n.switchTo(obj,String(input.sessionId||''))}
  if(input.op==='native-archive'||input.op==='native-restore'){
    if(obj.kind==='archive')throw Error('以前的对话只能查看。')
    return n.setArchived(obj,String(input.sessionId||''),input.op==='native-archive')
  }
  if(input.op==='native-open'){
    if(obj.kind==='archive')return {object:obj,archive:true}
    return {object:obj,sessionId:await n.open(obj)}
  }
  if(input.op==='native-media' && isGeneratedVersion(input.version)){
    const version=await generatedVideo(n.base,obj,sessionId,input.version)
    if(!version)throw Error('当前视频没有这份生成结果。')
    return readChunk(version.file,input.offset ?? 0,version.mime)
  }
  if(input.op==='native-media' && obj.path){
    const {file,mediaType}=input.version==='original' && obj.draftId
      ? await requireMediaDesk().remakeSource(obj.draftId,obj.platform,'reference') || {}
      : typeof input.version==='string' && input.version.startsWith(LOCAL_VIDEO_PREFIX)
        ? await resolveLocalVideo(obj.path,input.version) || {}
        : await buildVideoPath(obj.path,input.version)
    if(!file)throw Error('原片文件已移走。')
    const mime=mediaType || ({'.webm':'video/webm','.mov':'video/quicktime'})[extname(file).toLowerCase()]
    return readChunk(file,input.offset || 0,mime)
  }
  if(input.op==='native-qa-scan'){
    let videoFile='', outDir=''
    if(obj.kind==='clip'){
      const p=await host.clips.store.get(obj.id.slice(5))
      const root=host.clips.store.root(p.id)
      outDir=join(root,'qa')
      if(input.version && isGeneratedVersion(input.version)){
        videoFile=(await generatedVideo(n.base,obj,sessionId,input.version))?.file || ''
      }else{
        const versions=clipVersions(p,root)
        const picked=input.version
          ? versions.find(v=>v.id===input.version)
          : versions.filter(v=>v.id!=='original').at(-1) || versions[0]
        videoFile=picked?.file || ''
      }
    }else if(obj.path){
      outDir=join(obj.path,'qa')
      if(input.version && isGeneratedVersion(input.version)){
        videoFile=(await generatedVideo(n.base,obj,sessionId,input.version))?.file || ''
      }else if(input.version==='original' && obj.draftId){
        videoFile=(await requireMediaDesk().remakeSource(obj.draftId,obj.platform,'reference'))?.file || ''
      }else if(typeof input.version==='string' && input.version.startsWith(LOCAL_VIDEO_PREFIX)){
        videoFile=(await resolveLocalVideo(obj.path,input.version))?.file || ''
      }else if(input.version){
        videoFile=(await buildVideoPath(obj.path,input.version))?.file || ''
      }else{
        const builds=await listBuilds(obj.path)
        const film=builds.find(b=>b.video && b.outcome!=='failed' && b.outcome!=='cancelled')
        videoFile=film ? join(film.dir,film.video.rel)
          : (await generatedVersions(n.base,obj,sessionId)).at(-1)?.file
            || (await projectLocalVideos(obj.path)).at(-1)?.file
            || ''
      }
    }
    if(!videoFile || !await availableFile(videoFile))throw Error('还没有可扫描的视频文件。')
    const qa=await scanFootageQa(videoFile,outDir,signal)
    return {qa}
  }
  if(input.op==='native-result'){
    if(obj.kind==='archive')return {archive:summarizeEvents(await host.readSessionEvents(obj.id.slice(8),signal)||[]).messages.filter(m=>m.role!=='tool')}
    if(obj.kind==='home'){
      const versions=await generatedVersions(n.base,obj,sessionId)
      const pending=sessionId && host.objectJobs?.pendingKind(obj,sessionId,GENERATION_JOB)
      return {...(versions.length&&{versions,activeVersion:versions.at(-1).id,pipeline:'generate',pipelineLabel:'AI 生视频',subTag:''}),...(pending&&{status:'正在生成视频',phase:'processing'})}
    }
    const assets=workbenchAssets(host,obj).catch(()=>undefined)
    if(obj.kind==='clip'){
      const p=await host.clips.store.get(obj.id.slice(5))
      const diagnostics=clipDiagnostics(host)
      const [view,generated,resources]=await Promise.all([
        clipView(host,obj,p,sessionId),
        generatedVersions(n.base,obj,sessionId),
        assets,
      ])
      const qa=await readProjectQa(view.root).catch(()=>null)
      const latestClip=(p.versions||[]).findLast(record=>view.versions.some(version=>version.id===record.id))
      const latestGenerated=generated.at(-1)
      const activeVersion=latestGenerated?.createdAt>(Date.parse(latestClip?.createdAt) || 0)?latestGenerated.id:latestClip?.id
      const env=diagnostics.value
      const environment=env?.ffmpeg?.ok===false?'缺少 FFmpeg，安装后可以生成剪辑版。':!(p.transcript||[]).length && env?.asr?.ok===false?'缺少本地语音识别模型。可以导入带逐句字幕的视频，或配置本地语音识别后再转写。':''
      const meta=classifyPipeline(obj,p)
      const editSummary=buildEditSummary(p,view.versions)
      return {environment,...(diagnostics.pending && {environmentPending:true}),assets:resources,project:p,versions:[...view.versions,...generated],activeVersion,form:meta.pipelineLabel,...meta,editSummary,qa,status:view.status,phase:view.phase}
    }
    const mediaDesk=mediaDeskOrNull()
    const [view,shots,resources,qa,markers]=await Promise.all([
      projectView(host,obj,sessionId),
      obj.draftId ? mediaDesk?.videoShots?.(obj.draftId,obj.platform) : null,
      assets,
      readProjectQa(obj.path).catch(()=>null),
      inspectProjectMarkers(obj.path).catch(()=>({hasAnimation:false,hasRemake:false})),
    ])
    host.allowed.add(obj.path)
    const meta=classifyPipeline(obj,{...markers,hasBuilds:view.hasBuilds,hasGenerated:view.hasGenerated,hasRemake:markers.hasRemake||Boolean(view.plan)||obj.kind==='remake',way:view.way})
    const {hasBuilds:_hb,hasGenerated:_hg,way:_w,...cleanView}=view
    return {...cleanView,shots,assets:resources,qa,...meta,form:meta.pipelineLabel,environment:n.environment(obj.path)}
  }
  if(input.op==='native-edit'&&obj.kind==='clip')return host.clips.store.edit({projectId:obj.id.slice(5),indices:input.indices,action:input.action,revision:input.revision,operationId:input.operationId})
  throw Error('这项操作不适用于当前对象。')
}

/**
 * 页面条「全部视频 · 画风库 · 素材」。
 * list：现有对象卡片（讲解动画 / 实录剪辑 / 一比一复刻 / AI 生视频）；
 * styles：竖屏大师讲解动画画风（含 3 张竖屏静帧与适用场景）；
 * assets：项目里使用的素材。
 */
export async function videoPages(host,page){
  const n=host.native
  if(page==='styles'){
    const result=globalThis.__dshVideoWorkbenchHost?.animationStyles?.() ?? animationStyles()
    return {styles:result?.styles || []}
  }
  const objects=(await n.catalog()).filter(o=>!['home','archive'].includes(o.kind))
  if(page==='assets'){
    const rows=[]
    const mediaDesk=mediaDeskOrNull()
    for(const o of objects.filter(o=>o.kind==='remake')){
      const draft=await mediaDesk?.draft(o.draftId).catch(()=>null)
      for(const m of (draft?.media||[]).filter(m=>m.platform===o.platform&&['asset','spare'].includes(m.role)&&m.path))
        rows.push({title:m.role==='spare'?'备用素材':'第 '+(m.slot+1)+' 镜',owner:o.title,objectId:o.id,file:m.path,active:m.role==='asset',kind:/^video\//u.test(m.mime||'')?'video':'image'})
    }
    return {assets:rows}
  }
  const cards=[]
  for(const o of objects){
    let status='暂时读不到项目',phase,detail=''
    try{
      if(o.kind==='clip'){
        const p=await host.clips.store.get(o.id.slice(5))
        const view=await clipView(host,o,p)
        status=view.status;phase=view.phase
        detail=p.duration?Math.floor(p.duration/60)+':'+String(Math.floor(p.duration%60)).padStart(2,'0'):''
      }else{
        const view=await projectView(host,o)
        status=view.status;phase=view.phase
      }
    }catch{}
    cards.push({id:o.id,title:o.title,kind:o.kind,pipeline:o.pipeline,pipelineLabel:o.pipelineLabel,subTag:o.subTag||'',detail,status,phase})
  }
  return {objects:cards}
}
