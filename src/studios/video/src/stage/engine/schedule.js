/**
 * 发布排期：一周七天，把稿子拖到某天某个位置。
 * 只提醒，不代发。
 */
const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const SCHEDULE_NOTICE = "到点只提醒你，不代发。";
const BASE_CURVE = [
  4,
  3,
  2,
  2,
  3,
  7,
  20,
  38,
  52,
  48,
  40,
  36,
  42,
  44,
  40,
  42,
  50,
  64,
  80,
  90,
  97,
  94,
  82,
  50
];
function isWeekend(day) {
  return day === 5 || day === 6;
}
function dayCurve(day) {
  const curve = BASE_CURVE.map((base, hour) => {
    let v = base;
    if (isWeekend(day)) {
      if (hour >= 6 && hour <= 9) v *= 0.55;
      if (hour >= 11 && hour <= 13) v += 8;
      if (hour >= 15 && hour <= 17) v += 4;
    } else {
      if (hour === 8) v += 4;
      if (hour === 18) v += 2;
    }
    const wobble = (day * 7 + hour * 13) % 7 - 3;
    v += wobble;
    return Math.max(0, Math.min(100, Math.round(v)));
  });
  return curve;
}
function weekPeaks(n) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`要几个时段：${n}`);
  const slots = [];
  for (let day = 0; day < 7; day += 1) {
    const curve = dayCurve(day);
    const ranked = curve.map((score, hour) => ({ day, hour, score, label: `${String(hour).padStart(2, "0")}:00` })).sort((a, b) => b.score - a.score || a.hour - b.hour).slice(0, n);
    slots.push(...ranked);
  }
  return slots;
}
function bestSlots(n) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`要几个时段：${n}`);
  return weekPeaks(3).sort((a, b) => b.score - a.score || a.day - b.day || a.hour - b.hour).slice(0, n);
}
function moveScheduleItem(items, id, day, position) {
  if (!Number.isInteger(day) || day < 0 || day > 6) {
    throw new RangeError(`没有这一天：${day}`);
  }
  const moving = items.find((i) => i.id === id);
  if (!moving) throw new Error(`没有这条排期：${id}`);
  const rest = items.filter((i) => i.id !== id);
  const sameDay = rest.filter((i) => i.day === day);
  const at = position ?? sameDay.length;
  if (!Number.isInteger(at) || at < 0 || at > sameDay.length) {
    throw new RangeError(`这一天放不下第 ${at} 条`);
  }
  const moved = { ...moving, day };
  if (sameDay.length === 0) {
    return [...rest, moved];
  }
  const anchor = at === sameDay.length ? sameDay[at - 1] : sameDay[at];
  const anchorAt = rest.findIndex((i) => i.id === anchor.id);
  const insertAt = at === sameDay.length ? anchorAt + 1 : anchorAt;
  const next = [...rest];
  next.splice(insertAt, 0, moved);
  return next;
}
export {
  SCHEDULE_NOTICE,
  WEEKDAY_LABELS,
  bestSlots,
  dayCurve,
  moveScheduleItem,
  weekPeaks
};
