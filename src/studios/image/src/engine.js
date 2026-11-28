/**
 * The one generation engine. The workbench panel (RPC) and the conversation
 * tools both call into this: provider choice, reference limits, style
 * expansion, persistence and lineage live here and nowhere else.
 */
import { createHash, randomUUID } from 'node:crypto'
import {
  HUB_MISSING,
  PROVIDER_DEFS,
  PROVIDER_ORDER,
  getDefinition,
  isProvider,
  sniffMime,
} from './providers.js'
import { newSession, persistAsset, readAssetOriginal, saveState } from './store.js'
import { composePrompt, styleRefImages } from './styles-lib.js'
import { uncertainAdvice } from './reuse.js'
import { ensureProject, projectGenerations, projectOf, sameProject } from './project-state.js'

export const MAX_TEXT = 4_000
const EDIT_VERBS = ['改', '换', '去掉', '删掉', '加', '放大', '缩小', '压小', '提亮', '压暗', '调', '保留', '不要', '别', '局部', '修', '移', '往', '变成', '把']

export function titleFromText(text) {
  const clean = String(text || '').replace(/\s+/gu, ' ').trim()
  if (!clean) return '新的创作'
  return clean.length > 24 ? clean.slice(0, 24) + '…' : clean
}

export function isEditRequest(text) {
  const value = String(text || '')
  return EDIT_VERBS.some(verb => value.includes(verb))
}

async function keepReferences(project, images, labels) {
  for (const [index, image] of images.entries()) {
    const match = /^data:image\/(?:png|jpeg|webp|gif);base64,(.+)$/iu.exec(image)
    if (!match || match[1].length > 16 * 1024 * 1024) continue
    const buffer = Buffer.from(match[1], 'base64')
    const mime = sniffMime(buffer, '')
    if (!mime) continue
    const digest = createHash('sha256').update(buffer).digest('hex')
    if (project.references.some(item => item.digest === digest)) continue
    const asset = await persistAsset(buffer, mime)
    if (!project.references.some(item => item.digest === digest)) {
      project.references.push({ ...asset, digest, label: labels[index] || '参考图' })
    }
  }
}

export function looksLikeType(text) {
  return /(字|标题|文案|排版|海报字|文字|题字)/u.test(String(text || ''))
}

export function shortLabel(index) {
  return String.fromCharCode(65 + index)
}

// An edit of "B" is "B2"; an edit of "B2" is "B3" — keeps lineage readable.
export function editLabel(parentLabel, index = 0) {
  // An enlarged picture ("B·2×") is edited as the picture it came from.
  const match = /^([A-Z]+)(\d*)$/u.exec(String(parentLabel || '').split('·')[0])
  if (!match) return shortLabel(index)
  const next = (Number(match[2]) || 1) + 1
  return index ? `${match[1]}${next}${shortLabel(index)}` : `${match[1]}${next}`
}

// A 2× of "B" is "B·2×": the letter still says which picture it came from.
export function upscaleLabel(parentLabel, factor) {
  const base = String(parentLabel || '').split('·')[0] || 'A'
  return `${base}·${factor}×`
}

export const UPSCALE_OUTDATED = '高清放大需要新版「接口与密钥」（0.5.0 起）；在插件中心更新它就可以，不用重启。'

/** Map an aspect ratio to a concrete size the provider accepts. */
export function sizeForRatio(provider, ratio, fallback) {
  const match = /^(\d{1,2}):(\d{1,2})$/u.exec(String(ratio || ''))
  if (!match) return fallback
  const w = Number(match[1])
  const h = Number(match[2])
  // Seedream wants ~4MP at 2K; the others are happy around 1MP.
  const area = ['seedream', 'fal'].includes(provider) ? 2048 * 2048 : 1024 * 1024
  // Pick a unit that keeps the ratio exact and both sides multiples of 16.
  const unit = Math.max(16, Math.round(Math.sqrt(area / (w * h)) / 16) * 16)
  return `${w * unit}x${h * unit}`
}

function fail(message, code) {
  return Object.assign(new Error(message), { code })
}

export class Engine {
  /**
   * @param {object} deps
   * @param {() => object} deps.state - live state object
   * @param {(id: string) => object} deps.sessionById
   * @param {() => object} deps.activeSession
   * @param {() => Promise<Record<string, boolean>>} deps.providerStatus
   * @param {() => object|undefined} deps.hub - the mediaProviders service
   * @param {import('./styles-lib.js').StyleLibrary} deps.styles
   * @param {object} [deps.logger]
   */
  constructor(deps) {
    this.deps = deps
    this.jobs = new Map()
    this.listeners = new Set()
  }

  get state() {
    return this.deps.state()
  }

  onSettled(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  chooseProvider(requested, { text, edit, status, referenceCount, prefer = [], fallback = '' }) {
    const configured = PROVIDER_ORDER.filter(provider => status[provider])
    if (configured.length === 0) {
      throw fail('还没有配置生图模型的密钥。打开「设置 → 接口与密钥」填一个 API Key。', 'no-provider')
    }
    if (isProvider(requested)) {
      const def = PROVIDER_DEFS[requested]
      if (!status[requested]) throw fail(`${def.label} 还没有配置密钥；打开「设置 → 接口与密钥」填写。`, 'provider-unconfigured')
      if (referenceCount > def.maxRefs) {
        throw fail(def.maxRefs
          ? `${def.product} 最多支持 ${def.maxRefs} 张参考图；这次有 ${referenceCount} 张（含风格参考图）。`
          : `${def.product} 不支持参考图；这次有 ${referenceCount} 张（含风格参考图）。换成 Seedream 或 Qwen。`, 'too-many-references')
      }
      return requested
    }
    const usable = configured.filter(provider => PROVIDER_DEFS[provider].maxRefs >= referenceCount)
    if (!usable.length) {
      throw fail(`已配置的模型都放不下 ${referenceCount} 张参考图（Seedream ≤ 10，Qwen 3.0 ≤ 3，MiniMax 不支持）。减少参考图，或先配置 Seedream。`, 'too-many-references')
    }
    if (edit) {
      const editor = ['seedream', 'qwen', 'fal'].find(provider => usable.includes(provider))
      if (editor) return editor
      throw fail('改图需要支持参考图的模型；MiniMax H3 当前只做文生图。', 'unsupported-edit')
    }
    // A style's preference wins; then the default chosen in 设置 → 接口与密钥.
    const preferred = prefer.find(provider => usable.includes(provider)) || (usable.includes(fallback) ? fallback : undefined)
    if (looksLikeType(text) && usable.includes('qwen') && (!preferred || prefer.includes('qwen'))) return 'qwen'
    if (preferred) return preferred
    if (referenceCount > 0 && usable.includes('seedream')) return 'seedream'
    return usable[0]
  }

  /**
   * Start a generation. Returns as soon as the round is recorded; the image
   * request runs in the background. `wait()` resolves when it settles.
   *
   * @param {object} input
   * @param {string} input.text - what the user asked for (shown in the log)
   * @param {string} [input.prompt] - a confirmed, expanded prompt to send
   *        instead of `text` (the style is still appended)
   * @param {string} [input.sessionId]
   * @param {string} [input.provider] - 'auto' | provider id
   * @param {number} [input.count]
   * @param {string[]} [input.referenceImages] - data URLs
   * @param {string[]} [input.referenceLabels]
   * @param {string} [input.styleName]
   * @param {string} [input.ratio]
   * @param {string} [input.cwd] - for project-scoped styles
   * @param {{ generationId?: string, assetId?: string } | null} [input.editOf]
   *        explicit edit target; when omitted and `autoEdit` is set, the
   *        session selection is used if the text reads like an edit.
   * @param {boolean} [input.autoEdit]
   * @param {object} [input.origin] - { kind: 'panel' | 'chat', label?, ref?, sourceSessionId? }
   */
  async start(input) {
    const session = input.sessionId ? this.deps.sessionById(input.sessionId) : this.deps.activeSession()
    if (!session) throw fail('这个创作已经不存在了。', 'not-found')
    const text = typeof input.text === 'string' ? input.text.trim() : ''
    if (!text) throw fail('先写一句你想做的画面。', 'empty-prompt')
    if (text.length > MAX_TEXT) throw fail('这次描述太长了，精简到 4000 字以内再发。', 'too-long')

    // A studio draft can be tried before it is saved; it behaves like a style
    // with no reference images and is recorded as a draft.
    const draft = input.draftStyle && typeof input.draftStyle === 'object' && input.draftStyle.prompt ? {
      name: '',
      title: String(input.draftStyle.title || '未保存的草稿').slice(0, 40),
      prompt: String(input.draftStyle.prompt).slice(0, 2000),
      negative: String(input.draftStyle.negative || '').slice(0, 600),
      ratio: String(input.draftStyle.ratio || ''),
      prefer: Array.isArray(input.draftStyle.prefer) ? input.draftStyle.prefer : [],
      refs: [],
      version: 0,
      draft: true,
    } : null
    const style = draft || (input.styleName ? await this.deps.styles.get(input.styleName, input.cwd) : null)
    if (!draft && input.styleName && !style) {
      throw fail(`没有找到风格「${input.styleName}」。先用 image_styles 搜索，或在生图工作台的风格库里确认名字。`, 'style-not-found')
    }

    // Edit target: explicit beats implicit; implicit only when the text reads like an edit.
    let target = null
    if (input.editOf?.assetId || input.editOf?.generationId) {
      target = this.findAsset(session, input.editOf.generationId, input.editOf.assetId)
      if (!target) throw fail('要修改的那张图找不到了；换一张再试。', 'missing-image')
    } else if (input.autoEdit && isEditRequest(text)) {
      target = this.findAsset(session, session.selectedGenerationId, session.selectedAssetId)
    }

    const supplied = Array.isArray(input.referenceImages)
      ? input.referenceImages.filter(value => typeof value === 'string' && value.startsWith('data:image/')).slice(0, 10)
      : []
    const suppliedLabels = Array.isArray(input.referenceLabels)
      ? input.referenceLabels.map(label => String(label || '').trim().slice(0, 30)).slice(0, supplied.length)
      : []
    let referenceImages = [...supplied]
    let referenceLabels = [...suppliedLabels]
    let edit = false
    if (target && (input.editOf || supplied.length === 0)) {
      try {
        referenceImages = [await readAssetOriginal(target.asset), ...referenceImages]
        referenceLabels = [`${target.asset.label || '上一张'} · 上轮成片`, ...referenceLabels]
        edit = true
      } catch {
        throw fail('选中的图片文件读取失败；换一张再试。', 'missing-image')
      }
    }
    const styleRefs = style && !style.draft ? await styleRefImages(style) : []
    const totalRefs = referenceImages.length + styleRefs.length

    const hub = this.deps.hub?.()
    if (!hub) throw fail(HUB_MISSING, 'no-hub')
    const status = await this.deps.providerStatus()
    const fallback = hub.defaultProvider?.('image')
    const provider = this.chooseProvider(input.provider, {
      fallback: isProvider(fallback) ? fallback : '',
      text,
      edit,
      status,
      referenceCount: totalRefs,
      prefer: style?.prefer || [],
    })
    // Style refs go last so an edit's source image stays first.
    const allRefs = [...referenceImages, ...styleRefs].slice(0, PROVIDER_DEFS[provider].maxRefs)
    const resolved = hub.settings('image', provider) || {}
    const settings = { model: resolved.model, size: resolved.defaults?.size || PROVIDER_DEFS[provider].defaultSize }
    const def = PROVIDER_DEFS[provider]
    const ratio = input.ratio || style?.ratio || ''
    const size = ratio ? sizeForRatio(provider, ratio, settings.size) : (style?.size || settings.size)
    const count = edit ? 1 : Math.max(1, Math.min(4, Number(input.count) || 1))
    const confirmed = typeof input.prompt === 'string' ? input.prompt.trim().slice(0, MAX_TEXT) : ''
    const prompt = composePrompt(style, confirmed || text)
    const parentLabel = edit ? (target.asset.label || '') : ''

    const generation = {
      id: 'gen-' + randomUUID(),
      userText: text,
      prompt,
      ...(confirmed ? { expandedPrompt: confirmed } : {}),
      assistantText: edit
        ? `基于「${parentLabel || '上一张'}」只改你指出的局部${style ? `，保持「${style.title}」风格` : ''}。`
        : `用 ${def.product}${style ? ` · 「${style.title}」风格` : ''} 出 ${count} 张 ${size}${totalRefs ? `，参考 ${totalRefs} 张` : ''}。`,
      provider,
      model: def.product,
      modelId: settings.model,
      edit,
      parentId: edit ? target.generation.id : null,
      parentAssetId: edit ? target.asset.id : null,
      parentLabel,
      style: style ? { name: style.name, title: style.title, version: style.version, refCount: styleRefs.length, ...(style.draft ? { draft: true } : {}) } : null,
      referenceCount: allRefs.length,
      referenceLabels: [...referenceLabels, ...styleRefs.map((_, index) => `风格参考 ${index + 1}`)].slice(0, allRefs.length),
      origin: input.origin && typeof input.origin === 'object' ? {
        kind: input.origin.kind === 'chat' ? 'chat' : 'panel',
        label: String(input.origin.label || '').slice(0, 60),
        ref: String(input.origin.ref || '').slice(0, 120),
        ...(typeof input.origin.sourceSessionId === 'string' && input.origin.sourceSessionId.trim() &&
          { sourceSessionId: input.origin.sourceSessionId.trim().slice(0, 160) }),
      } : { kind: 'panel', label: '', ref: '' },
      status: 'running',
      error: '',
      createdAt: Date.now(),
      completedAt: 0,
      elapsedMs: 0,
      params: { size, ratio, count, referenceCount: allRefs.length },
      assets: [],
    }
    if (session.generations.some(item => item.status === 'running')) {
      throw fail('这个创作里还有一轮在生成；等它完成，或新建一个创作。', 'busy')
    }
    const project = ensureProject(this.state, session, session.external ? session.title : titleFromText(text))
    session.generations.push(generation)
    if (!session.external && (session.generations.length === 1 || session.title === '新的创作')) session.title = titleFromText(text)
    session.updatedAt = Date.now()
    session.selectedGenerationId = generation.id
    session.selectedAssetId = ''
    if (input.persistReferences) {
      await keepReferences(project, supplied, suppliedLabels).catch(error => {
        this.deps.logger?.warn?.('image-workbench: reference save failed (%s)', error?.message ?? error)
      })
    }
    await saveState(this.state)

    const promise = this.run(session, generation, {
      hub,
      provider,
      caller: input.origin?.kind === 'chat' ? '生图工作台 · 对话' : '生图工作台',
      prompt,
      count,
      size,
      referenceImages: allRefs,
      edit,
    })
    this.jobs.set(generation.id, promise)
    promise.finally(() => this.jobs.delete(generation.id))
    return { session, generation }
  }

  /** What enlarging can do right now, as the hub reports it. Never throws. */
  async upscaleInfo() {
    const hub = this.deps.hub?.()
    if (!hub) return { available: false, reason: HUB_MISSING, modes: [] }
    if (typeof hub.upscalers !== 'function' || typeof hub.upscaleImage !== 'function') return { available: false, reason: UPSCALE_OUTDATED, modes: [] }
    try {
      const info = await hub.upscalers()
      return { available: Boolean(info.available), reason: info.reason || '', modes: Array.isArray(info.modes) ? info.modes : [] }
    } catch (error) {
      return { available: false, reason: String(error?.message || '暂时读不到放大方式。'), modes: [] }
    }
  }

  /**
   * Enlarge one finished picture. Recorded as a round of its own, linked to
   * the picture it came from, so before and after can be compared.
   * @param {object} input
   * @param {string} [input.sessionId]
   * @param {string} [input.generationId]
   * @param {string} input.assetId
   * @param {'faithful'|'restore'} [input.mode]
   * @param {2|4} [input.factor]
   * @param {object} [input.origin]
   */
  async upscale(input) {
    const found = this.locate(input.assetId, input.sessionId)
    if (!found) throw fail('要放大的那张图找不到了；换一张再试。', 'missing-image')
    const { generation: source, asset } = found
    const session = input.sessionId ? this.deps.sessionById(input.sessionId) : found.session
    const info = await this.upscaleInfo()
    if (!info.available) throw fail(info.reason, info.modes.length ? 'provider-unconfigured' : 'no-upscaler')
    const mode = info.modes.find(item => item.id === (input.mode || 'faithful'))
    if (!mode) throw fail('没有这种放大方式；可选高清放大（faithful）或高清修复（restore）。', 'invalid-mode')
    const factor = Number(input.factor) || 2
    if (!mode.factors.includes(factor)) throw fail(`${mode.label}支持 ${mode.factors.join(' 倍或 ')} 倍。`, 'invalid-factor')
    if (asset.width && asset.height && asset.width * asset.height * factor * factor > mode.maxOutputPixels) {
      const smaller = mode.factors.find(item => item < factor && asset.width * asset.height * item * item <= mode.maxOutputPixels)
      throw fail(`${asset.label} 是 ${asset.width} × ${asset.height}，${mode.label} ${factor} 倍会超过上限。${smaller ? `改用 ${smaller} 倍可以。` : '它已经足够大了。'}`, 'too-large')
    }
    let image
    try { image = await readAssetOriginal(asset) } catch { throw fail('选中的图片文件读取失败；换一张再试。', 'missing-image') }

    // What the picture shows: for a picture that was itself enlarged, the words of the original.
    const describe = String(source.upscale ? source.prompt : (source.expandedPrompt || source.userText) || '').slice(0, 600)
    const generation = {
      id: 'gen-' + randomUUID(),
      userText: `${mode.label} ${asset.label} · ${factor} 倍`,
      prompt: describe,
      assistantText: `把「${asset.label}」${mode.label}到 ${factor} 倍${asset.width && asset.height ? `（${asset.width * factor} × ${asset.height * factor}）` : ''}。${mode.id === 'restore' ? '会重画细节，细处可能和原图略有不同。' : '只放大变清晰，不改内容。'}`,
      provider: 'fal',
      model: mode.product,
      modelId: '',
      edit: false,
      upscale: { mode: mode.id, label: mode.label, factor },
      parentId: source.id,
      parentAssetId: asset.id,
      parentLabel: asset.label || '',
      style: null,
      referenceCount: 0,
      referenceLabels: [],
      origin: input.origin && typeof input.origin === 'object' ? {
        kind: input.origin.kind === 'chat' ? 'chat' : 'panel',
        label: String(input.origin.label || '').slice(0, 60),
        ref: String(input.origin.ref || '').slice(0, 120),
      } : { kind: 'panel', label: '', ref: '' },
      status: 'running',
      error: '',
      createdAt: Date.now(),
      completedAt: 0,
      elapsedMs: 0,
      params: { size: asset.width && asset.height ? `${asset.width * factor}x${asset.height * factor}` : '', ratio: '', count: 1, referenceCount: 0 },
      assets: [],
    }
    if (session.generations.some(item => item.status === 'running')) {
      throw fail('这个创作里还有一轮在生成；等它完成再放大。', 'busy')
    }
    ensureProject(this.state, session, session.title)
    session.generations.push(generation)
    session.updatedAt = Date.now()
    session.selectedGenerationId = generation.id
    session.selectedAssetId = ''
    await saveState(this.state)

    const promise = this.run(session, generation, {
      hub: this.deps.hub(),
      upscale: generation.upscale,
      image,
      // The restore model reads a description; what the picture was made from is the best one we have.
      prompt: mode.id === 'restore' ? describe : '',
      caller: input.origin?.kind === 'chat' ? '生图工作台 · 对话' : '生图工作台',
    })
    this.jobs.set(generation.id, promise)
    promise.finally(() => this.jobs.delete(generation.id))
    return { session, generation }
  }

  /** Resolve when a generation settles (or immediately if it already has). */
  async wait(generationId, signal) {
    const job = this.jobs.get(generationId)
    if (!job) return
    if (!signal) return job
    await Promise.race([
      job,
      new Promise((_, reject) => {
        if (signal.aborted) reject(signal.reason)
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
    ])
  }

  async run(session, generation, job) {
    const startedAt = Date.now()
    try {
      const result = job.upscale
        ? await job.hub.upscaleImage({ image: job.image, mode: job.upscale.mode, factor: job.upscale.factor, prompt: job.prompt, caller: job.caller })
        : await job.hub.generateImage({
          provider: job.provider,
          prompt: job.prompt,
          count: job.count,
          size: job.size,
          referenceImages: job.referenceImages,
          caller: job.caller,
        })
      if (result.taskId) generation.taskId = result.taskId
      if (Number.isSafeInteger(result.chargedMicros)) generation.chargedMicros = result.chargedMicros
      const images = result.images || []
      if (result.model) generation.modelId = result.model
      if (!images.length) throw new Error('模型没有返回图片。')
      const assets = []
      for (const image of images) {
        const asset = await persistAsset(image.buffer, image.mime)
        asset.label = generation.upscale ? upscaleLabel(generation.parentLabel, generation.upscale.factor)
          : generation.edit ? editLabel(generation.parentLabel, assets.length) : shortLabel(assets.length)
        if (!asset.width && image.width) asset.width = image.width
        if (!asset.height && image.height) asset.height = image.height
        assets.push(asset)
      }
      generation.assets = assets
      generation.status = 'ok'
      generation.error = ''
      generation.assistantText = generation.upscale
        ? `${generation.upscale.label}好了：${assets[0].width && assets[0].height ? `${assets[0].width} × ${assets[0].height}` : `${generation.upscale.factor} 倍`}。切到「看细节」，同一处对照前后。`
        : generation.edit
        ? '这一版改好了。继续选一张，或直接说下一处要改什么。'
        : `出好了，这次是 ${assets.length} 张。选一张继续改，或直接说下一处。`
    } catch (error) {
      generation.status = error?.uncertain ? 'uncertain' : 'error'
      if (typeof error?.taskId === 'string') generation.taskId = error.taskId
      generation.error = typeof error?.message === 'string' && error.message.trim()
        ? error.message.trim().slice(0, 500)
        : '这一轮没有生成成功，请稍后再试。'
      if (generation.status === 'uncertain') generation.error += ' ' + uncertainAdvice(generation)
      generation.assistantText = generation.error
    } finally {
      delete generation.recovering
      generation.completedAt = Date.now()
      generation.elapsedMs = Math.max(0, generation.completedAt - startedAt)
      session.activityAt = generation.completedAt
      if (generation.status === 'ok' && generation.assets.length) {
        session.selectedGenerationId = generation.id
        session.selectedAssetId = generation.assets[0].id
      }
      session.updatedAt = generation.completedAt
      try {
        await saveState(this.state)
      } catch (error) {
        this.deps.logger?.warn?.('image-workbench: state save failed (%s)', error?.message ?? error)
      }
      for (const listener of this.listeners) {
        try { listener(session, generation) } catch {}
      }
    }
  }

  findAsset(session, generationId, assetId) {
    const generations = projectGenerations(this.state, session)
    if (assetId) {
      for (const generation of generations) {
        const asset = generation.assets?.find(item => item.id === assetId)
        if (asset) return { generation, asset }
      }
    }
    const generation = generations.find(item => item.id === generationId)
    const asset = generation?.assets?.[0]
    return asset ? { generation, asset } : null
  }

  /** Find an asset anywhere by id, or by "<round>/<label>" inside a session. */
  locate(ref, sessionId) {
    const value = String(ref || '').trim()
    if (!value) return null
    const current = sessionId ? this.deps.sessionById(sessionId) : null
    for (const session of this.state.sessions) {
      if (sessionId && !sameProject(this.state, current, session)) continue
      for (const generation of session.generations || []) {
        const asset = generation.assets?.find(item => item.id === value)
        if (asset) return { session, generation, asset }
      }
    }
    const match = /^(\d+)\s*[/·.\- ]\s*([A-Z]+\d*[A-Z]?)$/iu.exec(value)
    if (match && sessionId) {
      const session = this.deps.sessionById(sessionId)
      const generation = session?.generations?.[Number(match[1]) - 1]
      const asset = generation?.assets?.find(item => String(item.label).toUpperCase() === match[2].toUpperCase())
      if (asset) return { session, generation, asset }
    }
    return null
  }

  /** The workbench session that belongs to one DSH conversation. */
  sessionForChat(chatId, title, projectOrigin) {
    const key = String(chatId || '')
    let session = key ? this.state.sessions.find(item => item.chatRef === key) : null
    if (!session) {
      session = newSession(title ? titleFromText(title) : '对话生图')
      session.chatRef = key
      session.origin = 'chat'
      session.projectOrigin = projectOrigin || { kind: 'unknown' }
      this.state.sessions.unshift(session)
    } else if (projectOrigin && (!session.projectOrigin || session.projectOrigin.kind === 'unknown')) {
      session.projectOrigin = projectOrigin
      const project = projectOf(this.state, session)
      if (project?.origin.kind === 'unknown') project.origin = projectOrigin
    }
    return session
  }

  providerLabel(provider) {
    return getDefinition(provider)?.product || provider
  }
}
