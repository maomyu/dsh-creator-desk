import { need } from './errors.js'
// Tool output has a separate budget from the local library and workbench view.
export const TOOL_RESPONSE_BYTES = 48000
const clip = (s, n) => typeof s === 'string' ? s.slice(0, n) : s
const pageArgs = (input = {}) => ({
  offset: Number.isInteger(input.offset) && input.offset >= 0 ? input.offset : 0,
  limit: Number.isInteger(input.limit) ? Math.max(1, Math.min(10, input.limit)) : 10,
})
const row = (x) => ({
  evidenceId: x.evidenceId, itemId: x.itemId, platform: x.platform,
  title: clip(x.title, 200), url: x.url,
  author: x.author, metrics: x.metrics, publishedAt: x.publishedAt,
  availableContent: x.availableContent, ...(x.form ? { form: x.form } : {}),
  excerpt: clip(x.body, 240), bodyLength: x.body?.length || 0,
  ...(x.heat ? { heat: x.heat } : {}),
  // Broken down in the media desk (markBroken): the user opens it there with 「拆解」.
  ...(x.deskBreakdown ? { brokenInDesk: true } : {}),
  ...(x.availableContent === 'uploaded' ? { uploadKind: x.uploadKind } : {}),
})
const sourceNote = (x) => x.availableContent === 'uploaded'
  ? '用户在旧版雷达上传原内容后本机识别的文字（配文、逐字稿和每一镜的时间与口播）；没有看过画面。'
  : x.availableContent === 'transcript' ? '从平台视频本机识别的逐字稿，可能有错字；没有看过画面。'
    : '已保存的接口文字；不代表已查看图片、视频或评论。'
const meta = (x) => ({
  id: x.id, title: clip(x.title || x.keyword, 200), platform: x.platform,
  kind: x.kind, status: x.status, count: x.count ?? x.items?.length,
  sampledAt: x.sampledAt, startedAt: x.startedAt, createdAt: x.createdAt,
  error: x.error, cached: x.cached,
})
export function summarizeRecord(value, input = {}) {
  const { offset, limit } = pageArgs(input)
  if (value.items) return {
    ...meta(value), total: value.items.length, offset,
    items: value.items.slice(offset, offset + limit).map(row),
    nextOffset: offset + limit < value.items.length ? offset + limit : null,
    warnings: value.warnings,
    readBody: '用 radar_library(op="read", evidenceId=作品证据ID, offset=0) 按需读取已保存正文，不发起平台请求。',
  }
  const body = value.body || ''
  return { ...meta(value), body: body.slice(offset, offset + 4000), bodyLength: body.length,
    nextOffset: offset + 4000 < body.length ? offset + 4000 : null,
    evidence: value.evidence?.slice(0, 50).map((e) => ({ ...e, title: clip(e.title, 200) })),
    duplicate: value.duplicate, account: value.account,
  }
}
export function summarizeStatus(value, input = {}) {
  const { offset, limit } = pageArgs(input)
  return { available: value.available, configured: value.configured, counts: value.counts,
    offset, limit, limitations: value.limitations,
    batches: value.batches.slice(offset, offset + limit).map(meta),
    documents: value.documents.slice(offset, offset + limit).map(meta),
    accounts: value.accounts.slice(offset, offset + limit).map(meta),
    nextOffset: Math.max(value.batches.length, value.documents.length, value.accounts.length) > offset + limit ? offset + limit : null,
  }
}
export function readBody(value, input) {
  const { offset } = pageArgs(input)
  const item = value.items?.find((x) => x.evidenceId === input.evidenceId)
  need(item, 'INVALID_EVIDENCE', '这条记录里没有所选作品，请使用摘要返回的 evidenceId。')
  const body = item.body || ''
  return { id: value.id, ...row(item), body: body.slice(offset, offset + 4000), offset,
    nextOffset: offset + 4000 < body.length ? offset + 4000 : null,
    source: sourceNote(item),
  }
}
/** One sample's saved text by evidenceId (store.sampleBody), in 4000-character pages. */
export function readSample(value, input) {
  const { offset } = pageArgs(input)
  const body = value.body || ''
  return {
    evidenceId: value.evidenceId, platform: value.platform, title: clip(value.title, 200), url: value.url,
    availableContent: value.availableContent, ...(value.uploadKind ? { uploadKind: value.uploadKind } : {}),
    body: body.slice(offset, offset + 4000), bodyLength: body.length, offset,
    nextOffset: offset + 4000 < body.length ? offset + 4000 : null,
    source: sourceNote(value),
  }
}
export function encodeResult(value) {
  const result = JSON.stringify(value)
  if (Buffer.byteLength(result, 'utf8') <= TOOL_RESPONSE_BYTES) return result
  return JSON.stringify({ error: { code: 'RESPONSE_BUDGET', message: '记录已保存。请用 radar_library 的 read 操作并设置 limit=1，或按 evidenceId 分段读正文。' }, id: value.id })
}
