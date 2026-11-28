import { createHash } from 'node:crypto'

const guides = {
  'dshdesk-video-remake': '分析、按镜修改与制作分步执行。用已绑定原片和稿件的本地参考，按原要求保存复刻。已排队就查原单；按实际保存的镜数及素材分类报告。按镜修改使用视频工作台工程工具。',
  'dshdesk-video-shot': '按镜对照当前方案和镜头号，用视频工作台修改该镜；回查该镜、定稿状态与版本。保留其他镜头的素材和采用关系。',
  'dshdesk-video-assets': '已有成片需交回成稿卡时，主 Agent 调 desk_delegate_video(file, name)，在原稿查任务。子 Agent 交原件，宿主回填。成片、分镜、录制素材分别登记。无需重新生成或手选。',
  'dshdesk-video-build': '新制作沿用原有报价、确认和工程流程。已有成片回填用 desk_delegate_video；只有已采用的成片可用时才报告可播放。',
  'dshdesk-video-quote': '仅询价时返回原工程的报价，确认任务、输入与版本；后台通知不能代替用户确认。',
  'dshdesk-voice-clone': '按音色工作台流程取样、登记本人或已授权的同意、创建或导入音色。只有原工具确认授权后才能继续。',
  'dshdesk-voice-separate': '指定绑定稿件、平台和 sourceRole，工具可以直接读取绑定原片。分离所得人声、去人声轨与转写分开报告；新旁白另走配音步骤。',
  'dshdesk-voice-narrate': '已有旁白原样交回用 desk_delegate_voice(file, name)，回执落到本稿旁白位置，上一版存入历史。需要新配音才走配音流程；核对成品后再报告完成。',
  'dshdesk-pictures': '已有配图原样交回用 desk_delegate_image(file, name, role, slot)。cover、page、inline、asset 对应封面、页、正文、镜头，slot 从 0 起；图文封面跟随本稿实际封面页。新制作沿用出图流程。',
}
export function stageSkill(tool, a = {}) {
  if (tool === 'desk_delegate_video' && a.file) return 'dshdesk-video-assets'
  if (tool === 'desk_delegate_voice' && a.file) return 'dshdesk-voice-narrate'
  if (tool === 'desk_delegate_image' && a.file || tool === 'desk_pictures') return 'dshdesk-pictures'
  if (tool === 'video_remake' && ['start','followup','final','shot'].includes(a.op)) return a.op === 'shot' ? 'dshdesk-video-shot' : 'dshdesk-video-remake'
  if (tool === 'video_assets' && ['add','remove'].includes(a.op)) return 'dshdesk-video-assets'
  if (tool === 'video_build' && ['quote','start','accept'].includes(a.op)) return a.op === 'quote' ? 'dshdesk-video-quote' : 'dshdesk-video-build'
  if (tool === 'voice_clone' && ['sample','consent','create','import'].includes(a.op)) return 'dshdesk-voice-clone'
  if (tool === 'voice_separate' && ['start','import'].includes(a.op)) return 'dshdesk-voice-separate'
  if (tool === 'voice_narrate' && ['start','redo','edit','adopt','quote','preview'].includes(a.op)) return 'dshdesk-voice-narrate'
}
export function guideForSkill(name) { return guides[name] }
export function skillReceipt(skill) {
  if (!skill || !guideForSkill(skill.name) || typeof skill.content !== 'string' || !skill.content.trim()) return
  const digest = createHash('sha256').update(JSON.stringify([skill.name, skill.provider, skill.resourceBase, skill.content, guides[skill.name]])).digest('hex')
  return { digest, note: '\n\n## 自媒体工作台执行补充\n' + guides[skill.name] + '\n工作台核验 ' + digest }
}

// Use the DSH execution stage after its normal permission pipeline. The selection
// and rendering remain those of the native skill tool, including project overrides.
export function installStageSkills(ctx, ownerOf, folder) {
  const sessions = new WeakMap()
  ctx.on('agent/pre-step', async ({agent}, next) => {
    const result = await next()
    const active = sessions.get(agent)
    if (active && result.kind !== 'reject') active.step++
    return result
  })
  ctx.on('tools/execute', async (exec, next) => {
    const agent = exec.agent
    const name = exec.name === 'skill' ? exec.arguments?.name : stageSkill(exec.name, exec.arguments)
    if (!guideForSkill(name) || !agent || agent.session?.header?.origin === 'subagent' || !ownerOf(exec)) return next()
    let active = sessions.get(agent)
    if (!active) {
      active = { step: 0, receipts: new Map() }
      sessions.set(agent, active)
    }
    // DSH increments this when already-visible content is replaced or projected.
    // Appending the ordinary result of a tool call does not change the generation.
    const surface = agent.session?.surface
    const generation = surface?.contentGeneration
    if (exec.name === 'skill') {
      const result = await next()
      const skill = result.value
      const receipt = !result.isError && skill?.name === name && skillReceipt(skill)
      if (!receipt) return result
      active.receipts.set(name, { digest: receipt.digest, step: active.step, generation })
      return { ...result, value: { ...skill, content: skill.content + receipt.note } }
    }
    const last = active.receipts.get(name)
    if (last && last.step < active.step && last.generation === generation) {
      const cwd = await ctx.workingDirectory?.ensure?.(agent, exec.signal) || folder
      const current = await ctx.skills.get(name, { cwd, scope: agent, signal: exec.signal })
      if (surface?.contentGeneration === generation && current?.invocation?.modelInvocable !== false && skillReceipt(current)?.digest === last.digest) return next()
    }
    const message = '先用 skill 加载 ' + name + '，读取本稿对应步骤与工作台说明，再继续当前请求。'
    return { isError: true, error: { name: 'Error', code: 'WORKBENCH_SKILL_REQUIRED', message }, content: [{type:'text',text:message}] }
  })
}
