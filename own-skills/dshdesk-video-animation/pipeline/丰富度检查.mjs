#!/usr/bin/env node
// 丰富度检查.mjs：检查成片画面变化够不够，排除字幕横带（支持竖屏上移字幕带与旧横屏底部字幕带）。
// 基于 chuspeeism/dashi-animationstyle@aa620f3（MIT, Dashi AI Lab）改造。
// 用法：node 丰富度检查.mjs <成片.mp4> [--every 2.5] [--outdir 目录] [--sub-band y1,y2] [--sub 170]
//   竖屏（高 > 宽）默认排除 1460,1680（按 1920 高度比例换算）；横屏默认排除底部 --sub 170（按 1080 高度比例换算）。
// 输出：<outdir>/丰富度_扫片.png + 丰富度.txt + richness.json（供工作台前端柱状图直接读取）+ 更新 qa-summary.json
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const a = process.argv.slice(2), o = { every: 2.5, sub: null, subBand: null };
for (let i = 0; i < a.length; i++) {
  if (a[i] === '--every') o.every = +a[++i];
  else if (a[i] === '--outdir') o.outdir = a[++i];
  else if (a[i] === '--sub-band') o.subBand = a[++i].split(',').map(Number);
  else if (a[i] === '--sub') o.sub = +a[++i];
  else o.mp4 = a[i];
}
if (!o.mp4 || !fs.existsSync(o.mp4)) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 7).join('\n'));
  process.exit(1);
}
const outdir = path.resolve(o.outdir || path.join(path.dirname(o.mp4), '检查'));
fs.mkdirSync(outdir, { recursive: true });
const dur = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', o.mp4], { encoding: 'utf8' }).trim();
const [vw, vh] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', o.mp4], { encoding: 'utf8' }).trim().split(',').map(Number);
const isVertical = vh > vw;

// 计算需要排除的字幕纵坐标带（按实际视频高度换算）
let exclY0, exclY1, bandDesc;
if (o.subBand && o.subBand.length === 2 && o.subBand.every(Number.isFinite) && o.subBand[1] > o.subBand[0]) {
  const refH = isVertical ? 1920 : 1080;
  exclY0 = Math.round(o.subBand[0] * vh / refH);
  exclY1 = Math.round(o.subBand[1] * vh / refH);
  bandDesc = `字幕横带 y=${o.subBand[0]}–${o.subBand[1]}（按高度换算 ${exclY0}–${exclY1}px）不算`;
} else if (o.sub !== null && Number.isFinite(o.sub)) {
  const refH = isVertical ? 1920 : 1080;
  const subPx = Math.round(o.sub * vh / refH);
  exclY0 = Math.max(0, vh - subPx);
  exclY1 = vh;
  bandDesc = `底部 ${o.sub} 像素字幕带（${exclY0}–${exclY1}px）不算`;
} else if (isVertical) {
  exclY0 = Math.round(1460 * vh / 1920);
  exclY1 = Math.round(1680 * vh / 1920);
  bandDesc = `竖屏字幕横带 y=1460–1680（换算 ${exclY0}–${exclY1}px）不算`;
} else {
  const subPx = Math.round(170 * vh / 1080);
  exclY0 = Math.max(0, vh - subPx);
  exclY1 = vh;
  bandDesc = `底部 170 像素字幕带（${exclY0}–${exclY1}px）不算`;
}

const GW = isVertical ? 144 : 192;
const GH = Math.round(GW * vh / vw);
const exRow0 = Math.max(0, Math.floor(exclY0 * GH / vh));
const exRow1 = Math.min(GH, Math.ceil(exclY1 * GH / vh));
const MOVE = 0.3, FLAT = 4, RICH = 10;

// 一、逐帧灰度小图，算排除字幕横带后的帧差
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', o.mp4, '-vf', `scale=${GW}:${GH},format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 });
const FS = GW * GH, n = Math.floor(raw.length / FS), fps = n / dur;
const fr = (i) => raw.subarray(i * FS, (i + 1) * FS);
const validRows = GH - Math.max(0, exRow1 - exRow0);
const validPx = Math.max(1, validRows * GW);
const diff = (p, q) => {
  let s = 0;
  for (let r = 0; r < GH; r++) {
    if (r >= exRow0 && r < exRow1) continue;
    const base = r * GW;
    for (let c = 0; c < GW; c++) s += Math.abs(p[base + c] - q[base + c]);
  }
  return s / validPx;
};

let moving = 0, run = 0, longest = 0, longestAt = 0;
const lag = Math.max(1, Math.round(fps / 10));
for (let i = lag; i < n; i++) {
  if (diff(fr(i), fr(i - lag)) > MOVE) { moving++; run = 0; }
  else if (++run > longest) { longest = run; longestAt = (i - run) / fps; }
}

// 二、每 every 秒一格，算相邻格差
const cells = []; for (let t = 0; t < dur - 0.05; t += o.every) cells.push(t);
const lines = [], pr = (s) => { console.log(s); lines.push(s); };
pr(`丰富度检查：${path.basename(o.mp4)}（${vw}×${vh}），${dur.toFixed(2)} 秒，${n} 帧，每 ${o.every} 秒一格；${bandDesc}`);
let flat = 0; const ds = []; const rowsData = [];
for (let k = 1; k < cells.length; k++) {
  const i = Math.min(n - 1, Math.round(cells[k] * fps)), j = Math.min(n - 1, Math.round(cells[k - 1] * fps));
  const d = diff(fr(i), fr(j)); ds.push(d); if (d < FLAT) flat++;
  const start = +cells[k - 1].toFixed(2), end = +cells[k].toFixed(2), change = +d.toFixed(2);
  rowsData.push({ start, end, change, flat: d < FLAT });
  pr(`  第 ${k} → ${k + 1} 格（${start.toFixed(1)} → ${end.toFixed(1)} 秒）：${d.toFixed(1)}${d < FLAT ? '  ← 几乎没变' : ''}`);
}
const avg = ds.reduce((s, x) => s + x, 0) / Math.max(1, ds.length);
const maxDiff = ds.length ? Math.max(...ds) : 0;
pr(`相邻格变化：平均 ${avg.toFixed(1)}，最高 ${maxDiff.toFixed(1)}；几乎没变 ${flat} / ${ds.length} 对`);
let restAvg = avg;
if (ds.length > 2) {
  restAvg = ds.slice(1).reduce((s, x) => s + x, 0) / (ds.length - 1);
  pr(`去掉第 1 对（开场）的平均：${restAvg.toFixed(1)}${restAvg < RICH && avg >= RICH ? '  ← 过线主要靠开场，后面变化偏少' : ''}`);
}
const movingPct = n > lag ? moving / (n - lag) : 0;
pr(`在动的帧：${(movingPct * 100).toFixed(0)}%；最长静止：${(longest / fps).toFixed(2)} 秒（从 ${longestAt.toFixed(2)} 秒起）`);
const ok = flat === 0 && avg >= RICH;
pr(ok ? `判定：过（每格都有新变化，平均 ≥ ${RICH}）` : `判定：不过——看标「几乎没变」的格，按知识文件第一、二节补变化（平均要 ≥ ${RICH}）`);
if (longest / fps > 2) pr('提醒：静止超过 2 秒——加次要动作（飘动、闪烁、粒子、慢推），见知识文件第一节');

// 三、拼图 + richness.json + qa-summary.json
const cols = 5, tileRows = Math.ceil(cells.length / cols), png = path.join(outdir, '丰富度_扫片.png');
const cellW = isVertical ? 270 : 384;
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', o.mp4, '-vf', `fps=1/${o.every}:round=near,scale=${cellW}:-1,tile=${cols}x${tileRows}:padding=6:color=white`, '-frames:v', '1', png]);
fs.writeFileSync(path.join(outdir, '丰富度.txt'), lines.join('\n') + '\n');

const richness = {
  window: o.every,
  mean: +avg.toFixed(2),
  max: +maxDiff.toFixed(2),
  meanWithoutFirst: +restAvg.toFixed(2),
  flatCount: flat,
  totalPairs: ds.length,
  movingRatio: +movingPct.toFixed(3),
  longestStaticSec: +(longest / fps).toFixed(2),
  longestStaticAt: +longestAt.toFixed(2),
  passed: ok,
  size: [vw, vh],
  excludedBand: [exclY0, exclY1],
  sheet: path.basename(png),
  rows: rowsData,
};
const richnessPath = path.join(outdir, 'richness.json');
fs.writeFileSync(richnessPath, JSON.stringify(richness, null, 2) + '\n');

const qaPath = path.join(outdir, 'qa-summary.json');
let prevQa = {};
if (fs.existsSync(qaPath)) { try { prevQa = JSON.parse(fs.readFileSync(qaPath, 'utf8')); } catch {} }
fs.writeFileSync(qaPath, JSON.stringify({ ...prevQa, richness, updatedAt: new Date().toISOString() }, null, 2) + '\n');

console.log(`拼图：${png}（${cols} 列，每格宽 ${cellW}px）`);
console.log(`数据：${richnessPath}`);
