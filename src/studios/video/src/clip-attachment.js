import {basename,join} from 'node:path'

/** DSH stores a verified attachment identity in the user event, independently of the model's path. */
export function attachedClip(events,requested,base) {
  const matches=[]
  for(const {type,data} of events){
    if(type!=='user/message'||data.source?.kind!=='user')continue
    for(const part of data.content||[]){
      const a=part.attachment, digest=a?.attachmentId?.match(/^sha256:([a-f0-9]{64})$/)?.[1]
      if(part.type!=='file'||!digest||!a.name||a.name!==basename(a.name)||!(/\.(mp4|mov|m4v|webm|mkv)$/i.test(a.name)))continue
      const file=join(base,'attachments','v1','files',digest.slice(0,2),digest,a.name)
      if(requested===file)return file
      matches.push(file)
    }
  }
  if(!requested && matches.length===1)return matches[0]
  throw Error('请把所选原片拖进当前对话。')
}
