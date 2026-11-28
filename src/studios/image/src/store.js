import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { promisify } from 'node:util'
import { migrateProjects, projectGenerations, projectOf } from './project-state.js'
import { compareRecentConversations } from './recency.js'

const run = promisify(execFile)
const SIPS = '/usr/bin/sips'
const PREVIEW_MAX = 1400
const PREVIEW_QUALITY = 82

export const DATA_DIR = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'image-workbench')
export const ASSETS_DIR = join(DATA_DIR, 'assets')
export const STATE_FILE = join(DATA_DIR, 'state.json')

let writeQueue = Promise.resolve()
let sipsReady

export function createEmptyState() {
  return {
    version: 2,
    seq: 0,
    settings: {},
    sessions: [],
    projects: [],
  }
}

export function newSession(title = '新的创作') {
  const stamp = Date.now()
  return {
    id: 'wb-' + randomUUID(),
    title,
    projectOrigin: { kind: 'standalone' },
    createdAt: stamp,
    updatedAt: stamp,
    welcome: '先在「模型」里配置一个 API Key。之后可以只发文字，也可以带上参考图；参考图数量会按所选模型的能力限制。',
    selectedGenerationId: '',
    selectedAssetId: '',
    generations: [],
  }
}

export function ensureActiveSession(state) {
  const available = state.sessions.filter(session => !session.archivedAt)
  let session = available.find(item => item.id === state.activeSessionId)
    || available.sort(compareRecentConversations)[0]
  if (!session) {
    session = newSession()
    state.sessions.unshift(session)
  }
  state.activeSessionId = session.id
  return session
}

/**
 * v1 seeded a demo gallery. The product no longer has a demo mode, so drop
 * demo-only sessions/generations without touching real generations or files.
 */
export function migrateState(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.sessions)) {
    return { state: createEmptyState(), changed: true }
  }
  let changed = state.version !== 2
  state.version = 2
  if (!state.settings || typeof state.settings !== 'object') {
    state.settings = {}
    changed = true
  }
  const sessions = []
  for (const session of state.sessions) {
    if (!session || typeof session !== 'object') {
      changed = true
      continue
    }
    const generations = Array.isArray(session.generations) ? session.generations : []
    const kept = []
    for (const generation of generations) {
      if (!generation || typeof generation !== 'object') {
        changed = true
        continue
      }
      const isDemo = generation.demo === true
        || (Array.isArray(generation.assets) && generation.assets.some(asset => asset?.demo === true))
      if (isDemo) {
        changed = true
        continue
      }
      if (generation.demo !== undefined) {
        delete generation.demo
        changed = true
      }
      kept.push(generation)
    }
    if (kept.length === 0 && generations.length > 0) {
      changed = true
      continue
    }
    session.generations = kept
    sessions.push(session)
  }
  state.sessions = sessions
  if (migrateProjects(state)) changed = true
  const previous = state.activeSessionId
  if (ensureActiveSession(state).id !== previous) changed = true
  return { state, changed }
}

export async function ensureStore() {
  await mkdir(ASSETS_DIR, { recursive: true })
}

export async function loadState() {
  await ensureStore()
  try {
    const text = await readFile(STATE_FILE, 'utf8')
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) {
      throw new Error('Unexpected state shape')
    }
    if (!parsed.settings || typeof parsed.settings !== 'object') parsed.settings = {}
    return parsed
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    try {
      await rename(STATE_FILE, STATE_FILE + '.corrupt-' + Date.now())
    } catch {}
    return null
  }
}

export function saveState(state) {
  const payload = JSON.stringify(state, null, 2)
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    await mkdir(DATA_DIR, { recursive: true })
    const temp = STATE_FILE + '.tmp-' + process.pid + '-' + Date.now()
    await writeFile(temp, payload, { mode: 0o600 })
    await rename(temp, STATE_FILE)
  })
  return writeQueue
}

function mimeForFile(file) {
  const ext = extname(file).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.avif') return 'image/avif'
  return 'image/jpeg'
}

function extForMime(mime) {
  if (mime === 'image/png') return '.png'
  if (mime === 'image/webp') return '.webp'
  if (mime === 'image/gif') return '.gif'
  if (mime === 'image/avif') return '.avif'
  return '.jpg'
}

async function hasSips() {
  if (sipsReady !== undefined) return sipsReady
  try {
    await access(SIPS, constants.X_OK)
    sipsReady = true
  } catch {
    sipsReady = false
  }
  return sipsReady
}

async function imageSize(file) {
  if (!(await hasSips())) return { width: 0, height: 0 }
  try {
    const { stdout } = await run(SIPS, ['-g', 'pixelWidth', '-g', 'pixelHeight', file])
    const width = Number(stdout.match(/pixelWidth:\s*(\d+)/)?.[1] || 0)
    const height = Number(stdout.match(/pixelHeight:\s*(\d+)/)?.[1] || 0)
    return { width, height }
  } catch {
    return { width: 0, height: 0 }
  }
}

async function makePreview(source, target) {
  if (!(await hasSips())) return false
  try {
    await run(SIPS, [
      '-Z', String(PREVIEW_MAX),
      '-s', 'format', 'jpeg',
      '-s', 'formatOptions', String(PREVIEW_QUALITY),
      source,
      '--out', target,
    ])
    return true
  } catch {
    return false
  }
}

export async function persistAsset(buffer, mime) {
  const id = 'asset-' + randomUUID()
  const original = id + extForMime(mime)
  const originalPath = join(ASSETS_DIR, original)
  await mkdir(ASSETS_DIR, { recursive: true })
  await writeFile(originalPath, buffer)
  const previewName = id + '.preview.jpg'
  const previewPath = join(ASSETS_DIR, previewName)
  const previewed = await makePreview(originalPath, previewPath)
  const { width, height } = await imageSize(originalPath)
  return {
    id,
    file: original,
    preview: previewed ? previewName : undefined,
    mime: mimeForFile(original),
    width,
    height,
  }
}

/**
 * The same spot of two pictures at the same scale, for judging an enlargement:
 * a square cut from the large picture at full resolution, and the matching
 * (smaller) square of the picture it came from, scaled up to the same size.
 * `x`, `y` are the centre of the spot, 0–1 across each picture.
 * @returns {Promise<{ before: string, after: string, size: number, x: number, y: number } | null>} null where the system cannot crop
 */
export async function detailPair(small, large, { x = 0.5, y = 0.5, size = 720 } = {}) {
  if (!(await hasSips())) return null
  if (!(large?.width > 0 && large?.height > 0 && small?.width > 0 && small?.height > 0)) return null
  const side = Math.min(size, large.width, large.height)
  const scale = large.width / small.width
  // Never cut less than a few source pixels, and keep the square inside both pictures.
  const sourceSide = Math.max(8, Math.min(small.width, small.height, Math.round(side / scale)))
  const place = (centre, full, part) => Math.max(0, Math.min(full - part, Math.round(centre * full - part / 2)))
  const cx = Math.min(1, Math.max(0, Number(x) || 0))
  const cy = Math.min(1, Math.max(0, Number(y) || 0))
  const dir = await mkdtemp(join(tmpdir(), 'iw-detail-'))
  try {
    const cut = async (asset, part, name, resize) => {
      const out = join(dir, name)
      await run(SIPS, [
        '-c', String(part), String(part),
        '--cropOffset', String(place(cy, asset.height, part)), String(place(cx, asset.width, part)),
        '-s', 'format', 'jpeg', '-s', 'formatOptions', '92',
        join(ASSETS_DIR, String(asset.file)), '--out', out,
      ])
      if (resize && resize !== part) await run(SIPS, ['-z', String(resize), String(resize), out])
      return `data:image/jpeg;base64,${(await readFile(out)).toString('base64')}`
    }
    return { after: await cut(large, side, 'after.jpg'), before: await cut(small, sourceSide, 'before.jpg', side), size: side, x: cx, y: cy }
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// DSH serves each preview on demand and caches it by file version.
export function assetPreviewUrl(asset) {
  const file = asset?.preview || asset?.file
  if (typeof file !== 'string' || !file || file !== basename(file) || !/\.(?:jpe?g|webp|png|gif|avif)$/iu.test(file)) return ''
  return 'api/file?path=' + encodeURIComponent(join(ASSETS_DIR, file))
}

export async function readAssetData(asset) {
  if (!asset || typeof asset !== 'object') return ''
  const file = join(ASSETS_DIR, String(asset.preview || asset.file || ''))
  try {
    const buffer = await readFile(file)
    const mime = asset.preview ? 'image/jpeg' : (asset.mime || mimeForFile(file))
    return `data:${mime};base64,${buffer.toString('base64')}`
  } catch {
    return ''
  }
}

export async function panelReferences(state, references, session) {
  if (!Array.isArray(references)) return []
  if (references.every(ref => typeof ref === 'string')) return references
  const project = projectOf(state, session)
  const assets = [...(project?.references || []), ...projectGenerations(state, session).flatMap(round => round.assets || [])]
  return Promise.all(references.slice(0, 10).map(async ref => {
    if (typeof ref === 'string') return ref
    const asset = ref?.assetId && assets.find(item => item.id === ref.assetId)
    const image = asset && await readAssetData(asset)
    if (!image) throw new Error('这张参考图已经不可用，请重新选择。')
    return image
  }))
}

export async function readAssetOriginal(asset) {
  if (!asset || typeof asset !== 'object') return ''
  const file = join(ASSETS_DIR, String(asset.file || ''))
  const buffer = await readFile(file)
  // Older assets may carry a wrong label (a JPEG saved as .png); trust the bytes.
  const mime = sniffBytes(buffer) || asset.mime || mimeForFile(file)
  return `data:${mime};base64,${buffer.toString('base64')}`
}

function sniffBytes(buffer) {
  if (!buffer || buffer.length < 12) return ''
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buffer.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  return ''
}
