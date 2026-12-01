const TONES = [
  'linear-gradient(150deg,#22201d 0%,#4b3b2e 58%,#9a6f4f 100%)',
  'linear-gradient(150deg,#1c2530 0%,#31485a 58%,#6b93a4 100%)',
  'linear-gradient(150deg,#241f26 0%,#443a4e 58%,#7d6b92 100%)',
  'linear-gradient(150deg,#2b2620 0%,#503c33 58%,#8d5f4c 100%)',
  'linear-gradient(150deg,#1e2422 0%,#33473f 58%,#6f9384 100%)',
  'linear-gradient(150deg,#28221f 0%,#453c33 58%,#938577 100%)',
]
const toneOf = index => TONES[index % TONES.length]
const kinds = { clip: '实录剪辑', remake: '一比一复刻', project: '讲解动画' }

export function stageShelf(objects) {
  return objects.filter(object => kinds[object?.kind] || object?.pipelineLabel).map((object, index) => ({
    id: object.id,
    title: object.title,
    kind: object.pipelineLabel || kinds[object.kind] || '视频',
    dur: String(object.detail || '').match(/\d+:\d{2}/u)?.[0] || '',
    status: object.status,
    phase: object.phase,
    tone: toneOf(index),
  }))
}
