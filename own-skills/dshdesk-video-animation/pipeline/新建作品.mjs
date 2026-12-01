#!/usr/bin/env node
// 新建作品.mjs：建一个原生竖屏（1080×1920）讲解动画作品目录（一段口播 + 一套风格 = 一个作品）。
// 基于 chuspeeism/dashi-animationstyle@aa620f3（MIT, Dashi AI Lab）改造为原生竖屏 1080×1920。
//
// 用法：
//   node 新建作品.mjs <作品目录> --style 手绘笔记 --example token            用自带的 Token 例子（不含人声，试渲加 --no-audio）
//   node 新建作品.mjs <作品目录> --style 手绘笔记 --audio 我的口播.m4a [--script 稿子.txt]   自己的口播
//   node 新建作品.mjs <作品目录> --style 黑底科技 --audio 口播.m4a --size 1920x1080          切回横屏
//   node 新建作品.mjs --list                                                  列出全部 7 套原生竖屏风格
// 作品目录里会有：作品.json（含 size:[1080,1920]）、index.html（模板或示例页）、动效部件.js、LICENSE；有口播时转成 口播.wav。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.dirname(HERE);
const STYLES = path.join(SKILL, 'styles');
const CANONICAL_STYLES = ['黑底科技', '复古剪纸', '扁平流程图', '手绘笔记', '立体卡通', '复古报刊', '超现实拼贴'];
const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };

function styleNames() {
  const found = fs.existsSync(STYLES)
    ? fs.readdirSync(STYLES).filter((n) => fs.existsSync(path.join(STYLES, n, '示例_Token.html')) || fs.existsSync(path.join(STYLES, n, '模板.html')))
    : [];
  const ordered = CANONICAL_STYLES.filter((n) => found.includes(n));
  for (const n of found) if (!ordered.includes(n)) ordered.push(n);
  return ordered;
}

function parseSize(str) {
  const m = String(str || '').trim().match(/^(\d+)\s*[xX×,]\s*(\d+)$/);
  if (!m) die(`--size 格式不对：${str}（应为 宽x高，例如 1080x1920 或 1920x1080）`);
  const w = +m[1], h = +m[2];
  if (w < 320 || h < 320 || w > 4096 || h > 4096) die(`--size 超出合理范围：${w}×${h}`);
  return [w, h];
}

const args = process.argv.slice(2);
const o = { _: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = () => args[++i] ?? die(`参数 ${a} 后面缺值`);
  if (a === '--style') o.style = v();
  else if (a === '--example') o.example = v();
  else if (a === '--audio') o.audio = v();
  else if (a === '--script') o.script = v();
  else if (a === '--size') o.size = parseSize(v());
  else if (a === '--force') o.force = true;
  else if (a === '--list') o.list = true;
  else if (a === '-h' || a === '--help') o.help = true;
  else if (a.startsWith('-')) die(`不认识的参数：${a}`);
  else o._.push(a);
}

if (o.list) {
  const names = styleNames();
  console.log('原生竖屏（1080×1920）内置风格：\n');
  for (const n of CANONICAL_STYLES) {
    const card = path.join(STYLES, n, '风格卡.md');
    const ready = names.includes(n);
    const md = fs.existsSync(card) ? fs.readFileSync(card, 'utf8') : '';
    const para = md.split('\n').find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('>')) || '';
    const sents = para.split('。').map((x) => x.trim()).filter(Boolean);
    const look = sents[0] ? sents[0] + '。' : (ready ? '' : '（建设中）');
    const fit = (sents.find((x) => x.startsWith('适合')) || '').split('；')[0];
    const grade = (md.match(/\*\*分级：([AB])\*\*/) || [])[1];
    const tpl = ready && !fs.existsSync(path.join(STYLES, n, '模板.html')) ? '（没有 模板.html）' : '';
    console.log(`  ${n.padEnd(6, '　')}  ${grade ? grade + ' 级' : '    '}${tpl}  ${look}`);
    if (fit) console.log(`  ${''.padEnd(6, '　')}        ${fit}。`);
  }
  for (const n of names.filter((x) => !CANONICAL_STYLES.includes(x))) {
    console.log(`  ${n.padEnd(6, '　')}  自建   扩展风格`);
  }
  console.log('\n全部 7 套默认按原生竖屏 1080×1920 重新构图（也支持 --size 1920x1080）。');
  console.log('A 级：底座直接用，换内容只写场景；B 级：版式或比喻较强，换内容前先定版式/比喻。每套看 styles/<风格>/静帧/ 的 3 张 1080×1920 样图。');
  process.exit(0);
}

if (o.help || !o._.length || !o.style) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(4, 11).join('\n'));
  process.exit(o.help ? 0 : 1);
}

const names = styleNames();
const style = names.find((n) => n === o.style) || names.find((n) => n.includes(o.style)) ||
  names.find((n) => {
    const f = fs.existsSync(path.join(STYLES, n, '示例_Token.html')) ? '示例_Token.html' : '模板.html';
    return fs.readFileSync(path.join(STYLES, n, f), 'utf8').slice(0, 800).includes(o.style);
  });
if (!style) die(`没有「${o.style}」这套风格。现有：${names.join('、')}`);
const sdir = path.join(STYLES, style);

const dir = path.resolve(o._[0]);
if (dir.startsWith(SKILL + path.sep)) die('作品目录不要放在 skill 文件夹里面，放到用户自己的项目或临时目录里');
fs.mkdirSync(dir, { recursive: true });
const put = (src, name, force = false) => {
  const dst = path.join(dir, name);
  if (fs.existsSync(dst) && !force) { console.log(`  已有 ${name}，不覆盖`); return; }
  fs.copyFileSync(src, dst); fs.chmodSync(dst, 0o644); console.log(`  ✓ ${name}`);
};

const size = o.size || [1080, 1920];
const cfg = {
  style,
  size,
  fps: 30,
  audio: o.example ? null : '口播.wav',
  subtitles: '字幕.json',
  storyboard: '分镜.json',
  timeline: 'timeline.js',
  page: 'index.html',
  output: `${path.basename(dir)}.mp4`,
};
const fast = /立体卡通|超现实拼贴|复古剪纸|黑底科技/.test(style);
if (fast) cfg.format = 'jpeg';

if (o.example) {
  const ex = path.join(SKILL, 'examples', o.example);
  if (!fs.existsSync(ex)) die(`没有这个例子：${o.example}（有：${fs.readdirSync(path.join(SKILL, 'examples')).join('、')}）`);
  // 注意：示例包不包含上游未授权人声 口播.wav；只复制字幕、分镜与文稿
  for (const f of ['字幕.json', '字幕.srt', '分镜.json', '分镜.md', '稿子.txt']) {
    if (fs.existsSync(path.join(ex, f))) put(path.join(ex, f), f);
  }
  const exPage = fs.existsSync(path.join(sdir, '示例_Token.html')) ? '示例_Token.html' : '模板.html';
  put(path.join(sdir, exPage), 'index.html', o.force);
} else {
  if (o.audio) {
    const src = path.resolve(o.audio);
    if (!fs.existsSync(src)) die(`找不到口播文件：${src}`);
    const dst = path.join(dir, '口播.wav');
    if (fs.existsSync(dst) && !o.force) console.log('  已有 口播.wav，不覆盖');
    else {
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', dst]);
      const d = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', dst], { encoding: 'utf8' }).trim();
      console.log(`  ✓ 口播.wav（${d.toFixed(2)} 秒）${d > 65 ? '  注意：超过 60 秒，建议分段做' : ''}`);
    }
  }
  if (o.script) put(path.resolve(o.script), '稿子.txt');
  const tpl = fs.existsSync(path.join(sdir, '模板.html')) ? '模板.html' : '示例_Token.html';
  put(path.join(sdir, tpl), 'index.html', o.force);
}

put(path.join(HERE, '动效部件.js'), '动效部件.js', o.force);
if (fs.existsSync(path.join(SKILL, 'LICENSE'))) put(path.join(SKILL, 'LICENSE'), 'LICENSE', o.force);

const cfgPath = path.join(dir, '作品.json');
if (!fs.existsSync(cfgPath) || o.force) fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
console.log(`  ✓ 作品.json（风格 ${style}，画幅 ${size[0]}×${size[1]}${fast ? '，截图用 jpeg' : ''}）`);

if (fs.existsSync(path.join(dir, '字幕.json')) && fs.existsSync(path.join(dir, '分镜.json'))) {
  execFileSync(process.execPath, [path.join(HERE, '生成timeline.mjs'), dir], { stdio: 'inherit' });
}

console.log(`\n作品目录：${dir}\n风格卡：${path.join(sdir, '风格卡.md')}`);
console.log(o.example
  ? `下一步（Token 示例不含人声，加 --no-audio）：\n  node "${path.join(HERE, 'render.mjs')}" "${path.join(dir, 'index.html')}" --no-audio --stills 7.6,13.7,20.9 --outdir "${path.join(dir, '静帧')}"`
  : '下一步：转写出 字幕.json（默认 --max 14）→ 写 分镜.json → node 生成timeline.mjs <作品目录> → 照风格卡改 index.html（见 SKILL.md 用法一）');
