// Text, shapes, music visuals and generated backgrounds, drawn on 2D canvases that become GPU layers.
// Pure: everything needed comes in through env = {W, H, media, img(id), audio(t)}. Works in the page and in export workers.
import { clamp, mix, EASE, LOOP, wobble } from './model.js';
export const mk = (w, h) => { w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h)); if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h); const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const mctx = mk(4, 4).getContext('2d');
const TAU = Math.PI * 2;
const alpha = (h, a) => { h = (h || '#000000').replace('#', ''); if (h.length === 3) h = [...h].map(x => x + x).join(''); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; };

// ================================================================== TEXT
const RTL = /[\u0590-\u08FF\u{10900}-\u{1091F}]/u;
const fontOf = c => `${c.italic ? 'italic ' : ''}${c.bold ? '700' : '400'} ${c.size}px "${c.font}", "Noto Sans Phoenician", "Segoe UI", "Helvetica Neue", Arial, "Liberation Sans", "DejaVu Sans", sans-serif, "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji"`;
function setFont(g, c) { g.font = fontOf(c); if ('letterSpacing' in g) g.letterSpacing = `${c.letter || 0}px`; g.textBaseline = 'middle'; }
export function fmtCount(v, c) {
  if (c.counter.time) { v = Math.max(0, v); const s = Math.floor(v), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
  return v.toLocaleString('en-US', { minimumFractionDigits: c.counter.dec || 0, maximumFractionDigits: c.counter.dec || 0 });
}
function strOf(c, l) {
  let s = String(c.text ?? '');
  if (c.counter?.on) { const k = l === null ? 1 : EASE.easeOut(clamp(l / Math.max(.1, c.counter.dur || c.dur), 0, 1)), ct = c.counter; s = (s.includes('#') ? s : '#').replace('#', fmtCount(mix(+ct.from || 0, +ct.to || 0, ct.time ? clamp(l === null ? 1 : l / Math.max(.1, ct.dur || c.dur), 0, 1) : k), c)); }
  return c.upper ? s.toUpperCase() : s;
}
export function textMetrics(c, l = null) {
  setFont(mctx, c);
  let lines = strOf(c, l).split('\n');
  if (c.wrap > 0) lines = lines.flatMap(ln => { const out = []; let cur = ''; for (const w of ln.split(' ')) { const t = cur ? cur + ' ' + w : w; if (cur && mctx.measureText(t).width > c.wrap) { out.push(cur); cur = w; } else cur = t; } out.push(cur); return out; });
  const widths = lines.map(x => mctx.measureText(x || ' ').width - (c.letter || 0)), lh = c.size * (c.lineH || 1.2), pad = c.bgOn ? c.size * (c.bgPad ?? .35) : 0;
  let w = Math.max(...widths, 1) + pad * 2, h = lh * lines.length + pad * 2;
  if (c.curve) { const R = Math.max(...widths, 1) / (Math.abs(c.curve) / 100 * TAU); w = Math.min(w, 2 * R) + c.size * 1.2; h = Math.min(2 * R, R * (1 - Math.cos(Math.min(Math.PI, Math.max(...widths) / 2 / R)))) + c.size * 1.4; return { lines, widths, lh, pad, w, h, R }; }
  return { lines, widths, lh, pad, w, h };
}
// how far ink can reach outside the text box
export const textMargin = c => c.size * .45 + (c.strokeW || 0) + (c.stroke2W || 0) + (c.shadow > 0 ? c.shadow * c.size * .3 : 0) + (c.textAnim && c.textAnim !== 'none' ? c.size * .8 : 0);

const hash = n => { const s = Math.sin(n * 91.7) * 47453.5453; return s - Math.floor(s); };
const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&@';
export function drawText(g, c, l, env) {
  const M = textMetrics(c, l), bw = M.w, bh = M.h, an = c.textAnim || 'none';
  setFont(g, c); g.lineJoin = 'round';
  if (c.bgOn && !c.curve) {
    g.save(); g.globalAlpha *= c.bgOpacity ?? .6; g.fillStyle = c.bg; const r = Math.min(bh / 2, c.size * (c.bgR ?? .2));
    if (c.bgLines) M.lines.forEach((ln, i) => { if (!ln) return; const w = M.widths[i] + M.pad * 2, x = c.align === 'left' ? -bw / 2 : c.align === 'right' ? bw / 2 - w : -w / 2; g.beginPath(); g.roundRect(x, -bh / 2 + M.pad * .5 + i * M.lh, w, M.lh + M.pad, r); g.fill(); });
    else { g.beginPath(); g.roundRect(-bw / 2, -bh / 2, bw, bh, r); g.fill(); }
    g.restore();
  }
  let fill = c.color;
  if (c.gradOn) { const a = (c.gradAng ?? 90) * Math.PI / 180, dx = Math.cos(a) * bw / 2, dy = Math.sin(a) * bh / 2; fill = g.createLinearGradient(-dx, -dy, dx, dy); fill.addColorStop(0, c.color); fill.addColorStop(1, c.color2 || '#ff5fa2'); }
  const put = (s, x, y, f = fill) => {
    g.textAlign = 'left';
    if (c.shadow > 0) { g.save(); g.shadowColor = c.glow ? alpha(c.shadowC || c.color, 1) : alpha(c.shadowC || '#000000', .65); const T = g.getTransform(), k = Math.hypot(T.a, T.b); g.shadowBlur = c.shadow * c.size * .25 * k; g.shadowOffsetY = c.glow ? 0 : c.shadow * c.size * .05 * k; g.fillStyle = f; for (let i = 0; i < (c.glow ? 2 : 1); i++) g.fillText(s, x, y); g.restore(); }
    if (c.stroke2W > 0) { g.lineWidth = (c.strokeW + c.stroke2W) * 2; g.strokeStyle = c.stroke2 || '#ffffff'; g.strokeText(s, x, y); }
    if (c.strokeW > 0) { g.lineWidth = c.strokeW * 2; g.strokeStyle = c.stroke; g.strokeText(s, x, y); }
    if (!c.hollow) { g.fillStyle = f; g.fillText(s, x, y); }
    if (c.underline) { g.fillStyle = f; g.fillRect(x, y + c.size * .46, g.measureText(s).width - (c.letter || 0), c.size * .06); }
  };
  const lineX = i => c.align === 'left' ? -bw / 2 + M.pad : c.align === 'right' ? bw / 2 - M.pad - M.widths[i] : -M.widths[i] / 2;
  const y0 = -bh / 2 + M.pad + M.lh / 2, still = l === null || an === 'none';
  if (still && !c.curve) { M.lines.forEach((ln, i) => put(ln, lineX(i), y0 + i * M.lh)); return; }
  // split into units with their own x positions
  const byWord = an.startsWith('words') || an === 'karaoke', U = [];
  let gi = 0;
  M.lines.forEach((ln, i) => {
    const parts = RTL.test(ln) && !byWord ? [ln] : byWord ? ln.split(/(\s+)/).filter(Boolean) : [...(Intl.Segmenter ? new Intl.Segmenter().segment(ln) : ln)].map(x => x.segment ?? x);
    let pre = '';
    if (RTL.test(ln) && byWord) { let x = lineX(i) + M.widths[i]; for (const w of parts) { const ww = g.measureText(w).width; x -= ww; if (w.trim()) U.push({ s: w, x, y: y0 + i * M.lh, w: ww, i: gi++, line: i }); } return; }
    for (const s of parts) { const x = lineX(i) + g.measureText(pre).width; pre += s; const w = g.measureText(pre).width + lineX(i) - x; if (s.trim()) U.push({ s, x, y: y0 + i * M.lh, w, i: gi++, line: i, mid: x + w / 2 - lineX(i) }); }
  });
  const N = Math.max(1, U.length), D = c.textAnimDur || 1.2, out = c.textAnimOut && l !== null && c.dur - l < D ? (c.dur - l) : null, T = l === null ? 0 : l;
  for (const u of U) {
    let q = 1, dx = 0, dy = 0, z = 1, r = 0, a = 1, s = u.s, f = fill, bl = 0;
    if (!still) {
      const each = Math.min(.45, D * .6), t = out ?? T; q = clamp((t - u.i / N * D) / each, 0, 1);
      const e = 1 - (1 - q) ** 3;
      switch (an) {
        case 'typewriter': a = t >= u.i / N * D ? 1 : 0; break;
        case 'lettersUp': case 'wordsUp': dy = c.size * .7 * (1 - e); a = q; break;
        case 'lettersPop': case 'wordsPop': z = Math.max(.01, EASE.back(q)); a = Math.min(1, q * 3); break;
        case 'lettersFade': a = q; break;
        case 'lettersBlur': a = q; bl = 14 * (1 - e); z = 1 + .5 * (1 - e); break;
        case 'lettersSpin': r = (1 - e) * -Math.PI; z = e || .01; a = q; break;
        case 'scramble': if (q < 1) { s = GLYPHS[Math.floor(hash(u.i + Math.floor(T * 22) * 7.1) * GLYPHS.length)]; a = t > u.i / N * D * .5 ? 1 : 0; } break;
        case 'waveLoop': dy = Math.sin(TAU * (T * .8 - u.i * .09)) * c.size * .16; break;
        case 'bounceLoop': dy = -Math.abs(Math.sin(Math.PI * (T * 1.4 - u.i * .08))) * c.size * .25; break;
        case 'jitterLoop': { const k = Math.floor(T * 12); dx = (hash(u.i * 3 + k) - .5) * c.size * .07; dy = (hash(u.i * 5 + k + 9) - .5) * c.size * .07; r = (hash(u.i + k) - .5) * .16; break; }
        case 'rainbowLoop': f = `hsl(${((u.i * 18 - T * 120) % 360 + 360) % 360} 90% 62%)`; break;
        case 'karaoke': { const wd = c.words, on = wd?.[u.i] ? T >= wd[u.i][0] && T < (wd[u.i + 1]?.[0] ?? 1e9) : Math.floor(T / c.dur * N) === u.i; if (on) { f = c.hiColor || '#ffd400'; z = 1.08; } else if (c.karaokeOne) a = 0; break; }
      }
    }
    if (a <= 0) continue;
    g.save(); g.globalAlpha *= a;
    if (c.curve) { const R = M.R, sg = Math.sign(c.curve), th = (u.mid - M.widths[u.line] / 2) / R; g.translate(Math.sin(th) * R, sg * (R - Math.cos(th) * R) - sg * (M.h - c.size * 1.4) / 2); g.rotate(th * sg); } else g.translate(u.x + u.w / 2, u.y);
    g.translate(dx, dy); if (r) g.rotate(r); if (z !== 1) g.scale(z, z); if (bl > .3) g.filter = `blur(${bl * Math.hypot(g.getTransform().a, g.getTransform().b)}px)`;
    if (s !== u.s) { const mw = g.measureText(s).width; if (mw > u.w) g.scale(u.w / mw, 1); }
    put(s, -g.measureText(s).width / 2 + (c.letter || 0) / 2, 0, f);
    g.restore();
  }
  if (an === 'typewriter' && l !== null && T < D + .6 && Math.floor(T * 3) % 2 === 0) { const k = U[Math.min(U.length - 1, Math.floor(T / D * N))]; if (k) { g.fillStyle = c.color; g.fillRect(k.x + k.w + c.size * .05, k.y - c.size * .45, c.size * .07, c.size * .9); } }
}

// ================================================================== SHAPES
export const SHAPES = [['rect', 'Rectangle'], ['rounded', 'Rounded'], ['circle', 'Circle'], ['ring', 'Ring'], ['triangle', 'Triangle'], ['star', 'Star'], ['burst', 'Burst'], ['heart', 'Heart'], ['hexagon', 'Hexagon'], ['diamond', 'Diamond'],
  ['arrow', 'Arrow'], ['line', 'Line'], ['bubble', 'Speech bubble'], ['cross', 'Plus'], ['check', 'Check'], ['wave', 'Wavy line'], ['bracket', 'Brackets'], ['pie', 'Pie']];
const OPEN = new Set(['line', 'check', 'wave', 'bracket', 'ring']);
export function shapePath(g, k, w, h, c = {}) {
  const x = w / 2, y = h / 2, m = Math.min(w, h), poly = (n, r1, r2 = r1, o = -Math.PI / 2) => { const N = r2 === r1 ? n : n * 2; for (let i = 0; i < N; i++) { const r = N === n || i % 2 === 0 ? r1 : r2, a = o + i / N * TAU; g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * x * r, Math.sin(a) * y * r); } g.closePath(); };
  g.beginPath();
  switch (k) {
    case 'rounded': g.roundRect(-x, -y, w, h, m * (c.radius ?? .25) / 1); break;
    case 'circle': case 'ring': g.ellipse(0, 0, x, y, 0, -Math.PI / 2, TAU * .75); break;
    case 'triangle': g.moveTo(0, -y); g.lineTo(x, y); g.lineTo(-x, y); g.closePath(); break;
    case 'star': poly(c.points || 5, 1, c.inner ?? .45); break; case 'burst': poly(c.points || 16, 1, c.inner ?? .8); break;
    case 'hexagon': poly(6, 1, 1, 0); break; case 'diamond': poly(4, 1); break;
    case 'heart': g.moveTo(0, y); g.bezierCurveTo(-x * 1.9, -y * .1, -x * .95, -y * 1.5, 0, -y * .42); g.bezierCurveTo(x * .95, -y * 1.5, x * 1.9, -y * .1, 0, y); g.closePath(); break;
    case 'arrow': { const t = y * .42, hd = Math.min(w * .5, h * .9); g.moveTo(-x, -t); g.lineTo(x - hd, -t); g.lineTo(x - hd, -y); g.lineTo(x, 0); g.lineTo(x - hd, y); g.lineTo(x - hd, t); g.lineTo(-x, t); g.closePath(); break; }
    case 'line': g.moveTo(-x, 0); g.lineTo(x, 0); break;
    case 'bubble': { const r = m * .2, b = y * .62; g.moveTo(-x + r, -y); g.arcTo(x, -y, x, b, r); g.arcTo(x, b, -x, b, r); g.lineTo(-x * .3, b); g.lineTo(-x * .62, y); g.lineTo(-x * .6, b); g.arcTo(-x, b, -x, -y, r); g.arcTo(-x, -y, x, -y, r); g.closePath(); break; }
    case 'cross': { const t = m * .17; g.moveTo(-t, -y); for (const [a, b] of [[t, -y], [t, -t], [x, -t], [x, t], [t, t], [t, y], [-t, y], [-t, t], [-x, t], [-x, -t], [-t, -t]]) g.lineTo(a, b); g.closePath(); break; }
    case 'check': g.moveTo(-x, 0); g.lineTo(-x * .3, y); g.lineTo(x, -y); break;
    case 'wave': for (let i = 0; i <= 80; i++) g[i ? 'lineTo' : 'moveTo'](-x + w * i / 80, Math.sin(i / 80 * TAU * 4) * y); break;
    case 'bracket': { const t = Math.min(x * .5, y * .5); g.moveTo(-x + t, -y); g.lineTo(-x, -y); g.lineTo(-x, y); g.lineTo(-x + t, y); g.moveTo(x - t, -y); g.lineTo(x, -y); g.lineTo(x, y); g.lineTo(x - t, y); break; }
    case 'pie': g.moveTo(0, 0); g.ellipse(0, 0, x, y, 0, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(c.trim ?? .75, .0001, .9999)); g.closePath(); break;
    default: g.rect(-x, -y, w, h);
  }
}
export function drawShape(g, c) {
  const w = c.w * (c.sx || 1), h = c.h * (c.sy || 1), open = OPEN.has(c.shape), tr = c.shape === 'pie' ? 1 : clamp(c.trim ?? 1, 0, 1);
  let f = c.color;
  if (c.gradOn) { const a = (c.gradAng ?? 90) * Math.PI / 180, dx = Math.cos(a) * w / 2, dy = Math.sin(a) * h / 2; f = g.createLinearGradient(-dx, -dy, dx, dy); f.addColorStop(0, c.color); f.addColorStop(1, c.color2 || '#ff5fa2'); }
  shapePath(g, c.shape, w, h, c); g.lineJoin = g.lineCap = c.shape === 'bracket' ? 'square' : 'round'; if (c.shape === 'bracket') g.lineJoin = 'miter';
  if (!open && c.fillOn !== false) { g.save(); if (tr < 1) { g.beginPath(); g.rect(-w / 2, -h / 2, w * tr, h); g.clip(); shapePath(g, c.shape, w, h, c); } g.fillStyle = f; g.fill(); g.restore(); }
  const sw = open ? (c.strokeW || 12) : c.strokeW || 0;
  if (sw > 0) {
    g.lineWidth = sw; g.strokeStyle = open ? f : c.stroke || '#ffffff';
    if (tr < 1) { const L = c.shape === 'line' ? w : c.shape === 'wave' ? w * 3.2 : (w + h) * 2.2; if (tr <= 0) return; g.setLineDash([L * tr, L * 4]); }
    else if (c.dash > 0) g.setLineDash([c.dash, c.dash + sw]);
    g.stroke(); g.setLineDash([]);
  }
}

// ================================================================== MUSIC VISUALS & GENERATORS
export const VIZ = [['vinyl', 'Spinning vinyl', 'Music'], ['ecg', 'Heartbeat line', 'Music'], ['wave', 'Audio wave', 'Music'], ['bars', 'Spectrum bars', 'Music'], ['mirrorbars', 'Mirror bars', 'Music'], ['circbars', 'Circle spectrum', 'Music'], ['blob', 'Bass blob', 'Music'], ['dotsviz', 'Dot meter', 'Music'],
  ['particles', 'Floating dots', 'Music'], ['dotgrid', 'Dot grid', 'Music'], ['progress', 'Progress dot', 'Music'],
  ['snow', 'Snow', 'Particles'], ['rain', 'Rain', 'Particles'], ['confetti', 'Confetti', 'Particles'], ['bubbles', 'Bubbles', 'Particles'], ['fireflies', 'Fireflies', 'Particles'], ['embers', 'Embers', 'Particles'], ['hearts', 'Hearts', 'Particles'], ['starfield', 'Star flight', 'Particles'], ['bokeh', 'Bokeh', 'Particles'],
  ['mesh', 'Moving gradient', 'Backgrounds'], ['sunburst', 'Sunburst', 'Backgrounds'], ['synth', 'Neon grid', 'Backgrounds'], ['waves', 'Layered waves', 'Backgrounds'], ['stripes', 'Moving stripes', 'Backgrounds'], ['aurora', 'Aurora', 'Backgrounds'], ['timer', 'Timer ring', 'Backgrounds']];
export const VIZ_NAME = Object.fromEntries(VIZ);
export const AUDIO_VIZ = new Set(['wave', 'bars', 'mirrorbars', 'circbars', 'blob', 'dotsviz']);
const FULL = new Set(['particles', 'snow', 'rain', 'confetti', 'bubbles', 'fireflies', 'embers', 'hearts', 'starfield', 'bokeh', 'mesh', 'sunburst', 'synth', 'waves', 'stripes', 'aurora']);
export const vizFull = k => FULL.has(k);
export function vizSize(c, env) {
  const { W, H } = env, m = Math.min(W, H);
  if (FULL.has(c.viz)) return [W, H];
  switch (c.viz) {
    case 'vinyl': return [m * .7564, m * .7564]; case 'ecg': return [W, H * .42]; case 'wave': return [W * .9, H * .24]; case 'bars': case 'mirrorbars': return [W * .8, H * .3];
    case 'circbars': case 'blob': return [m * .85, m * .85]; case 'dotsviz': return [W * .7, H * .25]; case 'dotgrid': return [m * .088, m * .066]; case 'progress': return [W * .6, m * .035]; case 'timer': return [m * .4, m * .4];
  }
  return [100, 100];
}
const cache = new Map();
function cached(key, make) { let v = cache.get(key); if (!v) { v = make(); cache.set(key, v); if (cache.size > 24) cache.delete(cache.keys().next().value); } return v; }
export const clearVizCache = () => cache.clear();
const cyc = (r) => Math.max(1, Math.round(r * LOOP)) / LOOP; // rate that repeats every LOOP seconds
const frac = x => x - Math.floor(x);

function vinyl(c, n, img) {
  const D = n / 1.22, R = D / 2, q = n / 2, under = mk(n, n), u = under.getContext('2d');
  u.save(); u.shadowColor = 'rgba(0,0,0,.35)'; u.shadowBlur = n * .05; u.shadowOffsetY = n * .012; u.fillStyle = c.color2 || '#ffc400'; u.beginPath(); u.arc(q, q, R * 1.1, 0, 7); u.fill(); u.restore();
  const rg = u.createRadialGradient(q, q - R * .4, R * .2, q, q, R * 1.1); rg.addColorStop(0, 'rgba(255,255,255,.25)'); rg.addColorStop(1, 'rgba(0,0,0,.08)'); u.fillStyle = rg; u.beginPath(); u.arc(q, q, R * 1.1, 0, 7); u.fill();
  const disc = mk(n, n), d = disc.getContext('2d'); d.fillStyle = c.color || '#111111'; d.beginPath(); d.arc(q, q, R, 0, 7); d.fill(); d.lineWidth = Math.max(1, n / 700);
  for (let r = R * .36; r < R * .98; r += R * .022) { d.strokeStyle = `rgba(255,255,255,${.04 + .04 * Math.sin(r * .7)})`; d.beginPath(); d.arc(q, q, r, 0, 7); d.stroke(); }
  d.strokeStyle = 'rgba(255,255,255,.18)'; d.lineWidth = n / 300; for (const f of [.55, .78]) { d.beginPath(); d.arc(q, q, R * f, 0, 7); d.stroke(); }
  const L = R * .34; d.save(); d.beginPath(); d.arc(q, q, L, 0, 7); d.clip();
  if (img) { const s = Math.max(2 * L / img.width, 2 * L / img.height); d.drawImage(img, q - img.width * s / 2, q - img.height * s / 2, img.width * s, img.height * s); }
  else { const lg = d.createRadialGradient(q - L * .3, q - L * .3, 0, q, q, L); lg.addColorStop(0, '#f2f2f2'); lg.addColorStop(1, '#9a9a9a'); d.fillStyle = lg; d.fillRect(q - L, q - L, 2 * L, 2 * L); if (c.labelText) { d.fillStyle = '#111'; d.font = `700 ${L * .32}px Poppins, sans-serif`; d.textAlign = 'center'; d.textBaseline = 'middle'; d.fillText(c.labelText, q, q - L * .4, L * 1.6); } }
  d.restore(); d.strokeStyle = 'rgba(255,255,255,.55)'; d.lineWidth = n / 260; d.beginPath(); d.arc(q, q, L, 0, 7); d.stroke(); d.fillStyle = '#0b0b0b'; d.beginPath(); d.arc(q, q, R * .025, 0, 7); d.fill();
  const over = mk(n, n), o = over.getContext('2d'); o.beginPath(); o.arc(q, q, R, 0, 7); o.clip(); const cg = o.createConicGradient(-Math.PI / 4, q, q);
  for (const [p, a] of [[0, 0], [.06, .16], [.13, 0], [.5, 0], [.56, .12], [.63, 0], [1, 0]]) cg.addColorStop(p, `rgba(255,255,255,${a})`); o.fillStyle = cg; o.fillRect(0, 0, n, n);
  return { under, disc, over };
}
function ecgPath(g, x0, P, mid, A) {
  const X = f => x0 + f * P; g.lineTo(X(.12), mid); g.bezierCurveTo(X(.15), mid - A * .25, X(.2), mid - A * .25, X(.23), mid); g.lineTo(X(.3), mid); g.lineTo(X(.33), mid + A * .18); g.lineTo(X(.37), mid - A); g.lineTo(X(.41), mid + A * .75); g.lineTo(X(.44), mid);
  g.bezierCurveTo(X(.5), mid - A * .45, X(.58), mid - A * .45, X(.62), mid); g.bezierCurveTo(X(.66), mid + A * .12, X(.7), mid + A * .12, X(.74), mid); g.lineTo(X(1), mid);
}
function bands(au, n, sens = 1) { // n values 0..1, low to high
  const out = new Float32Array(n), d = au?.freq; if (!d) return out;
  for (let i = 0; i < n; i++) { const lo = Math.floor((i / n) ** 2 * d.length * .6), hi = Math.max(lo + 1, Math.floor(((i + 1) / n) ** 2 * d.length * .6)); let v = 0; for (let j = lo; j < hi; j++) v = Math.max(v, d[j]); out[i] = clamp(v * (1 + i / n * .5) * sens, 0, 1.15); }
  return out;
}
const PAL = ['#ff4d6d', '#ffd166', '#06d6a0', '#4cc9f0', '#b388ff', '#ff924c'];
// g: centred, project units. k: raster px per project unit. l: local seconds
export function drawViz(g, c, l, env, k, t) {
  const [w, h] = vizSize(c, env), x = w / 2, y = h / 2, K = c.viz, C1 = c.color || '#ffffff', C2 = c.color2 || '#ff5fa2', C3 = c.color3 || '#4cc9f0', cnt = c.count, T = l % LOOP, sp = c.speedV ?? 1;
  const au = AUDIO_VIZ.has(K) ? env.audio?.(t) : null, sens = c.sens ?? 1;
  g.fillStyle = g.strokeStyle = C1;
  const grad = () => { if (!c.gradOn) return C1; const q = g.createLinearGradient(-x, 0, x, 0); q.addColorStop(0, C1); q.addColorStop(1, C2); return q; };
  switch (K) {
    case 'vinyl': { const img = c.labelMedia ? env.img?.(c.labelMedia) : null, n = Math.min(1600, Math.max(64, Math.round(w * k / 2) * 2)), a = cached(['v', n, c.color, c.color2, c.labelMedia, !!img, c.labelText].join(), () => vinyl(c, n, img));
      g.drawImage(a.under, -x, -y, w, h); g.save(); g.rotate(T * cyc((c.rpm || 33.3) / 60) * TAU); g.drawImage(a.disc, -x, -y, w, h); g.restore(); g.drawImage(a.over, -x, -y, w, h); break; }
    case 'ecg': { const P = w / 2, off = frac(T * cyc((c.speed || 220) / P)) * P; g.save(); g.beginPath(); g.rect(-x, -y, w, h); g.clip(); g.lineWidth = c.lineW || 4; g.lineJoin = g.lineCap = 'round'; g.beginPath(); g.moveTo(-x - off, 0); for (let i = 0; i < 4; i++) ecgPath(g, -x - off + i * P, P, 0, h * .46); if (c.glow) { g.shadowColor = C1; g.shadowBlur = 24 * k; } g.stroke(); g.restore(); break; }
    case 'wave': { const d = au?.time, n = 220; g.fillStyle = grad(); g.beginPath(); for (let s = 1; s >= -1; s -= 2) for (let j = 0; j <= n; j++) { const i = s > 0 ? j : n - j; let v = 0; if (d) { const a = Math.floor(i / n * (d.length - 6)); for (let q = 0; q < 6; q++) v = Math.max(v, Math.abs(d[a + q])); } v = Math.min(1, v * 1.5 * sens) * (.25 + .75 * Math.sin(Math.PI * i / n)); g[j || s < 0 ? 'lineTo' : 'moveTo'](-x + i / n * w, -s * Math.max(1.2, v * y)); } g.closePath(); g.fill(); break; }
    case 'bars': case 'mirrorbars': case 'dotsviz': { const n = cnt || (K === 'dotsviz' ? 28 : 48), b = bands(au, n, sens), bw = w / n; g.fillStyle = grad();
      for (let i = 0; i < n; i++) { const v = b[i], X = -x + i * bw + bw * .14, W2 = bw * .72; if (K === 'dotsviz') { const rows = 10, r = Math.min(W2, h / rows * .72) / 2; for (let j = 0; j < rows; j++) { g.globalAlpha = j / rows < v ? 1 : .12; g.beginPath(); g.arc(X + W2 / 2, y - (j + .5) * h / rows, r, 0, 7); g.fill(); } } else { const H2 = Math.max(W2 * .5, v * h); g.beginPath(); g.roundRect(X, K === 'bars' ? y - H2 : -H2 / 2, W2, H2, c.round ? W2 / 2 : Math.min(W2 * .2, 6)); g.fill(); } } g.globalAlpha = 1; break; }
    case 'circbars': { const n = cnt || 90, b = bands(au, n / 2 | 0, sens), r = x * .56; g.lineCap = 'round'; g.lineWidth = TAU * r / n * .55; g.save(); g.rotate(T * cyc(.02) * TAU); for (let i = 0; i < n; i++) { const v = b[i < n / 2 ? i : n - 1 - i] || 0, a = i / n * TAU, L = Math.max(2, v * x * .42); g.strokeStyle = c.gradOn ? `hsl(${i / n * 360} 90% 62%)` : C1; g.beginPath(); g.moveTo(Math.cos(a) * r, Math.sin(a) * r); g.lineTo(Math.cos(a) * (r + L), Math.sin(a) * (r + L)); g.stroke(); } g.restore(); break; }
    case 'blob': { const b = bands(au, 24, sens), lv = (b[0] + b[1] + b[2]) / 3; for (let q = 2; q >= 0; q--) { g.globalAlpha = q ? .25 : 1; g.fillStyle = q ? C2 : C1; g.beginPath(); for (let i = 0; i <= 120; i++) { const a = i / 120 * TAU, r = x * (.52 + .14 * q * lv + .1 * lv + (.05 + .13 * lv) * wobble(3 + Math.cos(a) * 1.6 + T * .8 + q, 5) * (1 + q * .4) * Math.cos(a * 3 + q)); g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.fill(); } g.globalAlpha = 1; break; }
    case 'dotgrid': { const s = w / 4; for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { g.beginPath(); g.arc(-x + s * (i + .5), -y + s * (j + .5), Math.max(1, s * .09), 0, 7); g.fill(); } break; }
    case 'progress': { g.globalAlpha = .4; g.fillStyle = c.color2 || C1; g.beginPath(); g.roundRect(-x, -h * .1, w, h * .2, h * .1); g.fill(); g.globalAlpha = 1; const p = clamp(l / c.dur, 0, 1); g.fillStyle = C1; g.beginPath(); g.roundRect(-x, -h * .1, w * p, h * .2, h * .1); g.fill(); g.beginPath(); g.arc(-x + h / 2 + (w - h) * p, 0, h * .42, 0, 7); g.fill(); break; }
    case 'timer': { const p = clamp(l / c.dur, 0, 1), r = x * .84; g.lineWidth = x * .13; g.globalAlpha = .2; g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); g.globalAlpha = 1; g.lineCap = 'round'; g.beginPath(); g.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - p)); g.stroke(); const s = Math.max(0, Math.ceil(c.dur - l - 1e-6)); g.font = `700 ${x * .6}px Poppins, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : s, 0, x * .04); break; }
    case 'particles': { const n = cnt || 8, R = c.dotSize || 14; for (let i = 0; i < n; i++) { const f = j => hash(i * 7.3 + j); g.beginPath(); g.arc(-x + w * (.05 + f(1) * .9 + (.02 + f(3) * .05) * Math.sin(TAU * (T * cyc(.04 + f(5) * .1) + f(7)))), -y + h * (.05 + f(2) * .9 + (.02 + f(4) * .06) * Math.cos(TAU * (T * cyc(.04 + f(6) * .1) + f(8)))), R, 0, 7); g.fill(); } break; }
    case 'snow': case 'rain': case 'confetti': case 'bubbles': case 'fireflies': case 'embers': case 'hearts': case 'bokeh': {
      const n = cnt || { snow: 140, rain: 180, confetti: 110, bubbles: 40, fireflies: 45, embers: 80, hearts: 32, bokeh: 26 }[K], sz = (c.dotSize || 14) / 14, U = Math.min(w, h) / 1080;
      for (let i = 0; i < n; i++) {
        const f = j => hash(i * 13.7 + j * 3.1), z = .35 + f(1) * .65, up = K === 'bubbles' || K === 'embers' || K === 'hearts';
        const rate = cyc({ snow: .09, rain: 1.1, confetti: .2, bubbles: .08, fireflies: 0, embers: .13, hearts: .1, bokeh: 0 }[K] * sp * (.6 + z)), p = frac(f(2) + T * rate), P = K === 'fireflies' || K === 'bokeh' ? f(2) + .05 * Math.sin(TAU * (T * cyc(.05 + f(6) * .1) + f(7))) : up ? 1.1 - p * 1.2 : p * 1.2 - .1;
        const X = -x + w * (f(3) + (K === 'rain' ? .08 * P : .03 * Math.sin(TAU * (T * cyc(.12 + f(4) * .2) + f(5))))), Y = -y + h * P, r = z * sz * U;
        g.save(); g.translate(X, Y);
        if (K === 'snow') { g.globalAlpha = .35 + z * .6; g.beginPath(); g.arc(0, 0, 6.5 * r, 0, 7); g.fill(); }
        else if (K === 'rain') { g.globalAlpha = .18 + z * .35; g.lineWidth = 2.4 * r; g.rotate(-.08); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -64 * r); g.stroke(); }
        else if (K === 'confetti') { g.rotate(TAU * (T * cyc(.4 + f(6)) + f(7))); g.scale(1, Math.cos(TAU * (T * cyc(.7 + f(8)) + f(9)))); g.fillStyle = c.gradOn ? (i % 2 ? C1 : C2) : PAL[i % 6]; g.fillRect(-11 * r, -7 * r, 22 * r, 14 * r); }
        else if (K === 'bubbles') { g.globalAlpha = .7; g.lineWidth = 2.5 * U; g.beginPath(); g.arc(0, 0, 34 * r, 0, 7); g.stroke(); g.globalAlpha = .1; g.fill(); g.globalAlpha = .8; g.beginPath(); g.arc(-12 * r, -12 * r, 5 * r, 0, 7); g.fill(); }
        else if (K === 'hearts') { g.globalAlpha = Math.min(1, (1 - p) * 2); g.rotate(.25 * Math.sin(TAU * (T * cyc(.3) + f(6)))); g.fillStyle = i % 3 ? C1 : C2; shapePath(g, 'heart', 60 * r, 54 * r); g.fill(); }
        else { const tw = K === 'bokeh' ? .28 + .2 * Math.sin(TAU * (T * cyc(.1 + f(8) * .15) + f(9))) : (.5 + .5 * Math.sin(TAU * (T * cyc(.4 + f(8) * .8) + f(9)))) * (K === 'embers' ? 1 - p : 1), R = (K === 'bokeh' ? 110 : K === 'embers' ? 16 : 26) * r, cc = i % 3 ? C1 : C2; g.globalAlpha = Math.max(0, tw); if (K === 'bokeh') { g.fillStyle = cc; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill(); } else { const q = g.createRadialGradient(0, 0, 0, 0, 0, R); q.addColorStop(0, '#ffffff'); q.addColorStop(.25, cc); q.addColorStop(1, alpha(cc, 0)); g.fillStyle = q; g.fillRect(-R, -R, 2 * R, 2 * R); } }
        g.restore();
      } break; }
    case 'starfield': { const n = cnt || 260; for (let i = 0; i < n; i++) { const a = hash(i) * TAU, r = .1 + hash(i + 500), p = frac(hash(i + 900) + T * cyc(.22 * sp)), z = 1 - p, q = .12 * r / (z + .02), Q = .12 * r / (z + .05 + .02 * sp), S = w; g.globalAlpha = Math.min(1, p * 1.8); g.lineWidth = Math.max(.6, 3.4 * p * (c.dotSize || 14) / 14); g.beginPath(); g.moveTo(Math.cos(a) * Q * S, Math.sin(a) * Q * S); g.lineTo(Math.cos(a) * q * S, Math.sin(a) * q * S); g.stroke(); } g.globalAlpha = 1; break; }
    case 'mesh': case 'aurora': { g.fillStyle = K === 'mesh' ? C1 : '#050914'; g.fillRect(-x, -y, w, h); g.globalCompositeOperation = K === 'mesh' ? 'source-over' : 'lighter'; const cs = [C2, C3, C1, C2, C3]; for (let i = 0; i < 5; i++) { const q = j => TAU * (T * cyc(.03 * sp * (1 + j * .4)) + hash(i + j * 9)), X = Math.sin(q(1)) * x * .8, Y = K === 'mesh' ? Math.cos(q(2)) * y * .8 : -y * .3 + Math.cos(q(2)) * y * .3, R = Math.max(w, h) * (K === 'mesh' ? .55 : .42); g.save(); g.translate(X, Y); if (K === 'aurora') g.scale(1.6, .55); const rg = g.createRadialGradient(0, 0, 0, 0, 0, R); rg.addColorStop(0, alpha(cs[i], K === 'mesh' ? .95 : .3)); rg.addColorStop(1, alpha(cs[i], 0)); g.fillStyle = rg; g.fillRect(-R, -R, 2 * R, 2 * R); g.restore(); } g.globalCompositeOperation = 'source-over'; break; }
    case 'sunburst': { g.fillStyle = C1; g.fillRect(-x, -y, w, h); g.fillStyle = C2; const n = cnt || 14, R = Math.hypot(x, y); g.rotate(T * cyc(.02 * sp) * TAU); for (let i = 0; i < n; i++) { g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R, i / n * TAU, (i + .5) / n * TAU); g.fill(); } break; }
    case 'synth': { const sky = g.createLinearGradient(0, -y, 0, y); sky.addColorStop(0, '#0b0221'); sky.addColorStop(.55, '#3a0a5e'); sky.addColorStop(1, '#0b0221'); g.fillStyle = sky; g.fillRect(-x, -y, w, h); const hz = h * .08, R = h * .24, sg = g.createLinearGradient(0, hz - R * 1.5, 0, hz); sg.addColorStop(0, '#ffe066'); sg.addColorStop(1, C1); g.save(); g.beginPath(); g.rect(-x, -y, w, y + hz); g.clip(); g.fillStyle = sg; g.beginPath(); g.arc(0, hz - R * .35, R, 0, 7); g.fill(); g.fillStyle = '#3a0a5e'; for (let i = 0; i < 6; i++) g.fillRect(-R, hz - R * .02 - i * R * .16, 2 * R, R * (.075 - i * .01)); g.restore(); g.beginPath(); g.rect(-x, hz, w, y - hz); g.save(); g.clip(); g.fillStyle = '#12042e'; g.fill(); g.strokeStyle = C2; g.lineWidth = h / 420; g.shadowColor = C2; g.shadowBlur = 10 * k; g.beginPath(); for (let i = -20; i <= 20; i++) { g.moveTo(i * w * .02, hz); g.lineTo(i * w * .22, y); } const s = frac(T * cyc(.5 * sp)); for (let i = 0; i < 16; i++) { const Y = hz + (y - hz) / (1 + (15 - i - s) * .55) * 1.0; if (Y <= y) { g.moveTo(-x, Y); g.lineTo(x, Y); } } g.stroke(); g.restore(); break; }
    case 'waves': { g.fillStyle = C1; g.fillRect(-x, -y, w, h); for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? C3 : C2; g.globalAlpha = .35 + i * .15; g.beginPath(); g.moveTo(-x, y); for (let j = 0; j <= 80; j++) { const u = j / 80; g.lineTo(-x + u * w, y * (-.1 + i * .24) + h * .06 * Math.sin(TAU * (u * (1 + i % 2) + T * cyc(.06 * sp * (i % 2 ? 1 : -1) || .06) + i * .2)) + h * .03 * Math.sin(TAU * (u * 2.3 - T * cyc(.1 * sp)))); } g.lineTo(x, y); g.fill(); } g.globalAlpha = 1; break; }
    case 'stripes': { g.fillStyle = C1; g.fillRect(-x, -y, w, h); g.fillStyle = C2; const s = (c.dotSize || 14) * 7, R = Math.hypot(x, y); g.rotate(-Math.PI / 4); for (let X = -R - s * 2 + frac(T * cyc(.35 * sp)) * s * 2; X < R; X += s * 2) g.fillRect(X, -R, s, 2 * R); break; }
  }
}

// ------------------------------------------------------------------ FFT for export (matches the shape of the preview's analyser)
export function spectrum(pcm, off, N = 2048) { // Float32 mono -> {time, freq (0..1, N/2), level}
  const re = new Float32Array(N), im = new Float32Array(N), time = new Float32Array(N); let pk = 0;
  for (let i = 0; i < N; i++) { const v = pcm[off + i] || 0; time[i] = v; pk = Math.max(pk, Math.abs(v)); re[i] = v * (.42 - .5 * Math.cos(TAU * i / N) + .08 * Math.cos(2 * TAU * i / N)); }
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a; } }
  for (let L = 2; L <= N; L <<= 1) { const a = -TAU / L, wr = Math.cos(a), wi = Math.sin(a), H = L >> 1; for (let i = 0; i < N; i += L) { let cr = 1, ci = 0; for (let j = 0; j < H; j++) { const p = i + j, q = p + H, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr; re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti; const n = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = n; } } }
  const freq = new Float32Array(N / 2);
  for (let i = 0; i < N / 2; i++) { const db = 20 * Math.log10(Math.hypot(re[i], im[i]) / N + 1e-9); freq[i] = clamp((db + 85) / 60, 0, 1); }
  return { time, freq, level: pk };
}
