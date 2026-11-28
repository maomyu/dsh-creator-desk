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

export const outcomeGuide = '沿当前请求推进。条件已齐且无需新授权时，在同一轮执行下一步。真正需要用户取舍或确认时，本轮就在原对话调用 ask_user_question，一次问一个决定。有两个或更多真实选择时提供选项，需要具体信息时用开放题，禁止弹单选项告知卡。缺附件时在当前对话说明需要上传什么。阶段结果简短说明，成品在成稿区预览。不要输出内部编号、项目目录名和本机路径，包括 quoteId、jobId、draftId。工具间自己传这些值。后台任务提交后交还对话，由宿主把结果送回原会话；收到结果后按原请求的范围继续，或立即提问。不要用 wait_agent、循环查询或终端等待项目。'
