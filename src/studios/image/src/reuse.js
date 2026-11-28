// An upscale round's display text is not a generation prompt. Going back to
// its exact source lets the user review the operation before paying again.
export function reuseTarget(generation, generations = []) {
  if (!generation) return { kind: 'none' }
  if (!generation.upscale) return { kind: 'draft', text: generation.userText || '' }
  const parent = generations.find(item => item.id === generation.parentId)
  const asset = parent?.assets?.find(item => item.id === generation.parentAssetId)
  return asset ? { kind: 'source', generation: parent, asset } : { kind: 'missing-source' }
}

export function roundAction(generation) {
  if (generation?.status === 'uncertain') {
    return { kind: 'review', label: generation.upscale ? '回到原图' : '复用描述', title: '只复用内容，不提交生成；请先到服务方核对原任务' }
  }
  return { kind: 'reuse', label: generation?.upscale ? '回到原图' : '复用', title: generation?.upscale ? '回到原图，重新选择放大方式' : '把这句放回输入框' }
}

export function uncertainAdvice(generation) {
  const task = generation?.taskId ? `（任务编号 ${generation.taskId}）` : ''
  return `原任务结果待核对${task}。请先到服务方核对原任务；复用描述或回到原图只恢复编辑内容，不要重复提交。`
}
