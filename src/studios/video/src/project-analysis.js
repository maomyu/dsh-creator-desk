import {readFile,realpath,rename,writeFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {randomUUID} from 'node:crypto'

/** Only the analysis target reserved by the desk may be written by the native project conversation. */
export async function projectAnalysis(object,desk,op,content) {
  if(!object?.draftId || !object.path)throw Error('该会话没有待写入的复刻分析。')
  const d=await desk.draft(object.draftId),job=d.remake?.[object.platform]
  if(!job || job.project!==object.path || !/^[a-f0-9-]{32,64}$/i.test(job.requestId))throw Error('当前分析已失效，请回到最新方案。')
  const root=await realpath(object.path),folder=join(root,'notes','remake',job.requestId)
  if(await realpath(folder)!==folder || job.manifest!=='notes/remake/'+job.requestId+'/analysis.json')throw Error('方案位置与本次任务不符。')
  if(op==='reference'){
    const file=join(root,'references','分镜.md')
    if(await realpath(file)!==file)throw Error('原片的分镜文件路径不正确。')
    return {shots:await readFile(file,'utf8'),brief:job.brief}
  }
  const plan=JSON.parse(content)
  if(!Array.isArray(plan.shots) || !plan.shots.length)throw Error('分析必须包含原片的逐镜方案。')
  const file=join(folder,'analysis.json')
  const tmp=join(dirname(file),randomUUID()+'.tmp')
  await writeFile(tmp,JSON.stringify({...plan,requestId:job.requestId}),{flag:'wx',mode:0o600})
  await rename(tmp,file)
  return {card:{title:'逐镜方案已写入',summary:'共 '+plan.shots.length+' 镜。',by:'视频工作台'},show:{kind:'draft',id:object.draftId,part:'shots'}}
}
