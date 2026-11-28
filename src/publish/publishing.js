import { need, PublisherError } from './errors.js'
export function validateWechatDraft(content, html) {
  const length = x => [...String(x ?? '')].length
  need(length(content.title) <= 32, 'WECHAT_TITLE_TOO_LONG', '公众号草稿标题最多 32 个字，请先改标题并重新准备。')
  need(length(content.author) <= 16, 'WECHAT_AUTHOR_TOO_LONG', '公众号作者最多 16 个字。')
  need(length(content.digest) <= 120, 'WECHAT_DIGEST_TOO_LONG', '公众号摘要最多 120 个字。')
  need(length(html) < 20000 && Buffer.byteLength(html) < 1024 * 1024, 'WECHAT_CONTENT_TOO_LONG', '公众号正文 HTML 必须少于 20000 个字符且小于 1 MiB，请先拆分。')
}
export function validateWechatImages(cover, media, html) {
  need(cover && ['image/png', 'image/jpeg'].includes(cover.mimeType) && cover.bytes < 10 * 1024 * 1024, 'WECHAT_COVER_INVALID', '公众号封面必须是小于 10 MB 的 PNG/JPEG；请先自行处理，不会自动压图。')
  for (const item of media.filter(x => html.includes(`src="media:${x.id}"`))) {
    need(['image/png', 'image/jpeg'].includes(item.mimeType) && item.bytes < 1024 * 1024, 'WECHAT_BODY_IMAGE_INVALID', '公众号正文图片必须是小于 1 MB 的 PNG/JPEG；请先自行处理，不会自动压图。')
  }
}
export async function capabilities(hub, signal) {
  need(hub, 'PROVIDERS_MISSING', '请先在 DSH Deck 安装并启用「接口与密钥」。')
  need(typeof hub.getPublishingCapabilities === 'function' && typeof hub.createPublishingDraft === 'function', 'DRAFT_UNSUPPORTED', '当前「接口与密钥」版本尚不支持公众号草稿。请更新到支持公众号草稿的版本；发布包仍可手动使用。')
  return hub.getPublishingCapabilities({ platform: 'wechat', caller: 'dsh-content-publisher', signal })
}
export async function submitDraft(hub, input, signal) {
  try {
    const result = await hub.createPublishingDraft({ ...input, platform: 'wechat', caller: 'dsh-content-publisher', signal })
    if (result?.error || result?.status === 'error' || result?.status === 'failed') {
      const e = new PublisherError('DRAFT_FAILED', '公众号草稿未完成；请到「接口与密钥」检查账号配置和服务状态。')
      e.uncertain = result.uncertain !== false; throw e
    }
    need(result?.status === 'draft' && typeof result.draftId === 'string' && result.draftId.length > 0 && result.accountId === input.accountId, 'INVALID_DRAFT_RECEIPT', '草稿服务没有返回可核实的草稿回执。请先检查公众号后台，避免重复提交。')
    const safe = { status: 'draft', draftId: result.draftId, accountId: result.accountId }
    if (typeof result.url === 'string') {
      try { const url = new URL(result.url); if (url.protocol === 'https:' && !url.username && !url.password && url.hostname === 'mp.weixin.qq.com') safe.url = url.href } catch {}
    }
    return safe
  } catch (e) {
    const error = new PublisherError('DRAFT_FAILED', e?.uncertain === false ? '公众号明确返回未创建草稿。修复问题后可重试。' : '提交结果不确定：可能已进入公众号草稿箱。请先在后台核实，不会自动重试。')
    error.uncertain = e?.uncertain !== false
    throw error
  }
}
