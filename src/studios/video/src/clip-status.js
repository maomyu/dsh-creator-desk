/** Describe the newest available version and actual background work. */
export function clipStatus(versions = [], pending) {
  if (pending) return { status: pending === 'transcribe' ? '正在转写' : pending === 'cut' ? '正在剪辑' : '正在制作', phase: 'processing' }
  const made = versions.filter(version => Number.isInteger(version.seq))
  const newest = made.reduce((a, b) => (b.seq > a.seq ? b : a), made[0])
  if (newest?.full && newest.adopted) return { status: '已采用', phase: 'adopted' }
  if (newest) return { status: newest.full ? '成片待查看' : '剪辑版待查看', phase: 'review' }
  return { status: versions.length ? '原片已导入' : '原片不可用' }
}
