import { need } from './errors.js'
import { themeOf } from './themes.js'

export const escapeHTML = text => String(text).replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]))

/** Preserve images already positioned in Markdown and distribute the remaining ones by slot order. */
export function placeArticleImages(markdown, inline) {
  const images = inline.filter(({ id }) => !markdown.includes(`](media:${id})`))
  if (!images.length) return markdown
  const blocks = markdown.split(/\n{2,}/)
  const paragraphs = blocks.flatMap((block, index) => /^#|^>|^\s*[-*]\s|^!\[/.test(block.trim()) ? [] : [index])
  const insertions = new Map()
  for (const [index, image] of images.entries()) {
    const position = Math.max(0, Math.round((index + 1) * paragraphs.length / (images.length + 1)) - 1)
    const after = paragraphs[position] ?? blocks.length - 1
    const imageTag = `![](media:${image.id})`
    insertions.set(after, [...(insertions.get(after) || []), imageTag])
  }
  return blocks.flatMap((block, index) => [block, ...(insertions.get(index) || [])]).join('\n\n')
}

// Deliberately small Markdown subset: HTML is always text, links are inert,
// and the only image destination is a declared local media id.
const markdownLiteral = value => escapeHTML(value).replace(/[\\`*_[\]{}()!#|>~]/g, '\\$&')
function inline(source, media, remote, markdown = false, t = themeOf()) {
  const token = /!\[([^\]\n]*)\]\(([^)\n]*)\)|\[([^\]\n]*)\]\(([^)\n]*)\)|\*\*([^*\n]+)\*\*/g
  let out = '', from = 0, m
  while ((m = token.exec(source))) {
    out += (markdown ? markdownLiteral : escapeHTML)(source.slice(from, m.index))
    if (m[1] !== undefined) {
      need(/^media:[a-zA-Z0-9_-]{1,60}$/.test(m[2]), 'UNSAFE_IMAGE_URL', '正文图片必须用 ![说明](media:素材ID)，不能使用外部图片、脚本或本地任意路径。')
      const id = m[2].slice(6), asset = media.find(x => x.id === id)
      need(asset?.mimeType.startsWith('image/'), 'MISSING_MEDIA', `正文引用的图片 ${id} 尚未提供。`)
      const src = remote ? `media:${id}` : asset.file
      out += markdown ? `![${markdownLiteral(m[1])}](${src})` : `<img src="${escapeHTML(src)}" alt="${escapeHTML(m[1])}" style="${t.img}">`
    } else if (m[3] !== undefined) {
      need(/^https?:\/\//i.test(m[4]) && !/[\u0000-\u0020\\]/.test(m[4]), 'UNSAFE_LINK_URL', '链接仅支持完整的 http(s) 地址，导出时显示为文字。')
      const url = new URL(m[4]); need(!url.username && !url.password, 'UNSAFE_LINK_URL', '链接不能包含账户或密码。')
      out += `${(markdown ? markdownLiteral : escapeHTML)(m[3])}（${(markdown ? markdownLiteral : escapeHTML)(m[4])}）`
    } else out += markdown ? `**${markdownLiteral(m[5])}**` : `<strong style="${t.strong}">${escapeHTML(m[5])}</strong>`
    from = token.lastIndex
  }
  return out + (markdown ? markdownLiteral : escapeHTML)(source.slice(from))
}

// Export exactly the supported subset. Unrecognized Markdown is literal text,
// so reference/multiline images cannot activate only in the Markdown preview.
export function renderMarkdown(markdown, media = []) {
  return markdown.split('\n').map(line => {
    const heading = /^(#{1,6})\s+(.+)$/.exec(line), item = /^\s*(-|\d+\.)\s+(.+)$/.exec(line)
    if (heading) return `${'#'.repeat(Math.min(3, heading[1].length))} ${inline(heading[2], media, false, true)}`
    if (item) return `${item[1]} ${inline(item[2], media, false, true)}`
    if (/^>\s?/.test(line)) return `> ${inline(line.replace(/^>\s?/, ''), media, false, true)}`
    return inline(line, media, false, true)
  }).join('\n')
}

export function renderArticle(markdown, media = [], remote = false, themeId) {
  const t = themeOf(themeId)
  const run = (x) => inline(x, media, remote, false, t)
  const blocks = []; let para = [], items = [], ordered = false
  const flushP = () => { if (para.length) { blocks.push(`<p style="${t.p}">${para.map(run).join('<br>')}</p>`); para = [] } }
  const flushL = () => { if (items.length) { const tag = ordered ? 'ol' : 'ul'; blocks.push(`<${tag} style="${t.list}${ordered ? ' list-style-type: decimal;' : ' list-style-type: disc;'}">${items.map(x => `<li style="${t.li}">${run(x)}</li>`).join('')}</${tag}>`); items = [] } }
  for (const line of markdown.split('\n')) {
    const h = /^(#{1,6})\s+(.+)$/.exec(line), li = /^\s*(-|\d+\.)\s+(.+)$/.exec(line)
    if (!line.trim()) { flushP(); flushL() }
    else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushP(); flushL(); blocks.push(`<hr style="${t.hr}">`) }
    else if (h) { flushP(); flushL(); const n = h[1].length >= 3 ? 3 : 2; blocks.push(`<h${n} style="${n === 2 ? t.h2 : t.h3}">${run(h[2])}</h${n}>`) }
    else if (li) { flushP(); const next = li[1] !== '-'; if (items.length && next !== ordered) flushL(); ordered = next; items.push(li[2]) }
    else if (/^>\s?/.test(line)) { flushP(); flushL(); blocks.push(`<blockquote style="${t.quote}">${run(line.replace(/^>\s?/, ''))}</blockquote>`) }
    else { flushL(); para.push(line) }
  }
  flushP(); flushL()
  return `<section style="${t.section}">${blocks.join('\n')}</section>`
}
