import test from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deskRules, installDeskRules, rulesDigest } from '../src/desk-instructions.js'

test('workspace instructions are versioned and installed only in the requested data directory', async t => {
  const root = await mkdtemp(join(tmpdir(),'desk-rule-'))
  t.after(() => rm(root,{recursive:true,force:true}))
  const folder = join(root,'creator','conversations')
  assert.deepEqual((await Promise.all([installDeskRules(folder),installDeskRules(folder)])).sort(),['current','installed'])
  assert.equal(await readFile(join(folder,'AGENTS.md'),'utf8'),deskRules)
  assert.match(rulesDigest,/^[a-f0-9]{64}$/)
  assert.match(deskRules,/专业子会话只执行收到的一单/)
  assert.deepEqual(await readdir(root),['creator'])
  await writeFile(join(folder,'AGENTS.md'),'本地规则')
  assert.equal(await installDeskRules(folder),'custom')
  assert.equal(await readFile(join(folder,'AGENTS.md'),'utf8'),'本地规则')
  assert.deepEqual(await readdir(folder),['AGENTS.md'])
})

import { draftContext } from '../src/desk-instructions.js'
test('current context follows draft, role, platform, receipt and input', () => {
  assert.match(draftContext({kind:'desk'}),/尚未绑定/)
  assert.match(draftContext({kind:'study'}),/选题拆解/)
  const row = {platform:'douyin',base:'v1',sessionId:'parent',status:'pending',childId:'child',role:'page',slot:0}
  const draft = {id:'a',platform:'douyin',imageDelegations:[row, {...row,childId:'foreign',platform:'xiaohongshu'}]}
  const state = () => JSON.parse(draftContext(draft,'parent').split('\n').at(-1))
  assert.deepEqual(state().tasks.map(j => [j.task,j.slot,j.originalSession,j.input]),[['child',0,true,createHash('sha256').update('v1').digest('hex')]])
  assert.equal(state().narrationRegistered,false)
  draft.imageDelegations = [{...row,status:'history',sessionId:'old'}]
  assert.equal(state().tasks[0].state,'history')
  assert.equal(state().tasks[0].originalSession,false)
  draft.remake = {douyin:{audio:{narration:{file:'x',stale:true}}}}
  assert.equal(state().narrationRegistered,false)
  draft.kinds = {douyin:{form:'video',way:'clone'}}
  assert.equal(state().filmWay,'clone')
  draft.videos = {'douyin:clone':{path:'/legacy.mp4',at:'2020-01-01'}}
  assert.equal(state().filmVersion,1)
  draft.imageDelegations = Array(10).fill(row)
  assert.equal(state().tasks.length,3)
})
