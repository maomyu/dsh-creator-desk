import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout } from 'node:timers/promises'
import { analyzeReady, verifyVideo } from '../src/analyze/index.js'
import { Making } from '../src/making.js'

const exec = promisify(execFile)

test('拒绝不完整视频并在后台生成一份共享的可播放 WebM', async t => {
  const tools = await analyzeReady()
  if (!tools.ready) return t.skip(tools.reason)
  const directory = await mkdtemp(join(tmpdir(),'desk-playback-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const original = join(directory, 'origin.mp4')
  await exec(tools.ffmpeg,['-v','error','-f','lavfi','-i','color=c=orange:s=72x128:d=1',
    '-c:v','mpeg4','-movflags','+faststart',original])
  const truncated = join(directory, 'broken.mp4')
  const data = await readFile(original)
  await writeFile(truncated, data.subarray(0, 740))
  await verifyVideo(original)
  await assert.rejects(verifyVideo(truncated), { code: 'PROCESS_FAILED' })

  const draft = { platform:'douyin', kinds:{ douyin:{ form:'video',way:'clone' } },
    refs:{ douyin:{ video:original, shots: [{ start:0 }] } }, media:[] }
  const making = new Making({ desk: { draft: async () => draft }, directory })
  const request = () => making.videoPlayback({ draftId:'draft',platform:'douyin',assetId:'reference' })
  assert.deepEqual(await Promise.all([request(),request()]),[{pending:true},{pending:true}])
  let result = {}
  for (let i = 0; i < 100 && !result.file; i++) {
    await setTimeout(30)
    result = await request()
    assert.equal(result.error, undefined)
  }
  assert.ok(result.file?.endsWith('.webm'))
  await verifyVideo(result.file)
  assert.equal((await readdir(join(directory,'cache','video-preview'))).length,1)
  assert.deepEqual(await request(),result)
})
