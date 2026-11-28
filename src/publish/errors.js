export class PublisherError extends Error {
  constructor(code, message) { super(message); this.code = code; this.name = 'PublisherError' }
}
export function need(test, code, message) { if (!test) throw new PublisherError(code, message) }
export function publicError(error) {
  if (error instanceof PublisherError) return { code: error.code, message: error.message }
  if (error?.name === 'AbortError' || error?.code === 'FS_ABORTED') return { code: 'ABORTED', message: '操作已中断；已生成的发布包仍保留。' }
  if (String(error?.code || '').startsWith('FS_')) return { code: error.code, message: '宿主未允许读取这个文件，或文件已变化。请检查路径与当前工作区权限。' }
  return { code: 'OPERATION_FAILED', message: '操作未完成。请检查文件是否可用后重试；未提交时不会创建公众号草稿。' }
}
