// Dashi AI Lab, dashi-animationstyle (MIT), adapted from pipeline/生成timeline.mjs.
// Automotion contributors (Apache-2.0), buildShotMap adapted from engine/time.ts.
// Changes: JSON output for Hypit, checked frame ranges and a real-footage camera path.
// Upstream revisions, notices and license texts are in ../THIRD-PARTY.txt.
import fs from 'node:fs';

// Adapted from dashi-animationstyle/styles/扁平流程图/模板.html, drawSubtitle.
// A transparent portrait overlay keeps the recorded interface visible beneath it.
function drawCaption(canvas, text, keywords) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  if (!text) return;
  const words = [...new Set(keywords.filter(Boolean))].sort((a, b) => b.length - a.length);
  const segments = [];
  let plain = '', j = 0;
  while (j < text.length) {
    const match = words.find(w => text.startsWith(w, j));
    if (match) {
      if (plain) segments.push([plain, false]);
      plain = '';
      segments.push([match, true]);
      j += match.length;
    } else plain += text[j++];
  }
  if (plain) segments.push([plain, false]);
  const font = size => '800 ' + size + 'px "PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif';
  g.font = font(68);
  const size = Math.min(68, Math.floor(68 * (W - 106) / Math.max(1, g.measureText(text).width)));
  g.font = font(size);
  const width = g.measureText(text).width;
  const start = (W - width) / 2;
  const y = H / 2;
  g.fillStyle = 'rgba(255,253,243,0.96)';
  g.fillRect(start - 22, y - size * .68, width + 44, size * 1.44);
  let x = start;
  for (const [word, marked] of segments) {
    const w = g.measureText(word).width;
    if (marked) {
      g.fillStyle = 'rgba(251,191,47,0.85)';
      g.beginPath();
      g.roundRect(x - 4, y + 2, w + 8, size * .46, 6);
      g.fill();
    }
    x += w;
  }
  x = start;
  g.textBaseline = 'middle';
  g.fillStyle = '#191b1c';
  for (const [word] of segments) {
    g.fillText(word, x, y);
    x += g.measureText(word).width;
  }
}
if (process.argv[2] === '--caption-page' && process.argv.length === 4) {
  const edit = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const data = JSON.stringify({ cues: edit.cues, highlights: edit.highlights }).replace(/</g, '\\u003c');
  process.stdout.write(`<!doctype html><meta charset="utf-8"><style>*{margin:0}canvas{display:block}</style><canvas width="1080" height="180"></canvas><script>
const {cues, highlights} = ${data};
${drawCaption.toString()}
window.seek = t => drawCaption(document.querySelector('canvas'), cues.find(c => t >= c.show && t < c.hide)?.text || '', highlights);
window.seek(0);
</script>`);
  process.exit(0);
}
const [subFile, boardFile, output] = process.argv.slice(2);
if (!output || process.argv.length !== 5) {
  console.error('usage: node screen-edit.mjs subtitles.json storyboard.json edit.json');
  process.exit(2);
}
const subs = JSON.parse(fs.readFileSync(subFile, 'utf8'));
const sb = JSON.parse(fs.readFileSync(boardFile, 'utf8'));
function need(value, message) {
  if (!value) throw new Error(message);
}
const fps = sb.fps;
const frames = sb.frames;
need(Number.isInteger(fps) && fps > 0 && Number.isSafeInteger(frames) && frames > 0, 'invalid fps or frames');
const highlights = sb.highlights ?? [];
need(Array.isArray(highlights) && highlights.every(w => typeof w === 'string' && w.trim().length), 'invalid subtitle highlights');
const duration = frames / fps;
need(Array.isArray(subs.cues) && Array.isArray(subs.chars), 'expected timed cues and words');
const cueIds = new Set();
const validId = id => Number.isSafeInteger(id) || typeof id === 'string' && id.trim().length > 0;
const cues = subs.cues.map((c, i, all) => {
  need(validId(c.id) && !cueIds.has(c.id), 'missing or duplicate caption id ' + c.id);
  cueIds.add(c.id);
  need(Number.isFinite(c.start) && Number.isFinite(c.end) && c.start >= 0 && c.end > c.start && c.end <= duration + 0.00001, 'invalid speech time ' + c.id);
  const show = c.show ?? Math.max(0, c.start - 0.05);
  const next = all[i + 1];
  const hide = c.hide ?? (next ? (next.show ?? Math.max(0, next.start - 0.05)) : duration);
  need(typeof c.text === 'string' && c.text.trim() && Number.isFinite(show) && Number.isFinite(hide) && show >= 0 && hide > show && hide <= duration + 0.00001, 'invalid caption ' + i);
  return { ...c, show, hide };
});
for (let i = 1; i < cues.length; i++) need(cues[i].show + 0.00001 >= cues[i - 1].hide, 'overlapping captions');
const cueById = new Map(cues.map(c => [c.id, c]));
for (const word of subs.chars) {
  const cue = cueById.get(word.cue);
  need(cue && typeof word.text === 'string' && word.text.trim() && Number.isFinite(word.start) && Number.isFinite(word.end) && word.start >= cue.start - 0.00001 && word.end >= word.start && word.end <= cue.end + 0.00001, 'invalid timed word in caption ' + word.cue);
}
function findPhrase(phrase, cueId, nth = 1) {
  const cs = cueId != null ? subs.chars.filter((c) => c.cue === cueId) : subs.chars;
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
function buildShotMap(shotTime, duration) {
  const segs = [...shotTime.segments].sort((a, b) => a.from - b.from);
  if (segs.length === 0) {
    return { map: (f) => f, valid: true };
  }
  const rigidTotal = segs.filter((s) => s.mode === "rigid").reduce((acc, s) => acc + (s.to - s.from), 0);
  const elastics = segs.filter((s) => s.mode === "elastic");
  const minTotal = elastics.reduce((acc, s) => acc + (s.minFrames ?? 8), 0);
  const minDuration = rigidTotal + minTotal;
  if (duration < minDuration) {
    return {
      map: () => 0,
      valid: false,
      error: `时长不足：该镜头至少需要 ${minDuration} 帧（刚性 ${rigidTotal} + 弹性下限 ${minTotal}），当前 ${duration} 帧`
    };
  }
  const elasticBudget = duration - rigidTotal;
  const base = elastics.map((s) => s.minFrames ?? 8);
  const baseSum = base.reduce((a, b) => a + b, 0);
  const extraTotal = Math.max(0, elasticBudget - baseSum);
  const weightSum = elastics.reduce(
    (acc, s, i) => acc + Math.max(0, s.to - s.from - base[i]),
    0
  );
  let ei = 0;
  const tgtLens = segs.map((s) => {
    if (s.mode === "rigid") return s.to - s.from;
    const weight = Math.max(0, s.to - s.from - base[ei]);
    const len = base[ei] + (weightSum > 0 ? weight / weightSum * extraTotal : 0);
    ei++;
    return len;
  });
  const spans = [];
  let tgtCursor = 0;
  segs.forEach((s, i) => {
    spans.push({
      origStart: s.from,
      origEnd: s.to,
      tgtStart: tgtCursor,
      tgtEnd: tgtCursor + tgtLens[i]
    });
    tgtCursor += tgtLens[i];
  });
  const last = spans[spans.length - 1];
  const map = (frame) => {
    if (frame < 0) return spans[0]?.origStart ?? 0;
    for (const sp of spans) {
      if (frame >= sp.tgtStart && frame < sp.tgtEnd) {
        const p = (frame - sp.tgtStart) / (sp.tgtEnd - sp.tgtStart);
        return sp.origStart + p * (sp.origEnd - sp.origStart);
      }
    }
    return last ? last.origEnd : frame;
  };
  return { map, valid: true };
}
const marks = Object.create(null);
for (const m of sb.marks || []) {
  need(typeof m.name === 'string' && m.name.trim() && (m.nth == null || Number.isSafeInteger(m.nth) && m.nth > 0), 'invalid mark name or occurrence');
  const hit = findPhrase(m.phrase || m.name, m.cue, m.nth || 1);
  need(hit && Number.isFinite(hit.start) && Number.isFinite(hit.end) && hit.start >= 0 && hit.end >= hit.start && hit.end <= duration + 0.00001, 'invalid speech mark ' + m.name);
  need(!Object.hasOwn(marks, m.name), 'duplicate mark ' + m.name);
  marks[m.name] = hit;
}
need(Array.isArray(sb.shots) && sb.shots.length, 'empty storyboard');
let nextFrame = 0;
const shotIds = new Set();
const shots = sb.shots.map((shot) => {
  const { id, from, until, sourceIn, sourceOut, move } = shot;
  need(validId(id) && !shotIds.has(id), 'missing or duplicate shot id ' + id);
  shotIds.add(id);
  need(Number.isSafeInteger(from) && from === nextFrame && Number.isSafeInteger(until) && until > from && until <= frames, 'invalid shot span ' + id);
  need(Number.isFinite(sourceIn) && Number.isFinite(sourceOut) && sourceIn >= 0 && sourceOut > sourceIn, 'invalid source time ' + id);
  nextFrame = until;
  for (const name of shot.anchors || []) {
    const at = marks[name];
    need(at && at.start >= from / fps && at.start < until / fps, 'speech mark outside shot: ' + name);
  }
  if (!move) return shot;
  const { lead, push, hold } = move;
  need([lead, push, hold].every(Number.isSafeInteger) && lead >= 0 && push > 0 && hold > 0, 'invalid camera timing ' + id);
  // The lead and push keep their duration. Extra frames extend the final reading hold.
  const start = lead + push;
  const timing = { segments: [
    ...(lead ? [{ from: 0, to: lead, mode: 'rigid' }] : []),
    { from: lead, to: start, mode: 'rigid' },
    { from: start, to: start + hold + 1, mode: 'elastic', minFrames: hold },
  ] };
  const mapping = buildShotMap(timing, until - from);
  need(mapping.valid, id + ': ' + mapping.error);
  const progress = Array.from({length: until - from}, (_, frame) => {
    const t = Math.max(0, Math.min(1, (mapping.map(frame) - lead) / push));
    return +(1 - (1 - t) ** 3).toFixed(6);
  });
  return { ...shot, progress };
});
need(nextFrame === frames, 'shots do not reach film end');
fs.writeFileSync(output, JSON.stringify({ fps, frames, shots, cues, marks, highlights }, null, 2), { flag: 'wx' });
console.log(shots.length + ' shots, ' + cues.length + ' captions, ' + Object.keys(marks).length + ' speech anchors, ' + frames + ' frames');
