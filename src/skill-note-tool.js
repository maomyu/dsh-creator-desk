/**
 * `skill_note`: one skill tool, shared by the radar and the media desk (the desk keeps the same
 * implementation in its own repo; no cross-repo import). The person's own changes to one of our
 * `dshdesk-` skills go into `<name>-mine`, never into the skill itself, so a DSH Deck update
 * replaces the official skill without touching them.
 */
export function createSkillNoteTool(defineTool) {
  return defineTool({
    name: 'skill_note',
    description: '把用户对某个 dshdesk- 技能的业务补充或改动，记进它的配套技能「<技能名>-mine」。不要直接改 dshdesk- 技能本身（DSH Deck 更新时会被替换）。op=read 读现有补充；op=write 写入完整的新补充（会替换旧的，先 read 再合并）。',
    parameters: {
      op: { type: 'string', required: true, enum: ['read', 'write'], description: '读或写' },
      skill: { type: 'string', required: true, description: '技能名，例如 dshdesk-talk-script' },
      text: { type: 'string', description: 'op=write：完整的补充内容（Markdown，写清在什么情况下怎么做）' },
    },
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: String(v ?? '') }] },
    async execute(args) {
      const deck = globalThis.__dshDeckSkills
      if (typeof deck?.companion !== 'function') return '需要 DSH Deck 0.3.4 以上才能保存技能补充。'
      const skill = String(args?.skill || '').replace(/-mine$/u, '')
      if (!/^dshdesk-[a-z0-9-]+$/u.test(skill)) return '只能保存自媒体工作台相关任务的补充偏好。'
      if (args?.op === 'read') return (await deck.readCompanion(skill)) || '这个技能还没有补充。'
      const text = String(args?.text || '').trim()
      if (!text) return 'text 不能为空。'
      await deck.companion(skill, text.slice(0, 20000))
      return '已保存你的补充。以后执行相同任务时会一起读取。'
    },
  })
}
