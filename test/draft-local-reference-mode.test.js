import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeskStore } from '../src/desk.js'

test('local reference permits replicate on its own platform and keeps other source checks', async t => {
  const dir = await mkdtemp(join(tmpdir(),'desk-reference-'))
  t.after(() => rm(dir,{recursive:true,force:true}))
  const desk = new DeskStore(dir), p = 'douyin'
  const {id} = await desk.openDraft({title:'local',platform:p})
  await assert.rejects(desk.setMode(id,'replicate',p),{code:'NO_SOURCE'})
  const file = join(dir,'source.mp4'); await writeFile(file,'existing')
  await desk.saveReference(id,p,{file, name:'test.mp4',shots:[{frame:Buffer.from('frame')}]})
  assert.equal((await desk.setMode(id,'replicate',p)).mode,'replicate')
  await assert.rejects(desk.setMode(id,'replicate','xiaohongshu'),{code:'NO_SOURCE'})
  await assert.rejects(desk.setMode(id,'imitate',p),{code:'NO_SOURCE'})
  const ref = (await desk.draft(id)).refs[p]
  await rm(ref.video)
  await assert.rejects(desk.setMode(id,'replicate',p),{code:'NO_SOURCE'})
  assert.equal((await desk.setMode(id,'original',p)).mode,'original')
})
