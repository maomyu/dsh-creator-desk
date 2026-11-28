import { createHash } from 'node:crypto'
import { need } from './errors.js'
import { THEMES } from './themes.js'
import { escapeHTML, renderArticle, renderMarkdown } from './article-render.js'
export { escapeHTML, renderArticle, renderMarkdown } from './article-render.js'

import { PLATFORMS } from '../platforms.js'
export { PLATFORMS }
export const SKILLS = Object.freeze({ douyin: 'dshdesk-douyin-post-pack', xiaohongshu: 'dshdesk-xiaohongshu-post-pack', wechat: 'dshdesk-wechat-article-pack' })
export const sha256 = data => createHash('sha256').update(data).digest('hex')
const text = (v, label, max = 10000, required = false) => {
  need(v === undefined || typeof v === 'string', 'INVALID_CONTENT', `${label}必须是文字。`)
  const out = (v ?? '').replace(/\r\n?/g, '\n')
  need(out.length <= max && !out.includes('\0') && (!required || out.trim()), 'INVALID_CONTENT', `${label}为空、过长或包含无效字符。`)
  return out
}
const list = (v, label, max = 30) => {
  need(v === undefined || (Array.isArray(v) && v.length <= max), 'INVALID_CONTENT', `${label}必须是最多 ${max} 项的列表。`)
  return (v ?? []).map(x => text(x, label, 2000, true))
}

export function normalizeContent(input) {
  need(input && typeof input === 'object' && PLATFORMS[input.platform], 'INVALID_PLATFORM', '请选择 douyin、xiaohongshu 或 wechat。')
  const title = text(input.title, '选定标题', 300, true)
  const titles = list(input.titleOptions, '备选标题', 5)
  return {
    platform: input.platform, title, titleOptions: titles,
    bodyMarkdown: text(input.bodyMarkdown, '正文', 150000, true),
    digest: text(input.digest, '摘要', 1000), author: text(input.author, '作者', 100),
    hashtags: list(input.hashtags, '话题', 20).map(x => x.replace(/^#+/, '')),
    coverText: text(input.coverText, '封面文案', 300), coverNotes: text(input.coverNotes, '封面说明', 3000),
    pinnedComments: list(input.pinnedComments, '置顶评论', 5),
    mediaOrder: list(input.mediaOrder, '配图说明'), checklist: list(input.checklist, '发布前清单'),
    unknowns: list(input.unknowns, '待核实事项'), changes: list(input.changes, '原稿改动说明'),
    schedule: text(input.schedule, '发布时间建议', 1000),
    theme: THEMES[input.theme] ? input.theme : 'warm',
  }
}

export function renderFiles(content, media) {
  const literal = value => escapeHTML(value).replace(/[\\`*_[\]{}()!#|]/g, '\\$&')
  const bullet = values => values.length ? values.map(x => `- ${literal(x)}`).join('\n') : '- 未提供，请核对。'
  const html = renderArticle(content.bodyMarkdown, media, false, content.theme)
  const info = [
    `# ${PLATFORMS[content.platform]}发布信息`, '状态：发布包已准备，尚未上传或发布。',
    `选定标题：${literal(content.title)}`, `## 备选标题\n${bullet(content.titleOptions)}`,
    `摘要：${literal(content.digest || '未提供')}`, `作者：${literal(content.author || '未提供')}`,
    `话题：${content.hashtags.map(x => `#${literal(x)}`).join(' ')}`,
    `排版风格：${THEMES[content.theme]?.label || '暖咖'}`, `封面文案：${literal(content.coverText || '未提供')}`, `封面说明：${literal(content.coverNotes || '未提供')}`,
    `## 配图顺序\n${bullet(content.mediaOrder)}`, `## 置顶评论\n${bullet(content.pinnedComments)}`,
    `发布时间建议：${literal(content.schedule || '未提供；不会自动定时发布。')}`,
    `## 发布前清单\n${bullet(content.checklist)}`, `## 待核实事项\n${bullet(content.unknowns)}`,
    `## 原稿改动说明\n${bullet(content.changes)}`, `文案方法来源：${SKILLS[content.platform]}（独立技能，未复制到插件）。\n`,
  ].join('\n\n')
  const markdown = renderMarkdown(content.bodyMarkdown, media)
  return {
    'article.md': markdown + '\n',
    'article.html': '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src \'self\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>' + escapeHTML(content.title) + '</title></head><body>' + html + '</body></html>\n',
    '发布信息.md': info,
    '使用说明.txt': '这是发布包，不是发布成功回执。\n打开 article.html 查看正文，article.md 用于继续编辑；发布信息.md 包含标题、话题和清单。\nmedia/ 为原素材的副本，原文件未修改。\n抖音、小红书请自行进入官方发布页上传。公众号可以手动粘贴；支持的接口与密钥版本和账号配置好后，可在 DSH 对话中确认保存草稿。\n直接修改包内文件会使旧确认失效，请让助手重新准备新版本。\n',
  }
}
