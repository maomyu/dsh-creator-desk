// 多个插件共享，原样复制。
const reads = new Set(['get', 'find', 'list', 'read', 'state', 'status', 'history', 'styles', 'projects', 'check', 'plan', 'works', 'directions', 'context', 'job', 'preview', 'catalog', 'read_file', 'read_skill', 'doctor'])
export function callArgs(block) {
  if (!block || typeof block !== 'object') return {}
  const raw = block.input ?? block.arguments
  let args = {}
  if (typeof raw === 'string') { try { args = JSON.parse(raw) || {} } catch { args = {} } }
  else if (raw && typeof raw === 'object' && !Array.isArray(raw)) args = raw
  if (!args.op && typeof block.args?.text === 'function') {
    try { const op = block.args.text('op'); if (op) args = { ...args, op } } catch { /* 调用还没写完时宿主会抛 */ }
  }
  return args
}

export function isRead(name, args = {}) {
  if(typeof args==='string'){try{args=JSON.parse(args)}catch{args={}}}
  if(!args || typeof args!=='object')args={}
  return reads.has(args.op) || name === 'desk_check' || name === 'content_status' || (name === 'desk_origin' && !args.op)
}

// Raw identifiers stay in the tool response for the next operation, never in its display text.
export function cardText(text, ...sources) {
  const privateValues = new Set()
  function scan(record) {
    if (!record || typeof record !== 'object') return
    for (const [key,value] of Object.entries(record)) {
      if (typeof value === 'object') scan(value)
      else if (typeof value === 'string' && /^(id|.*Id|project|directory|cwd|path)$/u.test(key) && value.length > 1) {
        privateValues.add(value)
        if (value.startsWith('/')) privateValues.add(value.split('/').filter(Boolean).at(-1))
      }
    }
  }
  sources.forEach(scan)
  let value = String(text || '')
  for (const word of [...privateValues].sort((a,b) => b.length-a.length)) value = value.split(word).join('')
  return value.replace(/\b(?:draft|job|quote|session)-[a-z0-9-]{6,}\b|\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b|\b[a-f0-9]{64}\b/gi,'').trim()
}

export const outcomeGuide = '面向用户先用一句话说做了什么，再说最多两处注意事项。整段控制在 60 字内、最多 6 行，不列清单。复刻分析和逐镜对照在当前对话任务卡的「逐镜方案」，原片与成片可在视频成果区预览。对话正文只需概括结果。面向用户只说稿名、片名、镜头和成果。不要输出内部编号、项目目录名和本机路径，包括 quoteId、jobId、draftId。工具间自己传这些值。没有运行环境、密钥或其他前提时，用一两句话说明原因和下一步。只有用户有两个或更多真实选择才用 ask_user_question，禁止弹单选项告知卡。后台任务提交后本轮立即结束，让用户继续说话；结果由宿主主动通知。不要用 wait_agent、循环查询或终端等待项目。'
