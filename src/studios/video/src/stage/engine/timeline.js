/**
 * 时间轴：按镜头秒数分配宽度，旁白超长时把最后一镜拉长。
 * 宽度单位是像素，界面给多宽就铺多宽。
 */
const DEFAULT_CHARS_PER_SECOND = 4;
function narrationSeconds(text, charsPerSecond = DEFAULT_CHARS_PER_SECOND) {
  if (!text) return 0;
  if (!(charsPerSecond > 0)) throw new RangeError("语速必须大于 0");
  const raw = text.length / charsPerSecond;
  return Math.ceil(raw * 10 - 1e-9) / 10;
}
function layoutTimeline(shots, width, options = {}) {
  if (shots.length === 0) throw new RangeError("至少得有一镜");
  if (!(width > 0) || !Number.isFinite(width)) throw new RangeError("轨道宽度必须大于 0");
  const charsPerSecond = options.charsPerSecond ?? DEFAULT_CHARS_PER_SECOND;
  if (!(charsPerSecond > 0) || !Number.isFinite(charsPerSecond)) {
    throw new RangeError("语速必须大于 0");
  }
  for (const shot of shots) {
    if (!(shot.seconds > 0) || !Number.isFinite(shot.seconds)) {
      throw new RangeError(`第 ${shot.id} 镜的秒数不合法：${shot.seconds}`);
    }
  }
  const last = shots.length - 1;
  const overflows = [];
  let carried = 0;
  const lengths = shots.map((shot) => shot.seconds);
  shots.forEach((shot, i) => {
    const need = shot.narration ? narrationSeconds(shot.narration, charsPerSecond) : 0;
    if (need <= shot.seconds) return;
    overflows.push({ id: shot.id, needSeconds: need, haveSeconds: shot.seconds });
    const extra = need - shot.seconds;
    if (i === last) {
      lengths[i] = need;
    } else {
      carried += extra;
    }
  });
  const compensationSeconds = carried + Math.max(0, lengths[last] - shots[last].seconds);
  lengths[last] += carried;
  const totalSeconds = lengths.reduce((sum, s) => sum + s, 0);
  let start = 0;
  let used = 0;
  const spans = lengths.map((seconds, i) => {
    const span = {
      id: shots[i].id,
      seconds,
      startSeconds: start,
      width: i === last ? width - used : seconds / totalSeconds * width,
      extended: seconds > shots[i].seconds
    };
    start += seconds;
    used += span.width;
    return span;
  });
  return { spans, totalSeconds, compensationSeconds, overflows };
}
function trackWidths(shots, width) {
  return layoutTimeline(shots, width).spans;
}
export {
  DEFAULT_CHARS_PER_SECOND,
  layoutTimeline,
  narrationSeconds,
  trackWidths
};
