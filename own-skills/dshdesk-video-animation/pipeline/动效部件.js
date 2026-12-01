// 动效部件.js（原生竖屏 1080×1920 兼容版，同时适配任意横/竖屏画布尺寸）
// 基于 chuspeeism/dashi-animationstyle@aa620f3（MIT, Dashi AI Lab）改造：彻底移除 1920/1080 硬编码，全部从画布实际宽高动态计算。
// 画面只由 t 决定，随机都按种子 / 帧号算，完全满足逐帧截图与确定性检查。
//
// 函数一览（保留全部原版签名，x = 画布 2d 上下文，t = 秒，cuts = 换场时刻数组；o = 选项）：
//   转场  glitch(x,t,cuts,o) | erase(x,t,cuts,o) | pageTurn(x,t,cuts,o) | paperCover(x,t,cuts,o) | push(t,cuts,o) + shift(x,p,fill)
//         iris(x,t,cuts,o) | sweep(x,t,cuts,o)
//   进场  paperDrop(x,t,t0,draw,o) | paper(x,key,w,h,color,o) | neonText(x,t,text,cx,cy,times,o)
//   次要  particles(x,t,o) | sway(t,ph,o) | blink(t,o) | jitter(t,i,o)
//   别的  resetCtx(x) | zoom(t,t0,o) | shake(t,t0,o) | anticipate(p,o) | ease | hash | clamp | prog | bloom(x,o) | scan(x,o)
(() => {
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const prog = (t, t0, d) => clamp((t - t0) / d);
  const ease = {
    linear: (p) => p,
    outCubic: (p) => 1 - Math.pow(1 - p, 3),
    inCubic: (p) => p * p * p,
    inOutCubic: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    outBack: (p, s = 1.5) => 1 + (s + 1) * Math.pow(p - 1, 3) + s * Math.pow(p - 1, 2),
  };
  const hash = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
  const near = (t, cuts, a, b = a) => { for (const c of cuts || []) if (t >= c - a && t <= c + b) return c; return null; };
  const tmp = {};
  const canvasOf = (k, w, h) => {
    let c = tmp[k]; if (!c || c.width !== w || c.height !== h) { c = tmp[k] = document.createElement('canvas'); c.width = w; c.height = h; }
    return c;
  };
  const canvasSize = (x) => {
    if (x && x.canvas) return [x.canvas.width, x.canvas.height];
    if (typeof window !== 'undefined' && window.TL && window.TL.width && window.TL.height) return [window.TL.width, window.TL.height];
    const el = typeof document !== 'undefined' ? document.querySelector('canvas') : null;
    if (el && el.width && el.height) return [el.width, el.height];
    return [1080, 1920];
  };

  // 故障撕裂：切点前后 o.d 秒，按实际画布宽高切横带错位 + 重影 + 色块
  function glitch(x, t, cuts, o = {}) {
    const d = o.d ?? 0.14, c = near(t, cuts, d); if (c === null) return;
    const a = 1 - Math.abs(t - c) / d, [W, H] = canvasSize(x), T = canvasOf('glitch', W, H), tx = T.getContext('2d');
    tx.setTransform(1, 0, 0, 1, 0, 0); tx.clearRect(0, 0, W, H); tx.drawImage(x.canvas, 0, 0);
    const f = Math.floor(t * 30), cols = o.colors || ['#ff2bd6', '#00f0ff'], amp = (o.dx ?? Math.round(W * 0.09)) * a;
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none';
    const bands = o.bands ?? 10;
    for (let i = 0; i < bands; i++) {
      const y = hash(f * 13 + i) * H, h = Math.max(10, H * 0.01) + hash(f * 7 + i) * Math.max(60, H * 0.07);
      const dx = (hash(f * 3 + i) - 0.5) * 2 * amp;
      x.drawImage(T, 0, y, W, h, dx, y, W, h);
    }
    x.globalCompositeOperation = 'screen'; x.globalAlpha = 0.4 * a; x.drawImage(T, Math.round(W * 0.01) * a, 0);
    x.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 5; i++) {
      x.fillStyle = cols[i % cols.length]; x.globalAlpha = 0.3 * a;
      x.fillRect(hash(f + i * 5) * W, hash(f * 2 + i) * H, W * 0.05 + hash(f + i) * W * 0.25, 4 + hash(f * 5 + i) * 14);
    }
    x.restore();
  }

  const paintFill = (x, fill, W, H) => {
    if (fill && fill.width) x.drawImage(fill, 0, 0, W, H); else { x.fillStyle = fill; x.fillRect(0, 0, W, H); }
  };

  // 擦除：适应任意 W×H 画布
  function erase(x, t, cuts, o = {}) {
    const pre = o.pre ?? 0.45, post = o.post ?? 0.25, c = near(t, cuts, pre, post); if (c === null) return;
    const [W, H] = canvasSize(x), dust = o.dust ?? '#efeee4';
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none';
    if (t >= c) {
      x.globalAlpha = 0.045 * (1 - prog(t, c, post)); x.fillStyle = dust;
      for (let i = 0; i < 6; i++) x.fillRect(0, (hash(i + c) * 0.8 + 0.1) * H, W, 30 + 40 * hash(i * 3 + c));
      x.restore(); return;
    }
    const p = prog(t, c - pre, pre), pad = Math.round(W * 0.12), ex = -pad + (W + pad * 2) * ease.inOutCubic(p);
    x.beginPath(); x.moveTo(0, 0);
    for (let y = 0; y <= H; y += 20) x.lineTo(ex - 60 - 40 * Math.sin(y / 50), y);
    x.lineTo(0, H); x.closePath(); x.save(); x.clip();
    paintFill(x, o.fill ?? '#2f4a3d', W, H);
    x.globalAlpha = 0.045; x.fillStyle = dust;
    for (let i = 0; i < 6; i++) x.fillRect(0, (hash(i + c) * 0.8 + 0.1) * H, W, 30 + 40 * hash(i * 3 + c));
    x.restore();
    if (o.tool !== false) eraserAt(x, ex, H * 0.44 + H * 0.12 * Math.sin(p * Math.PI * 5));
    x.restore();
  }
  function eraserAt(x, cx, cy) {
    x.save(); x.globalAlpha = 1;
    x.fillStyle = 'rgba(0,0,0,0.3)'; x.beginPath(); x.roundRect(cx - 84, cy - 24, 194, 80, 14); x.fill();
    x.fillStyle = '#805634'; x.strokeStyle = '#543620'; x.lineWidth = 3;
    x.beginPath(); x.roundRect(cx - 95, cy - 40, 190, 52, 12); x.fill(); x.stroke();
    x.fillStyle = '#686870'; x.beginPath(); x.roundRect(cx - 95, cy + 4, 190, 38, 8); x.fill();
    x.strokeStyle = 'rgba(150,150,156,0.47)'; x.lineWidth = 2;
    for (let k = 0; k < 5; k++) { x.beginPath(); x.moveTo(cx - 85, cy + 14 + k * 6); x.lineTo(cx + 85, cy + 14 + k * 6); x.stroke(); }
    x.restore();
  }

  // 翻页：从右往左扫过实际画布宽度
  function pageTurn(x, t, cuts, o = {}) {
    const d = o.d ?? 0.6, c = near(t, cuts, d / 2); if (c === null) return;
    const [W, H] = canvasSize(x), s = ease.inOutCubic(prog(t, c - d / 2, d));
    const slant = Math.round(W * 0.12), extra = Math.round(W * 0.45);
    const L = W + slant * 1.4 - s * (2 * W + extra * 2), R = L + W + extra;
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none';
    const sh = x.createLinearGradient(L - 100, 0, L - 40, 0);
    sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.3)');
    x.fillStyle = sh; x.fillRect(L - 100, 0, 60, H);
    x.beginPath(); x.moveTo(L - slant, 0); x.lineTo(R - slant, 0); x.lineTo(R + slant * 0.4, H); x.lineTo(L + slant * 0.4, H); x.closePath();
    x.fillStyle = o.paper ?? '#efe7d6'; x.fill(); x.save(); x.clip();
    const fold = x.createLinearGradient(L - 50, 0, L + 110, 0);
    fold.addColorStop(0, 'rgba(0,0,0,0.22)'); fold.addColorStop(0.3, 'rgba(255,255,255,0.35)'); fold.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = fold; x.fillRect(L - slant, 0, 280, H);
    x.restore(); x.restore();
  }

  // 撕边纸片
  const polys = {};
  function tornRect(key, w, h, tear = 6) {
    if (polys[key]) return polys[key];
    const pts = [], seed = key.length * 7.7 + [...key].reduce((s, ch) => s + ch.charCodeAt(0), 0);
    const edge = (x0, y0, x1, y1, nx, ny, k) => {
      const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 40));
      for (let i = 0; i < n; i++) { const u = i / n, j = (hash(seed + k * 31 + i * 1.7) - 0.5) * 2 * tear; pts.push([x0 + (x1 - x0) * u + nx * j, y0 + (y1 - y0) * u + ny * j]); }
    };
    edge(-w / 2, -h / 2, w / 2, -h / 2, 0, 1, 1); edge(w / 2, -h / 2, w / 2, h / 2, 1, 0, 2);
    edge(w / 2, h / 2, -w / 2, h / 2, 0, 1, 3); edge(-w / 2, h / 2, -w / 2, -h / 2, 1, 0, 4);
    return (polys[key] = pts);
  }
  function fillPoly(x, pts, dx = 0, dy = 0) {
    x.beginPath(); pts.forEach(([px, py], i) => (i ? x.lineTo(px + dx, py + dy) : x.moveTo(px + dx, py + dy))); x.closePath(); x.fill();
  }
  function paper(x, key, w, h, color, o = {}) {
    const pts = tornRect(key, w, h, o.tear ?? 6);
    x.fillStyle = o.shadow ?? 'rgba(70,45,25,0.32)'; fillPoly(x, pts, 6, 9);
    x.fillStyle = color; fillPoly(x, pts);
  }

  // 纸片掉落盖满再掉走：竖屏默认 3×4 网格，横屏默认 4×3 网格
  function paperCover(x, t, cuts, o = {}) {
    const pre = o.pre ?? 0.4, post = o.post ?? 0.45, c = near(t, cuts, pre, post); if (c === null) return;
    const [W, H] = canvasSize(x), vertical = H > W;
    const cols = o.cols ?? (vertical ? 3 : 4), rows = o.rows ?? (vertical ? 4 : 3);
    const colors = o.colors || ['#e9dcc3', '#d9c4a0', '#c96f4a', '#e3b04b', '#7a9e7e', '#d98b8b'];
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = 'none';
    for (let k = 0; k < cols * rows; k++) {
      const i = k % cols, j = Math.floor(k / cols), dl = hash(k * 3.3 + c) * 0.15;
      const p = prog(t, c - pre + dl, pre - 0.15), q = prog(t, c + dl, post - 0.15);
      if (p <= 0 || q >= 1) continue;
      const dir = hash(k + 0.5) > 0.5 ? 1 : -1, r0 = (hash(k * 1.9) - 0.5) * 0.14;
      const y = (j + 0.5) * H / rows - (H + 300) * (1 - ease.outBack(p, 1.2)) + (H + 400) * ease.inCubic(q);
      x.save(); x.translate((i + 0.5) * W / cols + (hash(k * 5.1) - 0.5) * 40, y);
      x.rotate(r0 + dir * ((1 - p) * 0.2 + q * 0.45));
      paper(x, `cover_${cols}x${rows}_${k}`, W / cols + 130, H / rows + 130, colors[(k * 7 + j) % colors.length], o);
      x.restore();
    }
    x.restore();
  }

  // 纸片掉落进场：默认下落与掉出距离按实际画布高度适配
  function paperDrop(x, t, t0, draw, o = {}) {
    const p = prog(t, t0, o.d ?? 0.45), q = o.t1 === undefined ? 0 : prog(t, o.t1, o.dOut ?? 0.35);
    if (t < t0 || q >= 1) return;
    const [, H] = canvasSize(x);
    const dropIn = o.h ?? Math.round(H * 0.68);
    const dropOut = o.hOut ?? Math.round(H * 0.85);
    x.save(); x.translate(o.x ?? 0, (o.y ?? 0) - dropIn * (1 - ease.outBack(p, 1.2)) + dropOut * ease.inCubic(q));
    x.rotate(((o.rot ?? 8) * (1 - p) + 25 * q) * Math.PI / 180); draw(x); x.restore();
  }

  // 推移：动态读取实际画布宽高（优先 o.W/o.H → window.TL → canvas → 1080×1920）
  function push(t, cuts, o = {}) {
    const h = (o.d ?? 0.5) / 2, c = near(t, cuts, h); if (c === null) return null;
    const [dW, dH] = canvasSize();
    const dir = o.dir ?? 'left', W = o.W ?? dW, H = o.H ?? dH;
    const k = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
    const m = t < c ? ease.inCubic(prog(t, c - h, h)) : -(1 - ease.outCubic(prog(t, c, h)));
    return { dx: k[0] * W * m, dy: k[1] * H * m };
  }
  function shift(x, p, fill) {
    if (!p) return;
    const m = x.getTransform();
    const [W, H] = canvasSize(x);
    if (fill !== undefined) { x.save(); x.setTransform(1, 0, 0, 1, 0, 0); paintFill(x, fill, W, H); x.restore(); }
    x.setTransform(new DOMMatrix().translateSelf(p.dx, p.dy).multiplySelf(m));
  }

  // 灯管字逐字通电
  function neonText(x, t, text, cx, cy, times, o = {}) {
    const chars = [...text], size = o.size ?? 120, col = o.color ?? '#ff3fa4', d = o.d ?? 0.3;
    const tt = Array.isArray(times) ? times : chars.map((_, i) => times + i * (o.step ?? 0.12));
    x.save(); x.font = `${o.weight ?? 900} ${size}px ${o.family ?? '"PingFang SC", "Hiragino Sans GB", sans-serif'}`;
    x.textBaseline = 'middle'; x.textAlign = 'left';
    const ws = chars.map((ch) => x.measureText(ch).width), gap = o.gap ?? size * 0.08;
    let px = o.align === 'left' ? cx : cx - (ws.reduce((s, w) => s + w, 0) + gap * (chars.length - 1)) / 2;
    chars.forEach((ch, i) => {
      x.globalAlpha = 1; x.shadowBlur = 0; x.lineWidth = Math.max(1.5, size / 70); x.strokeStyle = o.off ?? 'rgba(150,80,170,0.4)';
      x.strokeText(ch, px, cy);
      const k = (t - (tt[i] ?? 1e9)) / d;
      const a = k < 0 ? 0 : k < 1 ? [1, 0.12, 1, 0.12, 0.7, 1][Math.floor(k * 6)] : (hash(Math.floor(t * 20) + i * 13) > 1 - (o.flick ?? 0.015) ? 0.45 : 1);
      if (a > 0) {
        x.globalAlpha = a; x.shadowColor = col; x.shadowBlur = o.glow ?? size * 0.45; x.fillStyle = col; x.fillText(ch, px, cy);
        x.shadowBlur = size * 0.1; x.fillStyle = o.core ?? 'rgba(255,255,255,0.7)'; x.fillText(ch, px, cy);
      }
      px += ws[i] + gap;
    });
    x.restore();
  }

  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  const sprites = {};
  function glowDot(col) {
    if (sprites[col]) return sprites[col];
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const cx = c.getContext('2d'), r = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, rgba(col, 1)); r.addColorStop(0.3, rgba(col, 0.55)); r.addColorStop(1, rgba(col, 0));
    cx.fillStyle = r; cx.fillRect(0, 0, 64, 64); return (sprites[col] = c);
  }

  // 粒子：竖屏默认避开字幕安全带（y = 0 .. safeArea.subTop，约 1480），横屏默认避开底部 180px
  function particles(x, t, o = {}) {
    const kind = o.kind ?? '光点', [W, H] = canvasSize(x);
    const defaultMaxY = H > W
      ? ((typeof window !== 'undefined' && window.TL && window.TL.safeArea && window.TL.safeArea.subTop) ? window.TL.safeArea.subTop : Math.round(H * 0.77))
      : (H - 180);
    const [x0, y0, x1, y1] = o.area ?? [0, 0, W, defaultMaxY];
    const def = { 纸屑: ['#c96f4a', '#e3b04b', '#7a9e7e', '#d98b8b'], 雨: '#a0c8ff', 粉笔灰: '#efeee4', 光点: '#ffffff' };
    const cols = [].concat(o.color ?? def[kind] ?? '#ffffff'), n = o.n ?? 40, s0 = o.seed ?? 1, aw = x1 - x0, ah = y1 - y0;
    const mod = (v, m) => ((v % m) + m) % m;
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.filter = 'none'; x.beginPath(); x.rect(x0, y0, aw, ah); x.clip();
    for (let i = 0; i < n; i++) {
      const h1 = hash(s0 * 101 + i * 1.31), h2 = hash(s0 * 37 + i * 2.17), h3 = hash(s0 * 53 + i * 3.71), col = cols[i % cols.length];
      if (kind === '雨') {
        const y = y0 + mod(h1 * ah + (900 + 600 * h2) * t, ah + 60) - 30, px = x0 + mod(h3 * aw * 1.3 - y * 0.12, aw);
        x.globalAlpha = o.alpha ?? 0.18; x.strokeStyle = col; x.lineWidth = 1.5;
        x.beginPath(); x.moveTo(px, y); x.lineTo(px - 5, y + 38); x.stroke();
      } else if (kind === '纸屑') {
        const y = y0 + mod(h1 * ah + (60 + 60 * h2) * t, ah + 40) - 20, px = x0 + h3 * aw + 30 * Math.sin(1.3 * t + i), s = 8 + 8 * h2;
        x.save(); x.translate(px, y); x.rotate((1 + 2 * h3) * t + i); x.scale(1, Math.cos(2.2 * t + i));
        x.globalAlpha = o.alpha ?? 0.9; x.fillStyle = col; x.fillRect(-s / 2, -s / 4, s, s / 2); x.restore();
      } else {
        const glow = kind === '光点', v = (glow ? 12 : 8) + 18 * h2, r = glow ? 3 + 6 * h3 : 1 + 2 * h3;
        const y = y0 + mod(h1 * ah + (glow ? -v : v) * t, ah), px = x0 + mod(h3 * aw + 20 * Math.sin(0.5 * t + i * 1.7), aw);
        x.globalAlpha = (o.alpha ?? (glow ? 0.6 : 0.25)) * (0.55 + 0.45 * Math.sin(1.3 * t + i * 2.3));
        if (glow) x.drawImage(glowDot(col), px - r * 3, y - r * 3, r * 6, r * 6);
        else { x.fillStyle = col; x.beginPath(); x.arc(px, y, r, 0, Math.PI * 2); x.fill(); }
      }
    }
    x.restore();
  }

  function jitter(t, i = 0, o = {}) {
    const fps = o.fps ?? 15, k = Math.floor(t * fps + 1e-6), a = o.amp ?? 1.5, r = (o.rot ?? 0.6) * Math.PI / 180;
    return { t: k / fps, dx: (hash(k * 7.1 + i * 13.3) - 0.5) * 2 * a, dy: (hash(k * 3.7 + i * 5.9) - 0.5) * 2 * a, r: (hash(k * 1.3 + i * 9.1) - 0.5) * 2 * r };
  }
  function sway(t, ph = 0, o = {}) {
    return { dy: (o.dy ?? 3) * Math.sin(2.3 * t + ph), r: (o.deg ?? 1) * Math.PI / 180 * Math.sin(1.7 * t + ph), s: 1 + (o.breath ?? 0.01) * Math.sin(2.3 * t + ph * 1.3) };
  }
  function blink(t, o = {}) {
    const p = o.period ?? 1, u = (((t + (o.ph ?? 0)) % p) + p) % p / p;
    return o.smooth ? 0.5 + 0.5 * Math.cos(u * Math.PI * 2) : (u < (o.duty ?? 0.5) ? 1 : 0);
  }
  const zoom = (t, t0, o = {}) => 1 + (o.rate ?? 0.012) * clamp(t - t0, 0, o.max ?? 5);
  function shake(t, t0, o = {}) {
    const d = o.d ?? 0.2; if (t < t0 || t > t0 + d) return { dx: 0, dy: 0 };
    const f = Math.floor(t * 30), a = (o.amp ?? 12) * Math.pow(1 - (t - t0) / d, 2);
    return { dx: (hash(f) - 0.5) * 2 * a, dy: (hash(f + 0.7) - 0.5) * 2 * a };
  }
  function anticipate(p, o = {}) {
    const a = o.a ?? 0.2, b = o.back ?? 0.08;
    return p <= 0 ? 0 : p < a ? -b * Math.sin(Math.PI * p / a) : ease.outCubic((p - a) / (1 - a));
  }
  function bloom(x, o = {}) {
    const [W, H] = canvasSize(x), w = Math.max(1, Math.round(W / 4)), h = Math.max(1, Math.round(H / 4));
    const B = canvasOf('bloom', w, h), b = B.getContext('2d');
    b.setTransform(1, 0, 0, 1, 0, 0); b.filter = 'none'; b.clearRect(0, 0, w, h);
    b.filter = `blur(${o.blur ?? 5}px)`; b.drawImage(x.canvas, 0, 0, w, h); b.filter = 'none';
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.filter = 'none'; x.globalCompositeOperation = 'lighter'; x.globalAlpha = o.alpha ?? 0.45;
    x.drawImage(B, 0, 0, W, H); x.restore();
  }
  function scan(x, o = {}) {
    const [W, H] = canvasSize(x), gap = o.gap ?? 4, al = o.alpha ?? 0.2, vg = o.vignette ?? 0.7;
    const S = canvasOf(`scan_${W}x${H}_${gap}_${al}_${vg}`, W, H);
    if (!S.done) {
      const s = S.getContext('2d'); s.fillStyle = `rgba(0,0,0,${al})`;
      for (let y = 0; y < H; y += gap) s.fillRect(0, y, W, gap / 2);
      const R0 = Math.min(W, H) * 0.36, R1 = Math.max(W, H) * 0.85;
      const r = s.createRadialGradient(W / 2, H / 2, R0, W / 2, H / 2, R1);
      r.addColorStop(0, 'rgba(0,0,0,0)'); r.addColorStop(1, `rgba(0,0,0,${vg})`); s.fillStyle = r; s.fillRect(0, 0, W, H);
      S.done = true;
    }
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.drawImage(S, 0, 0); x.restore();
  }

  function resetCtx(x) {
    if (typeof x.reset === 'function') x.reset();
    else { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, x.canvas.width, x.canvas.height); }
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none';
    x.lineCap = 'butt'; x.lineJoin = 'miter'; x.miterLimit = 10; x.lineWidth = 1; x.setLineDash([]); x.lineDashOffset = 0;
    x.shadowBlur = 0; x.shadowColor = 'rgba(0,0,0,0)'; x.shadowOffsetX = 0; x.shadowOffsetY = 0;
    x.textAlign = 'start'; x.textBaseline = 'alphabetic'; x.imageSmoothingEnabled = true; x.fillStyle = '#000'; x.strokeStyle = '#000';
  }
  const areaOf = (x, o) => { const [W, H] = canvasSize(x); return o.area || [0, 0, W, H]; };

  function iris(x, t, cuts, o = {}) {
    const pre = o.pre ?? 0.35, post = o.post ?? 0.35, c = near(t, cuts, pre, post); if (c === null) return;
    const [ax, ay, aw, ah] = areaOf(x, o), cx = o.cx ?? ax + aw / 2, cy = o.cy ?? ay + ah / 2;
    const R = Math.hypot(Math.max(cx - ax, ax + aw - cx), Math.max(cy - ay, ay + ah - cy)) + 4;
    const k = t < c ? 1 - ease.inCubic(prog(t, c - pre, pre)) : ease.outCubic(prog(t, c, post));
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none';
    x.beginPath(); x.rect(ax, ay, aw, ah); x.arc(cx, cy, Math.max(0, R * k), 0, Math.PI * 2, true);
    x.fillStyle = o.fill ?? '#1a1410'; x.fill('evenodd');
    if (o.ring && k > 0.02 && k < 0.98) { x.beginPath(); x.arc(cx, cy, R * k, 0, Math.PI * 2); x.lineWidth = o.ringWidth ?? 10; x.strokeStyle = o.ring; x.stroke(); }
    x.restore();
  }

  function sweep(x, t, cuts, o = {}) {
    const d = o.d ?? 0.66, cols = o.colors || ['#fbbf2f', '#ee8013', '#1a1410'], lag = o.lag ?? 0.12, slant = o.slant ?? 100;
    const L = lag * (cols.length - 1), a = (0.5 + L) / (1 + L);
    const c = near(t, cuts, d * a, d * (1 - a)); if (c === null) return;
    const [ax, ay, aw, ah] = areaOf(x, o), P = prog(t, c - d * a, d);
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none';
    x.beginPath(); x.rect(ax, ay, aw, ah); x.clip();
    cols.forEach((col, i) => {
      const q = ease.inOutCubic(clamp(P * (1 + L) - lag * i, 0, 1));
      const span = aw + slant * 2, head = ax - slant + q * 2 * span, tail = head - span;
      x.beginPath(); x.moveTo(tail, ay + ah); x.lineTo(tail + slant, ay); x.lineTo(head + slant, ay); x.lineTo(head, ay + ah); x.closePath();
      x.fillStyle = col; x.fill();
    });
    x.restore();
  }

  window.动效 = {
    glitch, erase, pageTurn, paperCover, push, shift, paperDrop, paper, neonText, particles,
    jitter, sway, blink, zoom, shake, anticipate, bloom, scan, ease, hash, clamp, prog, resetCtx, iris, sweep,
  };
})();
