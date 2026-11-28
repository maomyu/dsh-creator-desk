import { publicError } from './errors.js'
import { capabilities } from './publishing.js'

export const ROUTING = [
  '用户要准备抖音、小红书或公众号发布内容时，先读对应平台的独立写作技能。已有原稿时保留事实，按用户要求处理。',
  '导出都用 desk_export(op="package")。存微信公众号草稿前，先用 ask_user_question 确认，同意后用 desk_export(op="wechat", confirmed=true)。发布结果不明确时先查询状态，不自动重复提交。',
  '向用户说明成果、待确认事项和文件位置，回复中不要出现内部工具名、技能名或操作参数。',
].join('\n')

export function createTools({ defineTool, store, accessFor, hub }) {
  return [defineTool({
    name: 'content_status',
    description: '查看发布包、草稿回执或公众号能力。没有 packageId 时列出最近的包；capabilities=true 只查接口与密钥是否支持公众号，不提交内容。',
    parameters: {
      packageId: { type: 'string', description: '发布包 ID' },
      capabilities: { type: 'boolean', description: '查询公众号草稿服务状态' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    presentCall: () => ({ card: 'generic', title: '查看发布状态', kind: 'other' }),
    presentResult: (_args, result) => ({ card: 'generic', title: '查看发布状态', content: result.content }),
    async execute(args, exec) {
      try {
        const access = await accessFor(exec)
        const result = args.capabilities ? await capabilities(hub(), access.signal) : await store.status(args.packageId)
        return JSON.stringify(result, null, 2)
      } catch (error) {
        return JSON.stringify({ ok: false, error: publicError(error) }, null, 2)
      }
    },
  })]
}
