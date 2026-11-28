/**
 * 公众号排版风格。手机预览和导出 / 存草稿的 HTML 用同一份定义，所见即所得。
 *
 * 规则来自 dshdesk-wechat-article-pack（同一作者，MIT）：样式全部写在标签自己的
 * style 里；正文 15–16px、行高 1.75、字间距 0.5px、深灰不用纯黑；全文一种强调色；
 * 小标题比正文大 2–3px、上方多留空；左对齐，不两端对齐。各风格只在这些规则内变化。
 *
 * Pure module (no Node APIs): the page imports it too.
 */
const FONT = "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
const SERIF = "'Songti SC', 'STSong', 'Noto Serif CJK SC', serif"

function theme({ id, label, note, accent, ink = '#3f3f3f', soft, font = FONT, size = 16, h2, h3, quote, strong, hr, li }) {
  const base = `font-size: ${size}px; line-height: 1.75; letter-spacing: 0.5px; color: ${ink}; text-align: left;`
  return {
    id, label, note, accent, soft,
    section: `max-width: 677px; margin: 0 auto; padding: 8px 12px 24px 12px; background-color: #ffffff; font-family: ${font}; ${base}`,
    p: `margin: 0 0 1.3em 0; ${base}`,
    h2: h2 || `margin: 2em 0 1em 0; font-size: ${size + 2}px; line-height: 1.6; font-weight: bold; letter-spacing: 0.5px; color: ${accent}; text-align: left;`,
    h3: h3 || `margin: 1.6em 0 0.8em 0; font-size: ${size + 1}px; line-height: 1.6; font-weight: bold; letter-spacing: 0.5px; color: ${ink}; text-align: left;`,
    quote: quote || `margin: 1.4em 0; padding: 12px 14px; background-color: ${soft}; border-radius: 4px; font-size: ${size - 1}px; line-height: 1.75; letter-spacing: 0.5px; color: #666666; text-align: left;`,
    strong: strong || `font-weight: bold; color: ${accent};`,
    list: `margin: 0 0 1.3em 0; padding-left: 1.4em; ${base}`,
    li: li || `margin: 0 0 0.4em 0; ${base}`,
    img: 'display: block; max-width: 100%; height: auto; margin: 1.4em auto; border-radius: 4px;',
    hr: hr || `margin: 2em auto; width: 48px; border: 0; border-top: 1px solid ${accent};`,
  }
}

export const THEMES = Object.freeze({
  warm: theme({
    id: 'warm', label: '暖咖', note: '温和、有生活感，适合经验分享和教程', accent: '#8a5a2b', soft: '#f7f3ee',
  }),
  plain: theme({
    id: 'plain', label: '素白', note: '极简，几乎没有装饰，适合观点和随笔', accent: '#222222', ink: '#404040', soft: '#f6f6f6',
    h2: "margin: 2.2em 0 1em 0; padding-bottom: 6px; border-bottom: 1px solid #e5e5e5; font-size: 18px; line-height: 1.6; font-weight: bold; letter-spacing: 0.5px; color: #222222; text-align: left;",
    quote: 'margin: 1.4em 0; padding: 2px 0 2px 14px; border-left: 2px solid #d0d0d0; font-size: 15px; line-height: 1.75; letter-spacing: 0.5px; color: #666666; text-align: left;',
    strong: 'font-weight: bold; color: #222222;',
  }),
  green: theme({
    id: 'green', label: '青绿', note: '清爽，小标题带色条，适合干货和清单', accent: '#078348', soft: '#f1f8f4',
    h2: 'margin: 2em 0 1em 0; padding-left: 10px; border-left: 4px solid #078348; font-size: 18px; line-height: 1.5; font-weight: bold; letter-spacing: 0.5px; color: #1a1a1a; text-align: left;',
  }),
  ink: theme({
    id: 'ink', label: '墨蓝', note: '稳重克制，适合行业分析和报告', accent: '#1f4e79', ink: '#3a3f45', soft: '#f2f5f9',
    h2: 'margin: 2.2em 0 1em 0; padding: 6px 12px; background-color: #f2f5f9; border-radius: 3px; font-size: 18px; line-height: 1.5; font-weight: bold; letter-spacing: 0.5px; color: #1f4e79; text-align: left;',
    quote: 'margin: 1.4em 0; padding: 12px 14px; border-left: 3px solid #1f4e79; background-color: #f7f9fb; font-size: 15px; line-height: 1.75; letter-spacing: 0.5px; color: #5a6470; text-align: left;',
  }),
  cinnabar: theme({
    id: 'cinnabar', label: '朱砂', note: '醒目有力量，适合热点评论和故事', accent: '#b8322a', soft: '#fbf3f2',
    h2: 'margin: 2.2em 0 1.1em 0; padding-bottom: 8px; border-bottom: 2px solid #b8322a; font-size: 18px; line-height: 1.5; font-weight: bold; letter-spacing: 1px; color: #b8322a; text-align: left;',
  }),
  journal: theme({
    id: 'journal', label: '书刊', note: '宋体标题、留白多，适合长文和人物', accent: '#6b4f3a', ink: '#3b3734', soft: '#f8f6f2', size: 16,
    h2: `margin: 2.4em 0 1.2em 0; font-family: ${SERIF}; font-size: 19px; line-height: 1.6; font-weight: bold; letter-spacing: 1px; color: #2b2724; text-align: left;`,
    h3: `margin: 1.8em 0 0.9em 0; font-family: ${SERIF}; font-size: 17px; line-height: 1.6; font-weight: bold; letter-spacing: 1px; color: #2b2724; text-align: left;`,
    quote: `margin: 1.6em 0; padding: 4px 18px; font-family: ${SERIF}; font-size: 16px; line-height: 1.9; letter-spacing: 0.5px; color: #6b4f3a; text-align: left; border-left: 1px solid #c9b8a6;`,
    strong: 'font-weight: bold; color: #2b2724;',
  }),
})

export const DEFAULT_THEME = 'warm'
export const themeOf = (id) => THEMES[id] || THEMES[DEFAULT_THEME]

/** Inline style text → React style object (for the page preview). */
export function styleObject(text) {
  const out = {}
  for (const part of String(text).split(';')) {
    const at = part.indexOf(':')
    if (at < 0) continue
    const key = part.slice(0, at).trim().replace(/-([a-z])/g, (_m, c) => c.toUpperCase())
    if (key) out[key] = part.slice(at + 1).trim()
  }
  return out
}
