import {jobKey} from './object-jobs.js'
import {clipVersions} from './native-objects.js'

function sortedUnique(list) {
  return [...new Set((list || []).filter(Number.isSafeInteger))].sort((a, b) => a - b)
}

function sameIndices(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/** Receipt for a cut that is already on disk for this exact revision and deleted set, so audio is not encoded again. */
export function existingCutReceipt(project, lines, action = 'cut') {
  if (action && action !== 'cut') return null
  const deleted = sortedUnique(project?.deleted)
  if (!deleted.length) return null
  if (lines !== undefined) {
    const indices = (Array.isArray(lines) ? lines : []).map(line => line - 1)
    if (!indices.length || indices.some(index => !deleted.includes(index))) return null
  }
  const cut = clipVersions(project, '').filter(version => !version.full && version.id !== 'original').at(-1)
  if (!cut || cut.revision !== project.revision) return null
  if (Array.isArray(cut.deleted) && !sameIndices(sortedUnique(cut.deleted), deleted)) return null
  const seconds = Math.round(Number(cut.duration) || 0)
  const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  return { title: cut.label, summary: `${clock} · 删了 ${deleted.length} 句 · 原声不重编码` }
}

export async function queueCut(host, project, args, sid, operationId) {
  let current = project
  if (args.lines !== undefined) {
    if (!Array.isArray(args.lines) || !args.lines.length) throw Error('请指定要删除或恢复的句子。')
    const indices = args.lines.map(line => line - 1)
    if (args.lines.some(line => !Number.isSafeInteger(line)) || indices.some(i => !project.transcript[i])) throw Error('部分句子不存在，请核对当前逐句文稿。')
    const action = args.action || 'cut'
    if (!['cut', 'restore'].includes(action)) throw Error('请选择删除或恢复。')
    if (indices.some(i => project.deleted.includes(i) !== (action === 'cut'))) {
      const result = await host.clips.store.edit({ projectId: project.id, revision: project.revision, operationId, indices, action })
      current = result.project
    }
  }
  if (!current.deleted.length) throw Error('当前版没有删句，原片已保留全部内容。要出删减版，请指定要删的句子。')
  const input = { projectId: current.id, revision: current.revision }
  return host.objectJobs.start('cut', jobKey(current.id, current.revision, 'cut'), input, sid)
}
