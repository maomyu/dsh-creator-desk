import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {analyzeReady,analyzeVideo} from '../src/analyze/index.js'
const exec=promisify(execFile)
test('完整读取超过20KB的逐帧日志，保留片头切镜', async t=>{
 const tools=await analyzeReady();if(!tools.ready)return t.skip('ffmpeg unavailable')
 const dir=await mkdtemp(join(tmpdir(),'desk-scene-stream-'));try{
  const file=join(dir,'early-cut.mp4')
  await exec(tools.ffmpeg,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=black:s=96x160:r=60:d=2','-f','lavfi','-i','color=white:s=96x160:r=60:d=10','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-c:v','libx264','-pix_fmt','yuv420p',file])
  const out=await analyzeVideo(file,{tools,transcribe:false})
  assert.equal(out.shots.length,2)
  assert.equal(out.shots[0].start,0)
  assert.ok(Math.abs(out.shots[0].end-2)<0.05)
  assert.ok(Math.abs(out.shots[1].end-12)<0.05)
  assert.ok(out.shots.every(s=>s.frame.length>100))
 }finally{await rm(dir,{recursive:true,force:true})}
})
