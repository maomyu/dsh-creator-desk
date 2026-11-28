import assert from 'node:assert/strict'
import test from 'node:test'
import { guideForSkill, skillReceipt, stageSkill } from '../src/stage-skills.js'

test('dispatch existing media by role while reads, cancellation and independent commands keep their behavior', () => {
  for (const [tool,skill] of [['desk_delegate_voice','voice-narrate'],['desk_delegate_image','pictures'],['desk_delegate_video','video-assets']]) {
    assert.equal(stageSkill(tool,{file:'existing'}),'dshdesk-'+skill)
    assert.equal(stageSkill(tool,{}),undefined)
    assert.match(guideForSkill('dshdesk-'+skill),new RegExp(tool))
  }
  assert.equal(stageSkill('voice_separate',{op:'start'}),'dshdesk-voice-separate')
  assert.equal(stageSkill('voice_separate',{op:'cancel'}),undefined)
  assert.equal(stageSkill('video_remake',{op:'shot'}),'dshdesk-video-shot')
  assert.equal(stageSkill('video_remake',{op:'state'}),undefined)
  assert.equal(stageSkill('desk_check',{}),undefined)
})
test('effective content, source and resource directory all participate in the loaded version', () => {
  const skill = {name:'dshdesk-video-remake',content:'user instructions',provider:'custom',resourceBase:{kind:'directory',path:'/a'}}
  for(const change of [{content:'new'}, {provider:'local'}, {resourceBase:{kind:'directory',path:'/b'}}]) {
    assert.notEqual(skillReceipt(skill).digest,skillReceipt({...skill,...change}).digest)
  }
  assert.equal(skillReceipt({...skill,name:'dshdesk-video-remake-mine'}),undefined)
})

import { installStageSkills } from '../src/stage-skills.js'
test('only the owning agent with a completed matching skill load in an earlier step executes', async () => {
  const hooks = new Map(), skill = {name:'dshdesk-voice-separate',provider:'custom',resourceBase:{kind:'directory',path:'/a'},content:'current'}
  const ctx = {on:(n,fn)=>hooks.set(n,fn),skills:{get:async()=>skill}}
  installStageSkills(ctx,e=>e.agent.bound,'/desk')
  const agent = {bound:true}, execute = hooks.get('tools/execute'), step = () => hooks.get('agent/pre-step')({agent},async()=>({kind:'allow'}))
  let writes = 0
  const call = a => execute({name:'voice_separate',agent:a,arguments:{op:'start'}},async()=>++writes)
  assert.equal((await call(agent)).error.code,'WORKBENCH_SKILL_REQUIRED')
  const load = () => execute({name:'skill',agent,arguments:{name:skill.name}},async()=>({value:skill}))
  assert.match((await load()).value.content,/current[\s\S]*工作台核验/)
  assert.equal((await call(agent)).isError,true)
  await step(); assert.equal(await call(agent),1)
  skill.content = 'changed'; assert.equal((await call(agent)).isError,true)
  await load(); await step(); assert.equal(await call(agent),2)
  assert.equal(await call({}),3)
  assert.equal(await call({bound:true,session:{header:{origin:'subagent'}}}),4)
})

test('voice clone sampling, consent, creation and import require the clone guide after separation', () => {
  for(const op of ['sample','consent','create','import']) assert.equal(stageSkill('voice_clone',{op}),'dshdesk-voice-clone')
  for(const op of ['list','state','ab']) assert.equal(stageSkill('voice_clone',{op}),undefined)
  assert.ok(skillReceipt({name:'dshdesk-voice-clone',content:'current'}))
})
