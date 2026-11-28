import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {jobKey} from './object-jobs.js'
import {clipVersions} from './native-objects.js'

/** Receipt for a cut that is already on disk, so the original audio is not encoded again. */
export function existingCutReceipt(project, lines) {
  const indices = (lines || []).map(line => line - 1)
  if (!indices.length || indices.some(index => !project.deleted?.includes(index))) return null
  const cut = clipVersions(project, '').filter(version => /^剪辑 v/u.test(version.label || '')).at(-1)
  if (!cut) return null
  const seconds = Math.round(Number(cut.duration) || 0)
  const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  return { title: cut.label, summary: `${clock} · 删了 ${project.deleted.length} 句 · 原声不重编码` }
}

export async function queueCut(host,project,args,sid,operationId) {
  let current=project
  if(args.lines!==undefined){
    if(!Array.isArray(args.lines)||!args.lines.length)throw Error('请指定要删除或恢复的句子。')
    const indices=args.lines.map(line=>line-1)
    if(args.lines.some(line=>!Number.isSafeInteger(line)) || indices.some(i=>!project.transcript[i]))throw Error('部分句子不存在，请核对当前逐句文稿。')
    const action=args.action || 'cut'
    if(!['cut','restore'].includes(action))throw Error('请选择删除或恢复。')
    if(indices.some(i=>project.deleted.includes(i)!==(action==='cut'))){
      const result=await host.clips.store.edit({projectId:project.id,revision:project.revision,operationId,indices,action})
      current=result.project
    }
  }
  if(!current.deleted.length)throw Error('当前版没有删句，原片已保留全部内容。要出删减版，请指定要删的句子。')
  const input={projectId:current.id,revision:current.revision}
  return host.objectJobs.start('cut',jobKey(current.id,current.revision,'cut'),input,sid)
}

export async function clipQuote(clips,project) {
  const root=clips.store.root(project.id)
  const directory=project.creativeDirectory || 'creative'
  const files=['project.json','index.html','timeline.json','scene-plan.json']
  const inputs=await Promise.all(files.map(f=>readFile(join(root,directory,f)).catch(e=>{if(e.code==='ENOENT')return '';throw e})))
  if(!inputs[0])throw Error('还没有整片工程，先在对话里确定画风和编排，再生成制作方案。')
  const doctor=await clips.dispatch({op:'studio',command:'doctor',projectId:project.id})
  let env;try{env=JSON.parse(doctor.output)}catch{throw Error('无法核实本机整片渲染环境，请检查本地渲染依赖。')}
  if(!env.ready)throw Error('本地整片渲染环境尚未就绪。请先补齐渲染依赖，再重新报价。')
  const quoteId=jobKey('local-film',project.id,project.revision,...inputs.map(b=>jobKey(String(b))))
  return {quoteId,summary:'使用本版原片、已有画面和本地渲染，不调用付费生成，费用为 0。时长取决于机器和视频长度。'}
}

export async function runClipFilm(job,host) {
  const projectId=job.input.projectId
  const p=await host.clips.store.get(projectId)
  if(!job.child){
    if((await clipQuote(host.clips,p)).quoteId!==job.input.quoteId)throw Error('本版素材或编排已变更，请重新报价。')
    const started=await host.clips.dispatch({projectId,op:'studio',command:'run',revision:p.revision,operationId:job.id})
    job.child=started.job.id
  }
  const {job:state}=await host.clips.store.job({projectId,jobId:job.child})
  if(state.status==='running')return null
  if(state.status!=='succeeded')throw Error(state.error || '本地制作已停止。')
  await host.clips.dispatch({op:'adopt',projectId,revision:p.revision,operationId:job.id+'-adopt'})
  return {title:'成片已做好',summary:'成片已挂回当前视频，打开版本条即可播放。'}
}

