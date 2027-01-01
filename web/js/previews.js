// Panel thumbnails, drawn by a small private copy of the real engine so they show exactly what you get
import { Engine, groupCentres } from './engine.js';
import { buildIndex, layersAt } from './model.js';
import { makeClip, S } from './state.js';
import { drawShape, spectrum, drawText, textMetrics } from './draw2d.js';
let E, tx = {}, cur = null; const W = 640, H = 360, queue = [], jobs = new WeakMap(), drawn = new Set(); let raf = 0;
export function refresh() { E?.flushText(); for (const c of drawn) c.isConnected ? queue.push(c) : drawn.delete(c); pump(); }
function scene(n) {
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), s = g.createLinearGradient(0, 0, 0, H), C = n ? ['#1f2a55', '#a3486b', '#f3a25f', '#27192f', '#47274a'] : ['#7cc4e8', '#cfeaf2', '#f6e3b4', '#1f5d57', '#3b8a6b']; s.addColorStop(0, C[0]); s.addColorStop(.55, C[1]); s.addColorStop(.75, C[2]); g.fillStyle = s; g.fillRect(0, 0, W, H);
  g.fillStyle = n ? '#ffd9a0' : '#fff6d8'; g.beginPath(); g.arc(n ? 200 : 455, n ? 190 : 100, 42, 0, 7); g.fill(); for (const [i, y, a] of [[4, 235, 46], [3, 285, 34]]) { g.fillStyle = C[i]; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 6) g.lineTo(x, y - Math.sin(x * .011 + i + n * 2) * a - Math.sin(x * .037 + i) * 11); g.lineTo(W, H); g.fill(); }
  if (n) for (let i = 0; i < 40; i++) { g.fillStyle = '#fff'; g.fillRect((i * 97) % W, (i * 53) % 130, 2, 2); } else { g.fillStyle = '#d9542b'; g.fillRect(118, 200, 66, 60); g.fillStyle = '#fbeedd'; g.beginPath(); g.moveTo(106, 203); g.lineTo(151, 160); g.lineTo(196, 203); g.fill(); } return c;
}
function init() { E = new Engine(document.createElement('canvas')); E.size(192, 108); tx.a = up(scene(0)); tx.b = up(scene(1)); }
function up(pic) { const gl = E.gl, t = E.tex(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic); return { t, w: pic.width, h: pic.height }; }
const user = new Map(); // the selected clip's own picture, for filters
export function usePicture(m) { if (!E) init(); if (!m?.thumb) return 'a'; const k = 'u' + m.id; if (!tx[k] && !user.has(k)) { user.set(k, 1); const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); tx[k] = up(c); cur?.(); }; i.src = `/api/media/${m.id}/thumb`; } return tx[k] ? k : 'a'; }
export const onPicture = f => cur = f;
const pcm = Float32Array.from({ length: 4096 }, (_, i) => .4 * Math.sin(i * .02) + .25 * Math.sin(i * .11) + .12 * Math.sin(i * .5)), au = spectrum(pcm, 0);
export const pv = (type, tr, o) => makeClip(type, { trackId: tr, start: 0, dur: 5, animIn: 'none', animOut: 'none', ...o });
export function draw(cv, clips, t, o = {}) {
  if (!E) init(); const w = o.w || W, h = o.h || H; const p = { width: w, height: h, fps: 30, bg: o.bg || '#26313c', tracks: o.tracks || [{ id: 'm', kind: 'video' }, { id: 'o', kind: 'video' }, { id: 'x', kind: 'text' }], clips }, media = { ...S.media };
  for (const k in tx) media[k] = { width: tx[k].w, height: tx[k].h, type: 'image' }; const env = { W: w, H: h, fps: 30, media, main: p.tracks[0].id, source: (e, c) => tx[c.mediaId] || tx[usePicture(S.media[c.mediaId])] || tx.a, img: () => null, audio: () => au, clip: i => clips.find(c => c.id === i), lut: () => null };
  env.groups = groupCentres(p, env); const k = Math.min(1, 200 / Math.max(w, h)) * (o.big || 1); E.size(Math.round(w * k), Math.round(h * k)); E.render(p, layersAt(p, buildIndex(p), t), t, env); if (cv.width !== E.w || cv.height !== E.h) { cv.width = E.w; cv.height = E.h; } cv.getContext('2d').drawImage(E.cv, 0, 0);
}
// each card: draws once when it scrolls into view, plays while hovered
const io = new IntersectionObserver(l => { for (const e of l) if (e.isIntersecting) { io.unobserve(e.target); drawn.add(e.target); queue.push(e.target); pump(); } }, { rootMargin: '80px' });
function pump() { if (!raf && queue.length) raf = requestAnimationFrame(() => { raf = 0; const t0 = performance.now(); while (queue.length && performance.now() - t0 < 9) { const c = queue.shift(), j = jobs.get(c); if (j && c.isConnected) try { j(c, null); } catch (e) { console.warn(e.message); } } pump(); }); }
export function card(cv, fn) { // fn(canvas, seconds|null)
  jobs.set(cv, fn); io.observe(cv); const el = cv.closest('button,.card') || cv; let on = 0; const go = () => { const t0 = performance.now(), id = ++on, f = n => { if (on !== id || !cv.isConnected) return; fn(cv, (n - t0) / 1000); requestAnimationFrame(f); }; requestAnimationFrame(f); }; el.addEventListener('pointerenter', go); el.addEventListener('pointerleave', () => { on++; fn(cv, null); });
}
export function paintShape(cv, color) { const k = cv.dataset.shp, g = cv.getContext('2d'), thin = ['line', 'arrow', 'wave', 'check', 'bracket', 'ring'].includes(k); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 56, 44); g.translate(28, 22); drawShape(g, { shape: k, w: thin && k !== 'ring' ? 38 : 32, h: { line: 3, arrow: 18, wave: 10 }[k] || 32, sx: 1, sy: 1, color: color || getComputedStyle(cv).getPropertyValue('--ink2').trim() || '#566', strokeW: thin && k !== 'arrow' ? 3 : 0, stroke: getComputedStyle(cv).getPropertyValue('--ink2').trim(), trim: 1, fillOn: true }); }
export function paintText(cv, p) { const c = makeClip('text', { ...p, y: 0, x: 0 }), g = cv.getContext('2d'); cv.width = 260; cv.height = 124; const m = textMetrics(c), k = Math.min(1.1, 225 / Math.max(m.w, 10), 100 / Math.max(m.h, 10)); g.translate(130, 62); g.rotate((p.rot || 0) * Math.PI / 180); g.scale(k, k); drawText(g, c, null, {}); }
