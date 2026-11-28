// 多个插件共享，原样复制。
import { callArgs } from './card-policy.js'
/** 「<事> · 完成」 rows above a receipt: which finished tool call says what. */
const BG_DONE = {
  desk_origin: '取原片',
  video_remake: '写复刻方案',
  video_build: '制作成片',
  video_edit: '剪辑',
  voice_narrate: '配旁白（我的声音）',
  image_generate: 'AI 生图',
  image_edit: '改图',
  desk_pictures: '出图',
  wanggan_studio: '剪辑',
  desk_export: '导出发布包',
  desk_study: '保存拆解',
  desk_week: '更新本周',
}
export function bgDoneLabel(name, args, block) {
  if (!name) return ''
  if (name === 'video_shot' || (name === 'video_remake' && args?.op === 'shot')) {
    let shot = args?.shot
    if (!shot && typeof block?.args?.text === 'function') { try { shot = Number(block.args.text('shot')) || undefined } catch { /* streaming */ } }
    return shot ? 'AI 生成第 ' + shot + ' 镜' : 'AI 生成这一镜'
  }
  return BG_DONE[name] || ''
}


/** The row for a call with no receipt of its own. A call that failed finished nothing, so it gets none. */
export function doneRow(block, result) {
  if (!block || block.isError || result?.error) return ''
  return bgDoneLabel(block.name, callArgs(block), block)
}
