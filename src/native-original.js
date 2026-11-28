import { open } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { sniffMedia } from './desk.js'
import { draftSourceLink } from './source-link.js'

const ATTACHMENT_ID = /^sha256:[a-f0-9]{64}$/u
const EXTENSIONS = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp',
  'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm',
}

function hasReference(draft) {
  return Object.values(draft.refs || {}).some(ref => ref?.video || ref?.shots?.length)
}

export function latestUserMessage(session) {
  return session?.snapshotEvents?.().findLast(event =>
    event.type === 'user/message' && event.data?.source?.kind === 'user'
      && !String(event.data.source.rpcId || '').startsWith('dsh-wb:'))?.data
}

async function readNativeMedia(block, resolve) {
  const attachment = block?.attachment
  if (!['file', 'image'].includes(block?.type) || !ATTACHMENT_ID.test(attachment?.attachmentId)) return null
  if (!Number.isSafeInteger(attachment.bytes) || attachment.bytes < 12 || attachment.bytes > 500 * 1024 * 1024) return null
  const { path, name } = await resolve(block)
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size !== attachment.bytes) return null
    const head = Buffer.alloc(16)
    await file.read(head, 0, head.length, 0)
    const mime = sniffMedia(head) || (head.readUInt32BE(0) === 0x1a45dfa3 && /\.webm$/iu.test(attachment.name || name) ? 'video/webm' : '')
    const extension = EXTENSIONS[mime]
    if (!extension || (block.type === 'image' && !mime.startsWith('image/'))) return null
    if (mime.startsWith('image/') && info.size > 20 * 1024 * 1024) return null
    const filename = basename(attachment.name || name || (mime.startsWith('image/') ? '原图' : '原片'))
    const title = ATTACHMENT_ID.test(filename) || /^[a-f0-9]{64}$/u.test(filename) ? (mime.startsWith('image/') ? '原图' : '原片') : filename
    return { path, name: basename(title, extname(title)).slice(0, 100) + extension, kind: mime.split('/')[0], id: attachment.attachmentId }
  } finally {
    await file.close()
  }
}

/** Admit native owner messages only. Ambiguous media stay in the conversation for an explicit tool call. */
export async function keepNativeOriginal({ desk, draftId, messages, resolve }) {
  const attachments = new Map()
  for (const { source, content } of messages || []) {
    if (source?.kind !== 'user' || (source.principal && source.principal.kind !== 'owner') || String(source.rpcId || '').startsWith('im:')) continue
    for (const block of content || []) {
      const id = block?.attachment?.attachmentId
      if (typeof id === 'string' && ATTACHMENT_ID.test(id) && !attachments.has(id)) attachments.set(id, block)
    }
  }
  if (!attachments.size || attachments.size > 18) return
  const draft = await desk.draft(draftId)
  if (draft.kind === 'desk' || draft.batchRun || hasReference(draft)) return
  const media = (await Promise.all([...attachments.values()].map(block => readNativeMedia(block, resolve).catch(() => null)))).filter(Boolean)
  if (!media.length) return
  const images = media.every(file => file.kind === 'image')
  if (!images && (media.length !== 1 || media[0].kind !== 'video')) return

  const name = media[0].name
  const platform = draft.platform
  const sourceUrl = draftSourceLink(draft, platform)
  const options = { onlyIfMissing: true }
  if (images) return desk.saveReferenceImages(draft.id, platform, {
    name, sourceUrl, images: media.map(file => file.path), attachmentIds: media.map(file => file.id),
  }, options)
  return desk.saveReference(draft.id, platform, { name, sourceUrl, file: media[0].path }, options)
}
