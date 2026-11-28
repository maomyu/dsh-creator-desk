import { createHash, randomUUID } from 'node:crypto'
import { link, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const problem = (code,message) => Object.assign(new Error(message),{code})
export class ProductionJobs {
  constructor({directory, service, notify, interval = 2000}) {
    Object.assign(this,{directory,service,notify,interval})
    this.running = new Map()
    this.stopped = false
  }
  file(id) { return join(this.directory,id+'.json') }
  async save(job, first=false) {
    await mkdir(this.directory,{recursive:true,mode:0o700})
    const tmp = this.file(job.jobId)+'.'+randomUUID()
    await writeFile(tmp,JSON.stringify(job),{mode:0o600})
    try {
      if (first) await link(tmp,this.file(job.jobId))
      else await rename(tmp,this.file(job.jobId))
    } finally { await unlink(tmp).catch(()=>{}) }
  }
  async start(input) {
    if (!input.quoteId || input.confirmed !== true) throw problem('CONFIRM_QUOTE','请先确认本次报价。')
    const jobId = createHash('sha256').update(input.quoteId).digest('hex')
    const job = {jobId,quoteId:input.quoteId,draftId:input.draftId,platform:input.platform,sessionId:input.sessionId,stage:'pending'}
    const service=this.service()
    if (!service) throw problem('NO_DESK','请启用自媒体工作台。')
    await service.validateStart(job)
    try { await this.save(job,true) } catch(e) {
      if (e.code==='EEXIST') throw problem('ALREADY_STARTED','这份报价已经开工，请查看原任务。')
      throw e
    }
    this.launch(job)
    return {jobId}
  }
  async recover() {
    const files=await readdir(this.directory).catch(e=>{if(e.code==='ENOENT')return [];throw e})
    for (const file of files.filter(f=>/^[a-f0-9]{64}\.json$/.test(f))) {
      const job=JSON.parse(await readFile(join(this.directory,file),'utf8'))
      if (!job.reported) this.launch(job)
    }
  }
  launch(job) {
    if (this.running.has(job.jobId)||this.stopped) return
    const work=Promise.resolve().then(()=>this.work(job)).finally(()=>this.running.delete(job.jobId))
    this.running.set(job.jobId,work)
    work.catch(()=>{}) // the persisted receipt is also retried when this host next starts
  }
  async work(job) {
    while (!this.stopped) {
      const svc=this.service()
      if (!svc) { await delay(this.interval);continue }
      if (job.stage==='pending') {
        try {
          const state=await svc.advanceJob(job)
          if (state==='review'||state==='accepted') {
            await svc.attachJobFilm(job)
            job.stage='complete'
          } else if (state==='idle') throw problem('REMAKE_CHANGED','原稿已经变化，本次成片未覆盖新版。')
          else if (state==='failed') throw problem('BUILD_FAILED','制作失败，请查看此稿的制作进度。')
        } catch(e) {
          if (!['BUSY','build-unconfirmed','STATUS_UNAVAILABLE'].includes(e.code)) {
            job.stage='failed';job.reason=e.message
            await svc.failJob?.(job,e.message)
          }
        }
        if (job.stage!=='pending') await this.save(job)
      }
      if (job.stage!=='pending') {
        try { await this.notify(job) } catch(e) {
          if(!['SESSION_GONE','session/not-found'].includes(e.code)) {await delay(this.interval);continue}
        }
        job.reported=true;await this.save(job);return
      }
      await delay(this.interval)
    }
  }
  stop() { this.stopped=true }
}
