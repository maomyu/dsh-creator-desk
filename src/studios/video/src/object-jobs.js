import {createHash,randomUUID} from 'node:crypto'
import {mkdir,readFile,readdir,link,unlink,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as pause} from 'node:timers/promises'
import {atomic} from './talking-head/store.js'

export function jobKey(...parts) {return createHash('sha256').update(JSON.stringify(parts)).digest('hex')}
export function assertAnalysisIntent(job,input,sid) {
  const prior=job.input
  // Older adapters can supply just a status id. Never acknowledge new arguments on that basis.
  const comparable=v=>[v.original||'',v.brief||'',v.assets||[],!!v.analysisOnly,!!v.creatorOrigin]
  const same=prior ? job.sid===sid && JSON.stringify(comparable(prior))===JSON.stringify(comparable(input)) &&
    (!prior.boundReference || prior.boundReference===input.boundReference) :
    !input.original && !input.brief && !input.assets.length && !input.analysisOnly
  if(!same)throw Object.assign(new Error('原片正在分析。'),{code:'BUSY'})
}
const terminalPhase=outcome=>outcome?.failed?'failed':outcome?'complete':''

// A job records its origin before running. Delivery is retried with the same native request ID.
export class ObjectJobs {
  constructor(directory,step,notify,interval=1200) {
    Object.assign(this,{directory,step,notify,interval});this.work=new Map();this.jobs=new Map();this.latestResults=new Map()
  }
  finishedAt(sid) {return this.latestResults.get(sid) || 0}
  recordResult(job) {
    if(job.sid && job.outcome && job.finishedAt>this.finishedAt(job.sid))this.latestResults.set(job.sid,job.finishedAt)
  }
  async start(kind,key,input,sid) {
    const id=jobKey(kind,key),file=join(this.directory,id+'.json')
    await mkdir(this.directory,{recursive:true})
    const job={id,kind,input,sid,phase:'queued',startedAt:Date.now()}
    const tmp=file+'.'+randomUUID()
    await writeFile(tmp,JSON.stringify(job),{mode:0o600})
    try {await link(tmp,file)}
    catch(e){
      if(e.code!=='EEXIST')throw e
      const stored=await this.read(id)
      if(!stored)throw e
      return {id,existing:true}
    }
    finally {await unlink(tmp)}
    this.launch(job);return {id}
  }
  async read(id) {
    if(!/^[a-f0-9]{64}$/u.test(id))return null
    const current=this.jobs.get(id)
    if(current)return current
    const file=id+'.json'
    const text=await readFile(join(this.directory,file),'utf8').catch(error=>{
      if(error.code==='ENOENT')return null
      throw error
    })
    if(text===null)return null
    let job
    try {job=JSON.parse(text)}
    catch(error){if(!(error instanceof SyntaxError))throw error}
    if(job?.id!==id || typeof job.kind!=='string' || !job.input || typeof job.input!=='object' || Array.isArray(job.input))
      throw Object.assign(new Error('视频任务记录损坏：'+file),{code:'CORRUPT_JOB'})
    return job
  }
  async readForScan(id) {
    try {return await this.read(id)}
    catch(error){
      if(error.code!=='CORRUPT_JOB')throw error
      if(this.onError)this.onError(error)
      else console.warn(error.message)
      return null
    }
  }
  async latest(match) {
    const files=await readdir(this.directory).catch(error=>{if(error.code!=='ENOENT')throw error;return []})
    let latest=null
    for(const file of files){
      if(!/^[a-f0-9]{64}\.json$/u.test(file))continue
      const job=await this.readForScan(file.slice(0,-5))
      if(job && match(job) && (!latest || job.startedAt>=latest.startedAt))latest=job
    }
    return latest
  }
  async checkpoint(job) { await atomic(join(this.directory,job.id+'.json'),job) }
  async recover() {
    for(const file of await readdir(this.directory).catch(e=>{if(e.code==='ENOENT')return [];throw e})){
      if(!/^[a-f0-9]{64}\.json$/.test(file))continue
      const path=join(this.directory,file),job=await this.readForScan(file.slice(0,-5))
      if(!job)continue
      const phase=terminalPhase(job.outcome)
      if(phase && phase!==job.phase){job.phase=phase;await atomic(path,job)}
      this.recordResult(job)
      if(!job.delivered)this.launch(job)
    }
  }
  launch(job) {
    if(this.work.has(job.id))return
    this.jobs.set(job.id,job)
    const work=this.run(job).finally(()=>{this.jobs.delete(job.id);this.work.delete(job.id)})
    this.work.set(job.id,work);work.catch(e=>this.onError?.(e))
  }
  async pendingAnalysis(draftId, platform) {
    await this.recovered
    let latest
    for (const job of this.jobs.values()) {
      if (job.kind === 'analysis' && !job.outcome && job.input.draftId === draftId &&
          job.input.platform === platform && (!latest || job.startedAt >= latest.startedAt)) latest = job
    }
    return latest
  }
  pendingKind(object,sessionId,kind) {
    for (const job of this.jobs.values()) {
      if(job.outcome || (sessionId && job.sid!==sessionId) || (kind && job.kind!==kind))continue
      const input=job.input
      if((input.objectId && object.id===input.objectId)
        || (object.kind==='clip' && object.id==='clip:'+input.projectId)
        || (object.draftId && object.draftId===input.draftId && object.platform===input.platform)
        || (object.path && object.path===input.project))return job.kind
    }
    return ''
  }
  async run(job) {
    const file=join(this.directory,job.id+'.json')
    while(!this.closed){
      if(!job.outcome){
        const before=JSON.stringify(job)
        try {job.outcome=await this.step(job)}
        catch(error){job.outcome={failed:true,title:'任务未完成',summary:error.message}}
        job.phase=terminalPhase(job.outcome)||'running'
        if(job.outcome)job.finishedAt=Date.now()
        if(before!==JSON.stringify(job))await atomic(file,job)
        this.recordResult(job)
      }
      if(job.outcome){
        try {await this.notify(job);job.delivered=true;await atomic(file,job);return}
        catch(error){if(error.code==='SESSION_GONE'){job.delivered=true;await atomic(file,job);return}}
      }
      await pause(this.interval)
    }
  }
}
