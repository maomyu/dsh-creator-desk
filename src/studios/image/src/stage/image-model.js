/**
 * 生图画布的数据层：把插件里的创作记录翻成三个页面要的形状。
 *
 * 插件里的东西（session.generations / app.providers）跟画布要的
 * （rounds / frames / tasks / source）不是一回事，翻译只在这里做：
 * 全是纯函数，不读全局、不发请求，`test/stage-image-model.test.js` 直接盯这份。
 *
 * 一条原则：没有的东西不编。不知道价钱就不写价钱，没有原帖就如实说没有。
 */

/** 没有真图时用的底色（和原型同一组），按 id 稳定地取一个，重排不会换色。 */
const GRADIENTS = [
  'linear-gradient(155deg,#2b211c 0%,#6b4634 56%,#c99068 100%)',
  'linear-gradient(155deg,#19222e 0%,#2f4b62 56%,#7fa5bf 100%)',
  'linear-gradient(155deg,#1d2620 0%,#36503f 56%,#82a68d 100%)',
  'linear-gradient(155deg,#2f1d18 0%,#6d3527 56%,#c26a4b 100%)',
  'linear-gradient(155deg,#1f2229 0%,#3d4452 56%,#939bab 100%)',
  'linear-gradient(155deg,#2c2412 0%,#5d4a22 56%,#c6a25e 100%)',
  'linear-gradient(155deg,#241d28 0%,#4b3a58 56%,#a084b8 100%)',
  'linear-gradient(155deg,#192326 0%,#2d464b 56%,#78a0a8 100%)',
  'linear-gradient(155deg,#2a1d22 0%,#5c3a43 56%,#bb8591 100%)',
  'linear-gradient(155deg,#2b2618 0%,#6d6138 56%,#d6c08a 100%)',
  'linear-gradient(155deg,#132420 0%,#22514a 56%,#65b09b 100%)',
  'linear-gradient(155deg,#141518 0%,#262a33 56%,#5b6270 100%)',
]

/** 每句话都从这儿出，改措辞只改这一处。界面文字不出现仪器黑话。 */
export const SAY = {
  wrote: '已经写进下边的输入框，接着说就行。',
  saved: (name) => `《${name}》开始下载了。`,
  generating: (count) => (count > 1 ? `开始出 ${count} 张，出来会落到素材页。` : '开始出 1 张，出来会落到素材页。'),
  upscaling: (label, scale) => `正在把「${label}」放大 ${scale} 倍，好了会多出一张。`,
  accepted: (label) => `收下了「${label}」，素材页能选到它。`,
  dropped: (label) => `「${label}」不要了，这次的结果留在任务里备查。`,
  retried: (label) => `「${label}」重新跑一次。`,
  registered: '原帖已登记，原有描述已保留。',
  noSource: '还没有登记原帖。',
  busy: '还有图在出，等这一轮回来再发。',
  notConfigured: '还没有连上任何出图接口，先去「接口与密钥」插件连一个。',
}

export function toneFor(seed) {
  const text = String(seed ?? '')
  let hash = 0
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) % 100000
  }
  return GRADIENTS[hash % GRADIENTS.length]
}

const pad = (n) => String(n).padStart(2, '0')

/** 几点了。没有时间就空着，不编「刚刚」。 */
export function formatWhen(createdAt, now = Date.now()) {
  if (!createdAt) return ''
  const delta = Math.max(0, now - createdAt)
  const day = new Date(createdAt)
  if (delta < 60_000) return '刚刚'
  if (delta < 60 * 60_000) return `${Math.floor(delta / 60_000)} 分钟前`
  const sameDay = new Date(now).toDateString() === day.toDateString()
  if (sameDay) return `今天 ${pad(day.getHours())}:${pad(day.getMinutes())}`
  return `${pad(day.getMonth() + 1)}-${pad(day.getDate())} ${pad(day.getHours())}:${pad(day.getMinutes())}`
}

/** 一句话压成短标签，长句截断加省略号。 */
export function shortLabel(text, max = 16) {
  const clean = String(text || '').replace(/\s+/gu, ' ').trim()
  if (!clean) return ''
  return clean.length > max ? clean.slice(0, max) + '…' : clean
}

/** 一轮叫什么：改图、放大、还是新的一轮。 */
export function roundLabel(generation, index) {
  if (generation?.upscale) return shortLabel(`放大 ${generation.parentLabel || '上一张'}`, 18)
  if (generation?.edit && generation.parentLabel) return shortLabel(`改 ${generation.parentLabel}`, 18)
  const said = shortLabel(generation?.userText || generation?.prompt || '', 18)
  return said || `第 ${index + 1} 轮`
}

/** 这一轮现在是什么状态：跑着 / 好了 / 没成 / 待核对。 */
export function roundStatus(generation) {
  const status = generation?.status
  if (status === 'running') return 'running'
  if (status === 'failed' || status === 'error') return 'failed'
  // 重启时没等到结果的那几条：能查原任务，先当待核对
  if (status === 'uncertain') return 'review'
  return 'ok'
}

/** 比例：有真实宽高就按宽高算，没有就用出图时选的那个。 */
export function ratioOf(asset, generation) {
  const width = Number(asset?.width)
  const height = Number(asset?.height)
  if (width > 0 && height > 0) {
    const value = width / height
    if (Math.abs(value - 1) < 0.02) return '1:1'
    if (Math.abs(value - 16 / 9) < 0.03) return '16:9'
    if (Math.abs(value - 4 / 3) < 0.03) return '4:3'
    if (Math.abs(value - 3 / 4) < 0.03) return '3:4'
    return `${width} : ${height}`
  }
  return generation?.params?.ratio || ''
}

/** 一个资源 → 墙上一张图。 */
export function frameOf(asset, generation, index) {
  return {
    id: asset.id,
    roundId: generation.id,
    index: index + 1,
    title: asset.label || `第 ${index + 1} 张`,
    tone: toneFor(asset.id),
    url: asset.url,
    ratio: ratioOf(asset, generation),
    width: Number(asset.width) || 0,
    height: Number(asset.height) || 0,
    status: 'ready',
    secs: generation.elapsedMs ? Math.max(1, Math.round(generation.elapsedMs / 1000)) : undefined,
    prompt: generation.expandedPrompt || generation.userText || '',
    ...(generation.upscale
      ? {
          scale: generation.upscale.factor,
          upscaledFrom: { tone: toneFor(generation.parentAssetId || generation.parentId), url: generation.parentUrl },
        }
      : {}),
  }
}

/** 本轮一共几张：答应了要几张，已经出了几张，都要能看出来。 */
export function roundSize(generation) {
  const done = Array.isArray(generation?.assets) ? generation.assets.length : 0
  const asked = Number(generation?.params?.count) || 0
  return Math.max(done, asked, generation?.status === 'running' ? 1 : 0)
}

export function generationOperation(generation) {
  return generation?.upscale?.label || generation?.providerProduct || generation?.model || generation?.provider || ''
}

/** 五个页面的「轮次」。 */
export function toRounds(generations, now) {
  return (Array.isArray(generations) ? generations : []).map((generation, index) => ({
    id: generation.id,
    label: roundLabel(generation, index),
    when: formatWhen(generation.createdAt, now),
    prompt: generation.expandedPrompt || generation.userText || '',
    count: roundSize(generation),
    price: 0,
    styleName: generation.style?.title || '',
    model: generationOperation(generation),
    status: roundStatus(generation),
    elapsedMs: generation.elapsedMs || 0,
  }))
}

/** 图墙上的每一张。跑着的那一轮先摆出来几张还没到的位。 */
export function toFrames(generations) {
  const frames = []
  for (const generation of Array.isArray(generations) ? generations : []) {
    const assets = Array.isArray(generation.assets) ? generation.assets : []
    assets.forEach((asset, index) => frames.push(frameOf(asset, generation, index)))
    const status = roundStatus(generation)
    if (status === 'running' || status === 'failed' || status === 'review') {
      const total = roundSize(generation)
      for (let index = assets.length; index < total; index += 1) {
        frames.push({
          id: `${generation.id}-wait-${index + 1}`,
          roundId: generation.id,
          index: index + 1,
          title: status === 'running' ? '还在出' : '没出来',
          tone: toneFor(generation.id + index),
          ratio: generation.params?.ratio || '3:4',
          width: 0,
          height: 0,
          status: status === 'running' ? 'running' : 'failed',
          note: generation.error || '',
          prompt: generation.prompt || '',
        })
      }
    }
  }
  return frames
}

/** 任务页：在跑的、待核对的、没成的。 */
export function toTasks(generations, now) {
  const tasks = []
  for (const generation of Array.isArray(generations) ? generations : []) {
    const status = roundStatus(generation)
    if (status === 'ok') continue
    tasks.push({
      id: generation.id,
      prompt: generation.expandedPrompt || generation.userText || '',
      status: status === 'review' ? 'review' : status,
      when: formatWhen(generation.createdAt, now),
      price: 0,
      roundId: generation.id,
      roundLabel: roundLabel(generation, 0),
      error: generation.error || '',
      tone: toneFor(generation.id),
    })
  }
  return tasks
}

const PROVIDER_TITLE = {
  seedream: 'Seedream',
  minimax: 'MiniMax',
  qwen: '通义万相',
  fal: 'fal.ai',
}

/** 页签只有三页。以前存在本机的风格页、密钥页已经去掉，读回来落到素材。 */
export const STAGE_TABS = ['assets', 'tasks', 'source']

export function normalizeStageTab(tab) {
  return STAGE_TABS.includes(tab) ? tab : 'assets'
}

/** 参考图：插件里的图带真地址，画布直接用。 */
export function toRefs(refs) {
  return (Array.isArray(refs) ? refs : []).map((ref) => ({
    id: ref.id,
    title: ref.name || ref.label || '参考图',
    tone: toneFor(ref.id),
    url: ref.url,
  }))
}

/** 原帖：这条创作是从哪来的。插件只在对话里开了的创作上记过。 */
export function toSource(generations) {
  const list = Array.isArray(generations) ? generations : []
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const origin = list[index]?.origin
    if (origin && (origin.ref || origin.label)) {
      return {
        url: origin.ref || '',
        account: origin.label || (origin.kind === 'chat' ? '对话' : '工作台'),
        day: formatWhen(list[index].createdAt),
        note: list[index].expandedPrompt || list[index].userText || '',
      }
    }
  }
  return null
}

/** 出图确认卡：这一组要出什么、几张、走哪个接口。 */
export function toQuote({ draft, count, provider, style, model }) {
  return {
    prompt: String(draft || '').trim(),
    count: Number(count) || 1,
    perImage: 0,
    model: PROVIDER_TITLE[provider] || model || '自动挑一个',
    eta: '',
    styleName: style?.title || '',
  }
}

/** 整块画布的状态。 */
export function toStageState({ session, app, refs, draft, count, provider, style, tab, now = Date.now() }) {
  const generations = Array.isArray(session?.generations) ? session.generations : []
  const frames = toFrames(generations)
  const tasks = toTasks(generations, now)
  const running = generations.some((generation) => generation.status === 'running')
  return {
    tab,
    rounds: toRounds(generations, now),
    frames,
    refs: toRefs(refs),
    refLimit: Number(app?.limits?.maxRefs) || 10,
    tasks,
    selectedId: session?.selectedAssetId || '',
    activeRoundId: session?.selectedGenerationId || generations[generations.length - 1]?.id || '',
    running: running ? { done: 0, total: tasks.filter((task) => task.status === 'running').length } : undefined,
    quote: toQuote({ draft, count, provider, style, model: app?.providers?.[provider]?.model }),
    source: session?.source?.url
      ? { ...session.source, account: '已登记', registered: true }
      : toSource(generations),
    configured: Number(app?.configuredCount) || 0,
    selectedFrame: frames.find((frame) => frame.id === (session?.selectedAssetId || '')) || null,
    hasRunning: running,
  }
}
