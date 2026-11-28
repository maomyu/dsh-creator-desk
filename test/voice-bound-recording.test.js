import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, copyFile, link, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sameBoundRecording } from '../src/studios/voice/src/voice-tools.js'
test('match bound recording across copy and hard link without accepting an unrelated source', async t => {
  const dir = await mkdtemp(join(tmpdir(),'bound-recording-'))
  t.after(() => rm(dir,{recursive:true,force:true}))
  const src = join(dir,'source.mp4'), copy = join(dir,'copy.mp4'), alias = join(dir,'link.mp4')
  await writeFile(src,'exact bytes'); await copyFile(src,copy); await link(src,alias)
  assert.equal(await sameBoundRecording(src,src),true)
  assert.equal(await sameBoundRecording(copy,src),true)
  assert.equal(await sameBoundRecording(alias,src),true)
  await writeFile(copy,'other bytes'); assert.equal(await sameBoundRecording(copy,src),false)
  await writeFile(copy,'short'); assert.equal(await sameBoundRecording(copy,src),false)
  assert.equal(await sameBoundRecording(join(dir,'missing'),src),false)
  assert.equal(await sameBoundRecording(dir,src),false)
  assert.equal(await sameBoundRecording('relative.mp4',src),false)
})
