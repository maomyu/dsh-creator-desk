function decode(data) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(data)
  const raw = atob(data)
  const bytes = new Uint8Array(raw.length)
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index)
  return bytes
}

// Bound RPC concurrency, while retaining byte order for the final media Blob.
export async function loadMediaParts(request, signal, progress, timeoutMs = 15000) {
  async function read(offset) {
    const timeout = AbortSignal.timeout(timeoutMs)
    const active = signal ? AbortSignal.any([signal, timeout]) : timeout
    active.throwIfAborted()
    let onAbort
    const expired = new Promise((_, reject) => {
      onAbort = () => reject(signal?.aborted ? signal.reason : new Error('读取视频超时。'))
      active.addEventListener('abort', onAbort, { once: true })
    })
    try { return await Promise.race([request(offset), expired]) }
    finally { active.removeEventListener('abort', onAbort) }
  }
  const first = await read(0)
  if (!Number.isSafeInteger(first.size) || first.next < 1 || first.next > first.size) throw new Error('视频数据不完整，请刷新后重试')
  const parts = [decode(first.data)], step = first.next
  let cursor = first.next, loaded = first.next
  progress?.(Math.round(loaded / first.size * 100))
  const worker = async () => {
    while (cursor < first.size) {
      signal?.throwIfAborted()
      const offset = cursor
      cursor = Math.min(first.size, cursor + step)
      const part = await read(offset)
      if (part.size !== first.size || part.next !== Math.min(first.size, offset + step)) throw new Error('视频数据发生变化，请刷新后重试')
      parts[offset / step] = decode(part.data)
      loaded += part.next - offset
      progress?.(Math.round(loaded / first.size * 100))
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, Math.ceil((first.size - first.next) / step)) }, worker))
  signal?.throwIfAborted()
  return { parts, mime: first.mime }
}
