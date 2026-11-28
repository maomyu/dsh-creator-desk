/**
 * 镜头缺口：哪几镜有了、哪几镜还空着、补上之后怎么记。
 * 只算账，不碰播放器。
 */
const SOURCE_LABELS = {
  original: "原片",
  ai: "AI 生成",
  mine: "我发的",
  gap: "待补缺口"
};
function gapIds(shots) {
  return shots.filter((s) => s.source === "gap").map((s) => s.id);
}
function countGaps(shots) {
  const bySource = { original: 0, ai: 0, mine: 0, gap: 0 };
  for (const shot of shots) bySource[shot.source] += 1;
  return {
    total: shots.length,
    gaps: bySource.gap,
    filled: shots.length - bySource.gap,
    gapIds: gapIds(shots),
    bySource
  };
}
function fillGap(shots, id, patch) {
  if (patch.source === "gap") {
    throw new RangeError("补一镜不能补成「待补」，那是空着的意思");
  }
  const at = shots.findIndex((s) => s.id === id);
  if (at < 0) throw new Error(`没有这一镜：${id}`);
  const before = shots[at];
  const next = {
    ...before,
    source: patch.source,
    assetId: patch.assetId,
    // 没给新说明时，原来那句话留着
    label: patch.label ?? before.label
  };
  const list = shots.map((s, i) => i === at ? next : s);
  return {
    shots: list,
    summary: countGaps(list),
    closedGap: before.source === "gap" ? id : null
  };
}
export {
  SOURCE_LABELS,
  countGaps,
  fillGap,
  gapIds
};
