import {readFile} from 'node:fs/promises'
import {basename,join} from 'node:path'
import {readProjectDetail} from './store.js'
import {atomic} from './talking-head/store.js'
import {jobKey} from './object-jobs.js'
import {listBuilds} from './hypit-films.js'
import {videoCard,videoDecision} from './video-card.js'

const receiptFile=(host,obj,key)=>join(host.native.base,'project-quotes',jobKey(obj.id,key)+'.json')
export async function projectBuild(host,object,args,sid,api=globalThis.__dshVideoWorkbenchHost){
  const project=object.path
  const show={kind:'video',id:object.id,part:'player'}
  if(args.op==='state')return {builds:(await listBuilds(project)).map(b=>({id:b.id,status:b.outcome})),show}
  if(args.op==='quote'){
    const detail=await readProjectDetail(project)
    const runs=detail.runs||[]
    const chosen=args.run?runs.find(r=>r.rel===args.run):runs.length===1?runs[0]:null
    if(!chosen){
      const choices=runs.slice(0,3).map((run,index)=>({label:`制作清单 ${index+1} · ${basename(run.rel)}`,description:'检查并报价这份清单'}))
      if(runs.length>3)choices.push({label:'选其他清单',description:'告诉我想报价的清单名称'})
      if(runs.length===1)choices.push({label:'先不报价',description:'保留当前项目'})
      return {canBuild:false,summary:runs.length?'有多种清单选择。':'这个项目还没有制作清单，先在当前项目里完成编排。',
        ...(choices.length && {decision:videoDecision('video-run', '给哪份制作清单报价？',choices),
          runs:runs.slice(0,40).map(run=>run.rel),next:'现在调用 ask_user_question 让用户选择。选择后再给对应清单报价。'})}
    }
    const result=await api.remakeQuote({project,run:chosen.rel})
    if(result.canBuild && result.quoteId)await atomic(receiptFile(host,object,result.quoteId),{run:chosen.rel})
    return videoCard('video_build',args,{...result,objectTitle:object.title,project,show})
  }
  if(args.op==='start'){
    if(args.confirmed!==true || !args.quoteId)throw Error('请先确认这版报价。')
    const q=await readFile(receiptFile(host,object,args.quoteId),'utf8').then(JSON.parse).catch(()=>null)
    if(!q)throw Error('这份报价不属于当前项目，请重新报价。')
    const job=await host.objectJobs.start('project-film',jobKey(project,args.quoteId),{project,run:q.run,quoteId:args.quoteId},sid)
    return videoCard('video_build',args,{jobId:job.id,started:true,show})
  }
  if(args.op==='accept'){
    const builds=(await listBuilds(project)).filter(b=>b.video&&b.outcome==='complete').reverse()
    const v=builds[(args.version||builds.length)-1];if(!v)throw Error('还没有可采用的成片。')
    await atomic(receiptFile(host,object,'adopted'),{id:v.id})
    return videoCard('video_build',args,{accepted:true,show})
  }
  throw Error('无法识别这项制作操作。')
}
export async function adoptedBuild(host,object){
  return (await readFile(receiptFile(host,object,'adopted'),'utf8').then(JSON.parse).catch(()=>null))?.id
}
export async function runProjectFilm(job,api){
  const {project,run,quoteId}=job.input
  if(!job.child){
    const submitted=await api.remakeBuild({project,run,quoteId,confirmed:true})
    if(submitted.status==='failed')throw Error(submitted.summary||'制作提交失败。')
    if(!submitted.id)return null
    job.child=submitted.id
  }
  const state=await api.remakeBuildState({project,buildId:job.child})
  if(['failed','cancelled'].includes(state.status))throw Error(state.summary||'制作已停止。')
  return state.status==='complete'?{title:'成片已做好',summary:'可以在版本条里播放。'}:null
}
