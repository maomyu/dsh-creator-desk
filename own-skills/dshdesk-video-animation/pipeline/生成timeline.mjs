#!/usr/bin/env node
// 生成timeline.mjs：字幕.json + 分镜.json → timeline.js（页面用 <script src="timeline.js"></script> 引入，得到 window.TL）。
// 基于 chuspeeism/dashi-animationstyle@aa620f3（MIT, Dashi AI Lab）改造为原生竖屏 1080×1920 默认规范。
//
// 用法：
//   node 生成timeline.mjs <作品目录>
//   node 生成timeline.mjs --subs 字幕.json --storyboard 分镜.json -o timeline.js [--size 1080x1920]
import fs from 'node:fs';
import path from 'node:path';

const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };
const args = process.argv.slice(2);
let subsPath, sbPath, outPath, dir, sizeArg;
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = () => args[++i] ?? die(`参数 ${a} 后面缺值`);
  if (a === '--subs') subsPath = v();
  else if (a === '--storyboard') sbPath = v();
  else if (a === '-o' || a === '--out') outPath = v();
  else if (a === '--size') sizeArg = v();
  else if (a === '-h' || a === '--help') { console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(4, 8).join('\n')); process.exit(0); }
  else if (a.startsWith('-')) die(`不认识的参数：${a}`);
  else dir = a;
}

let cfg = {};
if (dir) {
  dir = path.resolve(dir);
  const cfgPath = path.join(dir, '作品.json');
  cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
  subsPath ??= path.join(dir, cfg.subtitles || '字幕.json');
  sbPath ??= path.join(dir, cfg.storyboard || '分镜.json');
  outPath ??= path.join(dir, cfg.timeline || 'timeline.js');
}
if (!subsPath || !sbPath || !outPath) die('用法：node 生成timeline.mjs <作品目录>，或 --subs 字幕.json --storyboard 分镜.json -o timeline.js');
for (const f of [subsPath, sbPath]) if (!fs.existsSync(f)) die(`找不到 ${f}`);
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { die(`${f} 不是合法的 JSON：${e.message}`); } };
const subs = read(subsPath), sb = read(sbPath);

// ---------- 画幅与安全区 ----------
function resolveSize() {
  if (sizeArg) {
    const m = sizeArg.trim().match(/^(\d+)\s*[xX×,]\s*(\d+)$/);
    if (!m) die(`--size 格式不对：${sizeArg}`);
    return [+m[1], +m[2]];
  }
  if (Array.isArray(cfg.size) && cfg.size.length === 2) return cfg.size.map(Number);
  if (Array.isArray(sb.size) && sb.size.length === 2) return sb.size.map(Number);
  return [1080, 1920];
}
const size = resolveSize();
const [width, height] = size;
const isVertical = height > width;
const safeArea = isVertical
  ? {
      top: Math.round(180 * height / 1920),
      bottom: Math.round(1660 * height / 1920),
      rightRailX: Math.round(940 * width / 1080),
      subTop: Math.round(1480 * height / 1920),
      subBottom: Math.round(1660 * height / 1920),
    }
  : {
      top: Math.round(54 * height / 1080),
      bottom: Math.round(908 * height / 1080),
      rightRailX: Math.round((1920 - 96) * width / 1920),
      subTop: Math.round(910 * height / 1080),
      subBottom: Math.round(1060 * height / 1080),
    };

// ---------- 字幕 ----------
if (!Array.isArray(subs.cues) || !subs.cues.length) die(`${subsPath} 里没有 cues（字幕条）`);
if (!Array.isArray(subs.chars) || !subs.chars.length) die(`${subsPath} 里没有 chars（字级时间）`);
const duration = +(sb.duration ?? subs.duration);
if (!(duration > 0)) die('不知道时长：分镜.json 或 字幕.json 里要有 duration（秒）');
const cues = subs.cues.map((c, i, a) => {
  const show = c.show ?? Math.max(0, c.start - 0.05);
  const next = a[i + 1];
  let hide = c.hide ?? (next ? (next.show ?? Math.max(0, next.start - 0.05)) : duration);
  if (!next && hide < duration) hide = duration;
  return { id: c.id ?? i + 1, text: c.text, start: c.start, end: c.end, show: +show.toFixed(3), hide: +hide.toFixed(3) };
});
cues.forEach((c, i) => { if (i && c.show < cues[i - 1].show) die(`字幕第 ${c.id} 条的时间比上一条早，检查 字幕.json`); });

// ---------- 镜头 ----------
let shots = sb.shots;
if (!Array.isArray(shots) || !shots.length) {
  const groups = Array.isArray(subs.sentences) && subs.sentences.length ? subs.sentences.map((s) => s.cues) : cues.map((c) => [c.id]);
  shots = groups.map((ids, k) => ({ id: k + 1, cues: ids, title: ids.map((id) => cues.find((c) => c.id === id)?.text || '').join('') }));
  console.log(`  分镜.json 里没有 shots，按句子自动分了 ${shots.length} 个镜头（只适合试渲，正式做要自己写分镜）`);
}
shots = shots.map((s, k) => {
  const cs = (s.cues || []).map((id) => cues.find((c) => c.id === id)).filter(Boolean);
  const start = s.start ?? (k === 0 ? 0 : cs[0]?.show);
  const end = s.end ?? (k === shots.length - 1 ? duration : undefined);
  return {
    id: s.id ?? k + 1, start, end, title: s.title || '', cues: s.cues || [],
    keywords: s['关键字'] || s.keywords || [],
    ...(s['要讲清'] ? { 要讲清: s['要讲清'] } : {}),
    ...(s['运动设想'] ? { 运动设想: s['运动设想'] } : {}),
  };
});
shots.forEach((s, k) => { if (s.end === undefined) s.end = shots[k + 1]?.start ?? duration; });
shots.forEach((s, k) => {
  if (!(s.start >= 0) || !(s.end > s.start)) die(`镜头 ${s.id} 的起止不对：${s.start}–${s.end}`);
  if (k && Math.abs(s.start - shots[k - 1].end) > 0.02) console.log(`  注意：镜头 ${shots[k - 1].id} 结束 ${shots[k - 1].end} 和镜头 ${s.id} 开始 ${s.start} 没接上`);
});
if (Math.abs(shots[shots.length - 1].end - duration) > 0.05) console.log(`  注意：最后一个镜头到 ${shots[shots.length - 1].end} 秒结束，片长 ${duration} 秒`);

// ---------- 关键词时间 ----------
function findPhrase(phrase, cueId, nth = 1) {
  const cs = cueId ? subs.chars.filter((c) => c.cue === cueId) : subs.chars;
  let hit = 0;
  for (let i = 0; i < cs.length; i++) {
    let s = '';
    for (let j = i; j < cs.length; j++) {
      s += cs[j].text;
      if (s === phrase) { if (++hit === nth) return { start: cs[i].start, end: cs[j].end }; break; }
      if (!phrase.startsWith(s)) break;
    }
  }
  return null;
}
const marks = {};
for (const m of sb.marks || []) {
  const phrase = m.phrase || m.name;
  const found = findPhrase(phrase, m.cue, m.nth || 1);
  if (!found) {
    const where = m.cue ? `第 ${m.cue} 条字幕「${cues.find((c) => c.id === m.cue)?.text ?? '（没有这条）'}」` : '全文';
    die(`关键词「${m.name}」：${where}里找不到「${phrase}」${m.nth > 1 ? `的第 ${m.nth} 次` : ''}（字级时间里英文词算一个字，例如 Token、AI）`);
  }
  marks[m.name] = found;
}
for (const s of Array.isArray(sb.shots) ? sb.shots : []) for (const k of s['时间点'] || [])
  if (!Object.prototype.hasOwnProperty.call(marks, k)) console.log(`  注意：镜头 ${s.id ?? '?'} 的时间点「${k}」不在 marks 里（marks 漏写了，或者名字写得不一样）`);

// ---------- 高亮与字幕强调 ----------
const hl = (sb['高亮'] || []).map((h, i) => (typeof h === 'string' ? { text: h, role: i === 0 ? 'A' : 'B' } : { text: h.text, role: h.role || (i === 0 ? 'A' : 'B') }));
const TL = {
  duration, fps: sb.fps || cfg.fps || 30,
  size, width, height, safeArea,
  title: sb['标题'] || '',
  text: subs.text || cues.map((c) => c.text).join(''),
  cues, chars: subs.chars, shots, marks,
  highlights: hl,
  emphasis: sb['字幕强调'] || [],
  assets: sb['素材'] ?? null,
  example: sb['例句'] ? { text: sb['例句'], tokens: sb['例句切分'] || [] } : null,
  data: sb['数据样例'] ? sb['数据样例']['句子'] : null,
};

const js = `// 自动生成，不要手改：改 字幕.json 或 分镜.json 后重跑 node 生成timeline.mjs <作品目录>
// 页面里用 <script src="timeline.js"></script> 引入（和页面放在同一个文件夹），得到 window.TL。时间单位秒。
window.TL = ${JSON.stringify(TL, null, 1)};
(function (TL) {
  TL.cueAt = function (t) { for (const c of TL.cues) if (t >= c.show && t < c.hide) return c; return null; };
  TL.shotAt = function (t) { for (const s of TL.shots) if (t >= s.start && t < s.end) return s; return TL.shots[TL.shots.length - 1]; };
  TL.has = function (name) { return Object.prototype.hasOwnProperty.call(TL.marks, name); };
  TL.mark = function (name) { const m = TL.marks[name]; if (!m) throw new Error('TL.marks 里没有 ' + name); return m.start; };
  TL.markEnd = function (name) { const m = TL.marks[name]; if (!m) throw new Error('TL.marks 里没有 ' + name); return m.end; };
})(window.TL);
`;
fs.writeFileSync(outPath, js);
console.log(`已写 ${outPath}`);
console.log(`  画幅 ${width}×${height}（安全区 top=${safeArea.top} sub=${safeArea.subTop}–${safeArea.subBottom} rightRailX=${safeArea.rightRailX}）`);
console.log(`  片长 ${duration} 秒，字幕 ${cues.length} 条，镜头 ${shots.length} 个，关键词 ${Object.keys(marks).length} 个${hl.length ? '，固定上色 ' + hl.map((h) => h.text + '=' + h.role).join('、') : ''}`);
for (const [k, v] of Object.entries(marks)) console.log(`  ${k.padEnd(10)} ${v.start.toFixed(2)}–${v.end.toFixed(2)}`);
