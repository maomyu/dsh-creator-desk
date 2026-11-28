// 多个插件共享，原样复制。
const LABELS = {
  creator: '自媒体工作台',
  dsh: 'DSH 项目',
  standalone: '工作台独立',
  unknown: '来源未记录',
}

export function projectSourceLabel(source) {
  return Object.hasOwn(LABELS, source?.kind) ? LABELS[source.kind] : LABELS.unknown
}

export function groupProjects(objects) {
  const byKind = new Map(Object.keys(LABELS).map(kind => [kind, new Map()]))
  for (const object of objects) {
    const source = object.source
    const groups = byKind.get(source?.kind) || byKind.get('unknown')
    const project = source?.id ? 'source:' + source.id : 'object:' + object.id
    if (!groups.has(project)) groups.set(project, { id: project, title: source?.title, objects: [] })
    groups.get(project).objects.push(object)
  }
  return [...byKind.entries()].filter(([, groups]) => groups.size > 0)
    .map(([kind, groups]) => ({ kind, label: LABELS[kind], projects: [...groups.values()] }))
}
