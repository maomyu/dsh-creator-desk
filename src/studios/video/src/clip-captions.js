import {run,executable} from './talking-head/process.js'
export function parseSrt(text) {
  const time=s=>s.split(':').reduce((v,n)=>v*60+Number(n.replace(',','.')),0)
  return String(text).trim().split(/\r?\n\s*\r?\n/).flatMap(cue=>{
    const found=cue.match(/(?:^|\n)(\d+:\d+:\d+[.,]\d+)\s*-->\s*(\d+:\d+:\d+[.,]\d+)[^\n]*\n([\s\S]+)/)
    return found?[{start:time(found[1]),end:time(found[2]),text:found[3].replace(/<[^>]+>/g,'').trim()}]:[]
  })
}
export async function embeddedTranscript(file,signal) {
  const streams=await run(executable('ffprobe'),['-v','error','-select_streams','s','-show_entries','stream=codec_name','-of','csv=p=0',file],{signal})
  const index=streams.trim().split(/\r?\n/).findIndex(s=>['mov_text','subrip','srt','ass','webvtt'].includes(s.trim()))
  if(index<0)return []
  return parseSrt(await run(executable('ffmpeg'),['-nostdin','-v','error','-i',file,'-map','0:s:'+index,'-f','srt','pipe:1'],{signal}))
}
