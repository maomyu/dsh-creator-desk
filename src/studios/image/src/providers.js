export const PROVIDER_DEFS = {
  seedream: {
    id: 'seedream',
    label: 'Seedream',
    product: 'Seedream 5.0 Pro',
    vendor: 'ByteDance Seed',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-seedream-5-0-pro-260628',
    defaultSize: '2K',
    maxRefs: 10,
    supportsReferences: true,
    refsHint: '最多 10 张参考图（1 张也可）',
    docs: 'https://docs.volcengine.com/docs/ark/image-generation-api?lang=zh',
  },
  minimax: {
    id: 'minimax',
    label: 'MiniMax',
    product: 'MiniMax H3 Image',
    vendor: 'MiniMax',
    defaultBaseUrl: 'https://api.minimax.io/v1',
    defaultModel: 'MiniMax-H3-Image',
    defaultSize: '1024x1024',
    maxRefs: 0,
    supportsReferences: false,
    refsHint: 'H3 当前适配器只支持文生图，不支持参考图',
    docs: 'https://platform.minimax.io/docs/api-reference/image-generation-h3-generations',
  },
  qwen: {
    id: 'qwen',
    label: 'Qwen',
    product: 'Qwen-Image 3.0 Pro',
    vendor: 'Alibaba Cloud Model Studio',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-image-3.0-pro',
    defaultSize: '1024x1024',
    maxRefs: 3,
    supportsReferences: true,
    refsHint: '3.0 系列最多 3 张参考图（2.1 系列可到 10 张）',
    docs: 'https://help.aliyun.com/en/model-studio/qwen-image-generation-and-editing-api-reference',
  },
  fal: {
    id: 'fal', label: 'fal.ai', product: 'Seedream 4.5（fal）', vendor: 'fal.ai · ByteDance',
    defaultBaseUrl: 'https://queue.fal.run', defaultModel: 'fal-ai/bytedance/seedream/v4.5/text-to-image',
    defaultSize: 'auto_2K', maxRefs: 10, supportsReferences: true,
    refsHint: '最多 10 张参考图；使用 fal.ai 密钥', docs: 'https://fal.ai/models/fal-ai/bytedance/seedream/v4.5/text-to-image/api',
  },
}

export const PROVIDER_ORDER = ['seedream', 'minimax', 'qwen', 'fal']

export class ProviderError extends Error {
  constructor(message, code = 'provider-error') {
    super(message)
    this.name = 'ProviderError'
    this.code = code
  }
}

export function isProvider(value) {
  return typeof value === 'string' && Object.hasOwn(PROVIDER_DEFS, value)
}

export function getDefinition(provider) {
  return isProvider(provider) ? PROVIDER_DEFS[provider] : null
}

export const HUB_MISSING = '生图需要「接口与密钥」插件来管理模型和密钥；请先在插件管理里安装并启用它。'

/**
 * UI metadata merged with the effective endpoint settings from the hub.
 * Keys never come through here.
 */
export function publicProviderSettings(hub) {
  return Object.fromEntries(PROVIDER_ORDER.map(provider => {
    const def = PROVIDER_DEFS[provider]
    let settings = null
    try { settings = hub?.settings?.('image', provider) } catch {}
    return [provider, {
      id: provider,
      label: def.label,
      product: def.product,
      vendor: def.vendor,
      baseUrl: settings?.baseUrl || def.defaultBaseUrl,
      model: settings?.model || def.defaultModel,
      size: settings?.defaults?.size || def.defaultSize,
      maxRefs: def.maxRefs,
      supportsReferences: def.supportsReferences,
      refsHint: def.refsHint,
      docs: def.docs,
    }]
  }))
}

/** Trust the bytes, not the label: providers mislabel base64 payloads. */
export function sniffMime(buffer, fallback = 'image/png') {
  if (!buffer || buffer.length < 12) return fallback
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buffer.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  return fallback
}
