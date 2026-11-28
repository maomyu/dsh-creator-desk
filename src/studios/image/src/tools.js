/**
 * Conversation tools. Owner-originated DSH conversations can generate,
 * edit and browse images through the same engine the workbench panel uses.
 * Every image lands in the workbench library under a session tied to the
 * conversation, so the panel shows it as "来自对话".
 */
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ASSETS_DIR, readAssetOriginal } from './store.js'
import { MAX_STYLE_REFS, PROVIDER_IDS, RATIOS, publicStyle, saveStyle, setStyleCategory, slugify, userSkillsDir } from './styles-lib.js'
import { PROVIDER_DEFS, PROVIDER_ORDER } from './providers.js'
import { uncertainAdvice } from './reuse.js'

export const TOOL_NAMES = ['image_styles', 'image_generate', 'image_edit', 'image_upscale', 'image_assets', 'image_save_style', 'image_style_category']

const GENERATE_TIMEOUT_MS = 12 * 60_000
const MAX_PREVIEW_IMAGES = 4

const textOut = {
  schema: { type: 'string' },
  render: (_args, value) => [{ type: 'text', text: String(value ?? '') }],
}

const IMAGE_REF = {
  type: 'object',
  additionalProperties: false,
  properties: {
    attachmentId: { type: 'string', required: true },
    mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], required: true },
    bytes: { type: 'integer', required: true },
    width: { type: 'integer', required: true },
    height: { type: 'integer', required: true },
    name: { type: 'string' },
    originalDimensions: {
      type: 'object',
      additionalProperties: false,
      properties: { width: { type: 'integer', required: true }, height: { type: 'integer', required: true } },
    },
  },
}

const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', required: true },
    images: { type: 'array', required: true, items: IMAGE_REF },
  },
}

function resultOut() {
  return {
    schema: RESULT_SCHEMA,
    render: (_args, value) => [
      { type: 'text', text: value.text },
      ...value.images.map(image => ({ type: 'image', attachment: image })),
    ],
  }
}

function sessionCwd(exec) {
  const session = exec?.agent?.session
  const cwd = session?.header?.cwd || session?.cwd || exec?.agent?.cwd || ''
  return typeof cwd === 'string' && isAbsolute(cwd) ? cwd : ''
}

function chatRef(exec) {
  const session = exec?.agent?.session
  return String(session?.header?.parentSession || session?.id || session?.header?.id || '')
}

function chatLabel(cwd) {
  return cwd ? basename(cwd) : '对话'
}

function describeStyle(style, { full = false } = {}) {
  const lines = [`- ${style.name} · ${style.title}${style.category ? ` ［${style.category}］` : ''}${style.tags.length ? `（${style.tags.join(' / ')}）` : ''}`]
  lines.push(`  ${style.summary}`)
  const bits = []
  if (style.ratio) bits.push(`默认比例 ${style.ratio}`)
  if (style.prefer.length) bits.push(`偏好 ${style.prefer.join(' > ')}`)
  if (style.refs.length) bits.push(`带 ${style.refs.length} 张风格参考图（MiniMax 不可用）`)
  if (style.source === 'project') bits.push('项目风格')
  if (bits.length) lines.push(`  ${bits.join(' · ')}`)
  if (full) {
    lines.push(`  风格提示词：${style.prompt}`)
    if (style.negative) lines.push(`  避免：${style.negative}`)
    if (style.guide) lines.push('', style.guide)
  }
  return lines.join('\n')
}

function roundSummary(session, generation) {
  const number = session.generations.findIndex(item => item.id === generation.id) + 1
  const lines = []
  if (generation.status === 'ok') {
    lines.push(`${generation.upscale ? `已${generation.upscale.label}（${generation.upscale.factor} 倍），出` : '已生成'} ${generation.assets.length} 张（${generation.model}${generation.style ? ` · 风格「${generation.style.title}」v${generation.style.version}` : ''}，${(generation.elapsedMs / 1000).toFixed(1)}s，${generation.params?.size || ''}）。`)
    lines.push(`工作台创作「${session.title}」第 ${number} 轮：`)
    for (const asset of generation.assets) {
      lines.push(`- ${asset.label}  asset_id=${asset.id}  ${asset.width && asset.height ? `${asset.width}×${asset.height}` : ''}  ${join(ASSETS_DIR, asset.file)}`)
    }
    lines.push('', '图片已保存在生图工作台图库，用户可在左侧栏「生图工作台」里查看、对比和导出。要改某一张，用 image_edit 并传 asset_id；要放大变清晰，用 image_upscale；要放进项目，用 image_assets 的 copy_to。')
  } else if (generation.status === 'uncertain') {
    lines.push(uncertainAdvice(generation))
  } else if (generation.status === 'error') {
    lines.push(generation.upscale ? `没有放大成功：${generation.error}` : `这一轮没有出图：${generation.error}`)
  } else {
    lines.push(`第 ${number} 轮仍在生成（${generation.model}）。稍后用 image_assets 查看结果。`)
  }
  return lines.join('\n')
}

function insideRoot(root, target) {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}

const denied = (message, code = 'FS_SANDBOX_DENIED') => Object.assign(new Error(message), { code })
async function canonicalPath(file) {
  try { return await realpath(file) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    // A dangling symlink is not a new file or directory.
    if (await lstat(file).catch(e => { if (e.code === 'ENOENT') return null; throw e })) throw denied('目标包含无法解析的符号链接。')
    const parent = dirname(file)
    if (parent === file) throw error
    return join(await canonicalPath(parent), basename(file))
  }
}

async function authorizedPath(raw, exec, accessFor, { write = false, projectOnly = false } = {}) {
  if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) throw denied('文件路径无效。', 'invalid-path')
  const cwd = sessionCwd(exec)
  if (!isAbsolute(raw) && !cwd) throw denied('当前对话没有工作目录，请提供绝对路径。', 'invalid-path')
  const absolute = isAbsolute(raw) ? raw : resolve(cwd, raw)
  const access = await accessFor?.(exec)
  const fs = access?.fs
  if (!fs?.resolve || !fs?.processPath) throw denied('无法核对宿主文件权限，请更新插件或重新打开对话。')
  exec?.signal?.throwIfAborted?.()
  const target = await fs.resolve(absolute, { cwd: cwd || undefined, signal: exec?.signal })
  const canonical = await canonicalPath(fs.processPath(target))
  // Re-authorize the resolved target instead of reading/writing a lexical alias.
  await fs.resolve(canonical, { cwd: cwd || undefined, signal: exec?.signal })
  if (cwd && insideRoot(cwd, absolute) && !insideRoot(await realpath(cwd), canonical)) throw denied('符号链接指向当前工作目录以外，不能通过它读写文件。')
  if (write) {
    if (projectOnly && (!cwd || !insideRoot(await realpath(cwd), canonical))) throw denied(`只能复制到当前工作目录（${cwd || '未设置'}）里面。`)
    const policy = await access.policy?.resolve?.({ session: exec?.agent?.session })
    if (!policy || !['read-only', 'workspace-write', 'danger-full-access'].includes(policy.mode)) throw denied('无法核对宿主文件写入权限。')
    if (policy.mode === 'read-only') throw denied('当前 DSH 文件权限是只读，不能保存图片或修改风格。')
    if (policy.mode !== 'danger-full-access') {
      const roots = [policy.workspaceRoot, ...(policy.additionalWritableRoots || [])].filter(x => typeof x === 'string' && isAbsolute(x))
      let allowed = false
      for (const root of roots) if (insideRoot(await canonicalPath(root), canonical)) { allowed = true; break }
      if (!allowed) throw denied('目标不在宿主允许写入的工作区内。')
    }
  }
  return canonical
}

async function writableStyle(dir, exec, accessFor, root) {
  const canonical = await authorizedPath(dir, exec, accessFor, { write: true })
  if (root && !insideRoot(root, canonical)) throw denied('风格目录的符号链接指向技能目录以外。')
  for (const part of ['SKILL.md', 'refs', 'cover.png', 'cover.jpg', 'cover.webp']) {
    const child = await authorizedPath(join(dir, part), exec, accessFor, { write: true })
    if (!insideRoot(canonical, child)) throw denied('风格文件的符号链接指向风格目录以外。')
  }
  return canonical
}

/**
 * @param {object} deps
 * @param {import('./engine.js').Engine} deps.engine
 * @param {import('./styles-lib.js').StyleLibrary} deps.styles
 * @param {() => Promise<Record<string, boolean>>} deps.providerStatus
 * @param {(scope: any) => any} deps.attachments - returns the attachments service for this agent
 * @param {object} deps.defineTool - DSH's defineTool
 * @param {(exec: any) => boolean} deps.canAccess - trusted owner evidence from agent/pre-step
 * @param {(exec: any) => {fs: any, policy: any}} deps.accessFor - current agent's host filesystem and sandbox policy
 */
export function createTools({ engine, styles, providerStatus, attachments, defineTool, logger, canAccess = () => false, accessFor, projectFor }) {
  const securedTool = definition => defineTool({
    ...definition,
    async execute(args, exec) {
      if (!await canAccess(exec)) throw denied('只有本机所有者发起的对话可使用生图工具。请由所有者新发一条消息。', 'OWNER_REQUIRED')
      exec?.signal?.throwIfAborted?.()
      return definition.execute(args, exec)
    },
  })
  async function attachImages(exec, assets) {
    const store = attachments(exec)
    if (!store?.saveImage) return []
    const out = []
    for (const asset of assets.slice(0, MAX_PREVIEW_IMAGES)) {
      try {
        const dataUrl = await readAssetOriginal(asset)
        const match = /^data:(image\/[a-z]+);base64,(.+)$/u.exec(dataUrl)
        if (!match) continue
        const mediaType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1]
        if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mediaType)) continue
        // The attachment store takes raw bytes and normalises/downscales them itself.
        const data = new Uint8Array(Buffer.from(match[2], 'base64'))
        const ext = mediaType === 'image/jpeg' ? '.jpg' : '.' + mediaType.split('/')[1]
        const ref = await store.saveImage({ data, mediaType, name: `${asset.label}${ext}` })
        out.push(JSON.parse(JSON.stringify(ref)))
      } catch (error) {
        // A preview that fails to attach still leaves the file path in the text.
        logger?.warn?.('image-workbench: could not attach %s to the conversation (%s)', asset.id, error?.message ?? error)
      }
    }
    return out
  }

  async function runAndReport(exec, input) {
    const cwd = sessionCwd(exec)
    const sessionId = chatRef(exec)
    const projectOrigin = await projectFor?.(exec, { sessionId, cwd })
    const session = engine.sessionForChat(sessionId, input.text, projectOrigin)
    const { generation } = await engine.start({
      ...input,
      sessionId: session.id,
      cwd,
      origin: { kind: 'chat', label: chatLabel(cwd), ref: sessionId },
    })
    try {
      await engine.wait(generation.id, exec?.signal)
    } catch {
      return { text: `已提交，但这次对话等待被中断；图片会继续在生图工作台里生成（创作「${session.title}」）。`, images: [] }
    }
    const images = generation.status === 'ok' ? await attachImages(exec, generation.assets) : []
    return { text: roundSummary(session, generation), images }
  }

  const stylesTool = securedTool({
    name: 'image_styles',
    description: '搜索生图风格库。风格是 ~/.agents/skills 和项目 .agents/skills 下 metadata.kind 为 image-style 的技能，数量可能很多，不在技能目录里列出。用户提到某种画风、要选风格、或问有哪些风格时先调用它；把返回的 name 传给 image_generate 的 style。传 name 可查看单个风格的完整说明。',
    parameters: {
      query: { type: 'string', description: '关键词，如「宋体 海报」「胶片」「扁平插画」。留空列出全部（按名称排序，最多 limit 条）。' },
      name: { type: 'string', description: '风格技能名（style-xxx）或风格中文名；给了就返回这个风格的完整提示词和用法。' },
      tag: { type: 'string', description: '只看带这个标签的风格。' },
      category: { type: 'string', description: '只看这个分类下的风格。传「?」列出所有分类及数量。' },
      limit: { type: 'integer', description: '最多返回几条，默认 8，最多 30。' },
    },
    output: textOut,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const cwd = sessionCwd(exec)
      if (args.name) {
        const style = await styles.get(args.name, cwd)
        if (!style) return `没有找到风格「${args.name}」。不带 name 再搜一次，或用 image_save_style 新建。`
        return describeStyle(style, { full: true }) + `\n\n技能文件：${style.dir}/SKILL.md`
      }
      if (args.category === '?' || args.category === '？') {
        const categories = await styles.categories(cwd)
        return categories.length ? `风格分类：\n${categories.map(item => `- ${item.name || '未分类'}：${item.count} 个`).join('\n')}` : '风格库还是空的。'
      }
      if (args.category) {
        const { styles: all } = await styles.scan(cwd)
        const inCategory = all.filter(style => (style.category || '未分类') === args.category)
        if (!inCategory.length) return `没有「${args.category}」这个分类。传 category="?" 看所有分类。`
        return [`「${args.category}」下有 ${inCategory.length} 个风格：`, ...inCategory.slice(0, args.limit || 30).map(style => describeStyle(style))].join('\n')
      }
      const { total, matches } = await styles.search(args.query, { cwd, tag: args.tag, limit: args.limit || 8 })
      if (!total) return '风格库还是空的。可以用 image_save_style 新建一个风格，或不带 style 直接生成。'
      if (!matches.length) {
        const tags = await styles.tags(cwd)
        return `没有匹配「${args.query || args.tag}」的风格（共 ${total} 个）。现有标签：${tags.slice(0, 20).map(item => `${item.tag}(${item.count})`).join('、')}`
      }
      return [`共 ${total} 个风格，匹配 ${matches.length} 个：`, ...matches.map(style => describeStyle(style))].join('\n')
    },
  })

  const generateTool = securedTool({
    name: 'image_generate',
    description: '用生图工作台出图（Seedream / MiniMax / Qwen / fal，凭据在接口与密钥统一配置）。用户要生成图片、海报、封面、插画、配图时调用它，不要自行调用各家接口或索要密钥。返回图片、asset_id 和本地文件路径。生成可能需要几分钟；结果不明时先查原任务，不另发一次。',
    parameters: {
      prompt: { type: 'string', required: true, description: '画面描述：主体、用途、构图、要出现的文字。用了 style 时只写内容，不要重复风格词。' },
      style: { type: 'string', description: '风格技能名（来自 image_styles）。不确定时先调 image_styles；用户没要求风格就省略。' },
      count: { type: 'integer', description: '张数 1–4，默认 1。用户要「几个方向/几版」时用 2–4。' },
      ratio: { type: 'string', enum: RATIOS, description: '画幅比例。省略时用风格默认值或模型默认尺寸。' },
      provider: { type: 'string', enum: ['auto', ...PROVIDER_ORDER], description: '默认 auto：按描述、参考图数量和风格偏好挑已配置的模型。用户点名模型时指定。' },
      reference_paths: {
        type: 'array',
        items: { type: 'string' },
        description: '参考图的本地路径（PNG/JPEG/WebP），相对路径按当前工作目录解析。会和风格参考图一起计入模型上限（Seedream 10，Qwen 3，MiniMax 不支持）。',
      },
    },
    output: resultOut(),
    timeoutMs: GENERATE_TIMEOUT_MS,
    async execute(args, exec) {
      const cwd = sessionCwd(exec)
      const referenceImages = []
      const referenceLabels = []
      for (const raw of (args.reference_paths || []).slice(0, 10)) {
        const file = await authorizedPath(raw, exec, accessFor)
        referenceImages.push(await fileToDataUrl(file))
        referenceLabels.push(basename(file).slice(0, 30))
      }
      return runAndReport(exec, {
        text: args.prompt,
        styleName: args.style || '',
        count: Math.max(1, Math.min(4, Number(args.count) || 1)),
        ratio: args.ratio || '',
        provider: args.provider || 'auto',
        referenceImages,
        referenceLabels,
      })
    },
  })

  const editTool = securedTool({
    name: 'image_edit',
    description: '局部修改一张已生成的图（只改指出的地方，其余尽量保持），结果出 1 张，编号沿用原图（B → B2）。asset_id 来自 image_generate / image_assets 的结果。',
    parameters: {
      asset_id: { type: 'string', required: true, description: '要修改的图片 asset_id。' },
      instruction: { type: 'string', required: true, description: '要改什么，例如「标题压小一点，右下角留白多一些」。' },
      style: { type: 'string', description: '可选：改的同时套用一个风格。' },
      provider: { type: 'string', enum: ['auto', 'seedream', 'qwen', 'fal'], description: '改图支持 Seedream、Qwen、fal；默认 auto 按参考图和风格挑。' },
    },
    output: resultOut(),
    timeoutMs: GENERATE_TIMEOUT_MS,
    async execute(args, exec) {
      const found = engine.locate(args.asset_id)
      if (!found) return { text: `找不到 asset_id=${args.asset_id}。先用 image_assets 列出这次对话里的图。`, images: [] }
      const cwd = sessionCwd(exec)
      const { generation } = await engine.start({
        text: args.instruction,
        sessionId: found.session.id,
        styleName: args.style || '',
        provider: args.provider || 'auto',
        editOf: { generationId: found.generation.id, assetId: found.asset.id },
        cwd,
        origin: { kind: 'chat', label: chatLabel(cwd), ref: chatRef(exec) },
      })
      try {
        await engine.wait(generation.id, exec?.signal)
      } catch {
        return { text: '已提交，但这次对话等待被中断；修改会继续在生图工作台里完成。', images: [] }
      }
      const images = generation.status === 'ok' ? await attachImages(exec, generation.assets) : []
      return { text: roundSummary(found.session, generation), images }
    },
  })

  const upscaleTool = securedTool({
    name: 'image_upscale',
    description: '把一张已生成的图放大变清晰，结果出 1 张，编号沿用原图（B → B·2×）。用户说「放大」「高清」「变清晰」「糊」「印刷用」「要大图」时用它，不要用 image_edit。两种方式：faithful 只放大、不改内容（默认，适合成片交付）；restore 放大的同时重画细节（适合糊、有噪点、压缩过的图，细处可能和原图略有不同）。走 fal.ai，需要用户在「设置 → 接口与密钥」里填过 fal.ai 的密钥；没填时会直接告诉你，转告用户即可。',
    parameters: {
      asset_id: { type: 'string', required: true, description: '要放大的图片 asset_id，来自 image_generate / image_assets 的结果。' },
      mode: { type: 'string', enum: ['faithful', 'restore'], description: '默认 faithful。用户明确说图糊、要修复时用 restore。' },
      factor: { type: 'integer', enum: [2, 4], description: '放大倍数，默认 2。4 倍更慢也更贵，用户要印刷或超大图时再用。' },
    },
    output: resultOut(),
    timeoutMs: GENERATE_TIMEOUT_MS,
    async execute(args, exec) {
      const found = engine.locate(args.asset_id)
      if (!found) return { text: `找不到 asset_id=${args.asset_id}。先用 image_assets 列出这次对话里的图。`, images: [] }
      const cwd = sessionCwd(exec)
      let generation
      try {
        ({ generation } = await engine.upscale({
          sessionId: found.session.id,
          assetId: found.asset.id,
          mode: args.mode || 'faithful',
          factor: Number(args.factor) || 2,
          origin: { kind: 'chat', label: chatLabel(cwd), ref: chatRef(exec) },
        }))
      } catch (error) {
        // Said in plain words so the model can pass it on instead of retrying blindly.
        return { text: `没有放大：${error?.message || '暂时不可用。'}`, images: [] }
      }
      try {
        await engine.wait(generation.id, exec?.signal)
      } catch {
        return { text: '已提交，但这次对话等待被中断；放大会继续在生图工作台里完成。', images: [] }
      }
      const images = generation.status === 'ok' ? await attachImages(exec, generation.assets) : []
      return { text: roundSummary(found.session, generation), images }
    },
  })

  const assetsTool = securedTool({
    name: 'image_assets',
    description: '查看这次对话在生图工作台里生成过的图片，或把某张图复制进当前项目（copy_to）。默认图片只存在工作台图库，不写入项目；用户明确要「放到项目里/保存到某目录」时才用 copy_to。',
    parameters: {
      copy_asset_id: { type: 'string', description: '要复制到项目里的图片 asset_id。' },
      copy_to: { type: 'string', description: '目标路径（目录或文件名），相对路径按当前工作目录解析，只能写在当前工作目录内。' },
      all_sessions: { type: 'boolean', description: '列出整个工作台最近的图片，而不只是这次对话的。' },
    },
    output: textOut,
    async execute(args, exec) {
      const cwd = sessionCwd(exec)
      if (args.copy_asset_id) {
        const found = engine.locate(args.copy_asset_id)
        if (!found) return `找不到 asset_id=${args.copy_asset_id}。`
        if (!cwd) return '当前对话没有工作目录，不能复制到项目里。'
        const source = await realpath(join(ASSETS_DIR, found.asset.file))
        if (!insideRoot(await realpath(ASSETS_DIR), source)) throw denied('图库源文件不在插件图库内。')
        const ext = extname(found.asset.file) || '.png'
        let target = await authorizedPath(args.copy_to || '.', exec, accessFor, { write: true, projectOnly: true })
        let isDir = false
        try { isDir = (await stat(target)).isDirectory() } catch { isDir = !extname(target) }
        if (isDir) target = join(target, `${found.session.title.replace(/[\\/:*?"<>|\s]+/gu, '-').slice(0, 40)}-${String(found.asset.label).replace(/[\\/:*?"<>|\s]+/gu, '-').slice(0, 40)}${ext}`)
        else if (!extname(target)) target += ext
        target = await authorizedPath(target, exec, accessFor, { write: true, projectOnly: true })
        await mkdir(resolve(target, '..'), { recursive: true })
        target = await authorizedPath(target, exec, accessFor, { write: true, projectOnly: true })
        try { await copyFile(source, target, constants.COPYFILE_EXCL) }
        catch (error) { if (error.code === 'EEXIST') throw denied('目标文件已存在，本次没有覆盖；请换一个文件名。', 'FILE_EXISTS'); throw error }
        return `已复制 ${found.asset.label} 到 ${target}`
      }
      const ref = chatRef(exec)
      const sessions = args.all_sessions
        ? engine.state.sessions
        : engine.state.sessions.filter(session => session.chatRef && session.chatRef === ref)
      const lines = []
      for (const session of sessions.slice(0, args.all_sessions ? 6 : 1)) {
        lines.push(`创作「${session.title}」`)
        session.generations.forEach((generation, index) => {
          const head = `  第 ${index + 1} 轮 · ${generation.status === 'ok' ? '完成' : generation.status === 'error' ? '失败' : generation.status === 'uncertain' ? '待核对' : '生成中'} · ${generation.model}${generation.style ? ` · ${generation.style.title}` : ''} · ${generation.userText.slice(0, 40)}`
          lines.push(head)
          if (generation.status === 'uncertain') lines.push(`    ${uncertainAdvice(generation)}`)
          for (const asset of generation.assets || []) lines.push(`    - ${asset.label} asset_id=${asset.id}  ${join(ASSETS_DIR, asset.file)}`)
        })
      }
      return lines.length ? lines.join('\n') : '这次对话还没有生成过图片。'
    },
  })

  const saveStyleTool = securedTool({
    name: 'image_save_style',
    description: '把画风保存为风格技能。默认保存到当前项目的 .agents/skills，之后该项目对话可用 style 参数调用；只有用户要求跨项目复用且宿主允许写入全局目录时才传 project=false。可以从已生成图片取参考图和封面。只在用户明确要求保存、新建或更新风格时调用；更新已有风格要传 overwrite=true。',
    parameters: {
      title: { type: 'string', required: true, description: '风格中文名，如「宋体留白」。' },
      prompt: { type: 'string', required: true, description: '风格提示词，用 {subject} 表示画面主体，如「{subject}，大面积米白留白，细宋体竖排标题，低饱和」。只写风格，不写具体内容。' },
      name: { type: 'string', description: '技能名，style- 开头的小写英文；省略时按标题生成。' },
      summary: { type: 'string', description: '一句话说明这个风格适合什么。' },
      tags: { type: 'array', items: { type: 'string' }, description: '标签，如 ["海报","东方","极简"]。' },
      category: { type: 'string', description: '分类名，2–6 个字。优先用已有分类（image_styles 传 category="?" 查看），都不合适再新起。' },
      negative: { type: 'string', description: '要避免的元素。' },
      ratio: { type: 'string', enum: RATIOS, description: '默认画幅。' },
      prefer: { type: 'array', items: { type: 'string', enum: PROVIDER_IDS }, description: '偏好的模型，按优先级排列。' },
      ref_asset_ids: { type: 'array', items: { type: 'string' }, description: `作为风格参考图的已生成图片 asset_id（最多 ${MAX_STYLE_REFS} 张）。带参考图的风格不能用 MiniMax。` },
      ref_paths: { type: 'array', items: { type: 'string' }, description: '作为风格参考图的本地图片路径。' },
      cover_asset_id: { type: 'string', description: '作为风格封面的图片 asset_id；省略时用第一张参考图。' },
      guide: { type: 'string', description: '写给 agent 的使用说明（Markdown 正文）；省略时自动生成。' },
      project: { type: 'boolean', description: '有当前项目时默认为true，保存到项目 .agents/skills；false保存全局 ~/.agents/skills，需要宿主允许写入该目录。' },
      overwrite: { type: 'boolean', description: '同名风格已存在时更新它。' },
    },
    output: textOut,
    async execute(args, exec) {
      const cwd = sessionCwd(exec)
      if (!cwd && args.project !== false) throw denied('当前对话没有工作目录；请选择项目，或在用户要求全局复用时显式传 project=false。', 'invalid-path')
      const project = args.project ?? true
      if (project && !cwd) throw denied('当前对话没有工作目录，不能保存为项目风格。', 'invalid-path')
      const root = await authorizedPath(project ? join(cwd, '.agents', 'skills') : userSkillsDir(), exec, accessFor, { write: true })
      let name = (typeof args.name === 'string' ? args.name.trim().slice(0, 64) : '') || slugify(String(args.title || '').trim().slice(0, 40))
      if (!name.startsWith('style-')) name = 'style-' + name
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) throw denied('风格技能名只能用小写字母、数字和连字符。', 'invalid-style')
      await writableStyle(join(root, name), exec, accessFor, root)
      const refImages = []
      for (const id of (args.ref_asset_ids || []).slice(0, MAX_STYLE_REFS)) {
        const found = engine.locate(id)
        if (!found) return `找不到 asset_id=${id}。`
        refImages.push(await readAssetOriginal(found.asset))
      }
      for (const raw of (args.ref_paths || []).slice(0, MAX_STYLE_REFS)) {
        refImages.push(await fileToDataUrl(await authorizedPath(raw, exec, accessFor)))
      }
      let coverImage = ''
      if (args.cover_asset_id) {
        const found = engine.locate(args.cover_asset_id)
        if (!found) return `找不到封面 asset_id=${args.cover_asset_id}。`
        coverImage = await readAssetOriginal(found.asset)
      }
      await writableStyle(join(root, name), exec, accessFor, root)
      const result = await saveStyle({
        ...args,
        name,
        refImages,
        coverImage,
      }, {
        root,
        overwrite: args.overwrite === true,
      })
      styles.invalidate()
      return `${result.created ? '已新建' : '已更新'}风格 ${result.name}（v${result.version}）：${result.dir}/SKILL.md\n生图时用 style="${result.name}"；${project ? '此风格保存在当前项目内，在该项目对话中可用。' : '此全局风格可在其他项目和生图工作台里使用。'}`
    },
  })

  const categoryTool = securedTool({
    name: 'image_style_category',
    description: '整理风格库的分类：把一个或多个风格移到某个分类（分类不存在就新建），或清空分类。只改分类，不改风格本身，也不增加版本号。用户说「把 X 归到 Y」「按用途重新分一下类」「这几个都放进摄影」时用。先用 image_styles 传 category="?" 看现有分类。',
    parameters: {
      names: { type: 'array', required: true, items: { type: 'string' }, description: '风格技能名或中文名。' },
      category: { type: 'string', required: true, description: '目标分类名；传空字符串表示移出分类。' },
    },
    output: textOut,
    async execute(args, exec) {
      const cwd = sessionCwd(exec)
      const moved = []
      const missing = []
      for (const name of args.names.slice(0, 50)) {
        const style = await styles.get(name, cwd)
        if (!style) { missing.push(name); continue }
        const dir = await writableStyle(style.dir, exec, accessFor)
        await setStyleCategory({ ...style, dir }, args.category)
        moved.push(style.title)
      }
      styles.invalidate()
      const lines = []
      if (moved.length) lines.push(args.category ? `已把 ${moved.join('、')} 归到「${args.category}」。` : `已把 ${moved.join('、')} 移出分类。`)
      if (missing.length) lines.push(`没找到：${missing.join('、')}。`)
      return lines.join('\n') || '没有改动。'
    },
  })

  return [stylesTool, generateTool, editTool, upscaleTool, assetsTool, saveStyleTool, categoryTool]
}

async function fileToDataUrl(file) {
  const ext = extname(file).toLowerCase()
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ''
  if (!mime) throw new Error(`参考图只支持 PNG/JPEG/WebP：${file}`)
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error(`参考图不是普通文件：${file}`)
    if (info.size > 12 * 1024 * 1024) throw new Error(`参考图太大（>12MB）：${file}`)
    const buffer = await handle.readFile()
    if (buffer.length > 12 * 1024 * 1024) throw new Error(`参考图太大（>12MB）：${file}`)
    return `data:${mime};base64,${buffer.toString('base64')}`
  } finally { await handle.close() }
}

/** One-paragraph routing note added to every conversation's system prompt. */
export function routingNote(status, hub = true) {
  const ready = PROVIDER_ORDER.filter(id => status[id]).map(id => PROVIDER_DEFS[id].product)
  return [
    '## 生图',
    '本环境装了「生图工作台」插件，它是默认的生图方式：用户要生成或修改图片（海报、封面、插画、配图、表情包等）时，用 image_generate / image_edit，放大或变清晰用 image_upscale，不要改走其他生图服务或技能，除非用户明确点名。',
    '画风通过风格技能实现：用户提到某种风格、或想要「好看一点/有设计感」时，先用 image_styles 搜索，再把 name 传给 image_generate 的 style。风格技能默认不出现在技能目录里，只能这样查找。',
    '用户要把某种画风「存成风格/做成技能」时，用 image_save_style。',
    '这些工具只供本机所有者发起的对话使用；结果不确定时先查询原任务，不重新提交。',
    !hub ? '「接口与密钥」插件没有加载，暂时无法生图；用户要生图时，告诉对方先安装并启用它。'
      : ready.length ? `当前已配置：${ready.join('、')}。` : '当前还没有配置任何生图模型；用户要生图时，告诉对方打开「设置 → 接口与密钥」填写 API Key。',
  ].join('\n')
}
