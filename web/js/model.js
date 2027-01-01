// Pure timeline maths shared by the live preview and the export workers. No DOM, no app state.
import { FX } from './effects.js';
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const mix = (a, b, t) => a + (b - a) * t;
export const end = c => c.start + c.dur;
export const LOOP = 60; // generated visuals repeat exactly every 60 s, so long mixes render once and reuse

// ------------------------------------------------------------------ easing
const bounce = t => { const n = 7.5625, d = 2.75; return t < 1 / d ? n * t * t : t < 2 / d ? n * (t -= 1.5 / d) * t + .75 : t < 2.5 / d ? n * (t -= 2.25 / d) * t + .9375 : n * (t -= 2.625 / d) * t + .984375; };
export const EASE = {
  linear: t => t, hold: t => t >= 1 ? 1 : 0,
  easeIn: t => t * t * t, easeOut: t => 1 - (1 - t) ** 3, easeInOut: t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2,
  back: t => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
  bounce, elastic: t => t <= 0 ? 0 : t >= 1 ? 1 : 2 ** (-10 * t) * Math.sin((t * 10 - .75) * 2 * Math.PI / 3) + 1,
  expo: t => t >= 1 ? 1 : 1 - 2 ** (-10 * t),
};
export const EASE_NAMES = [['linear', 'Linear'], ['easeInOut', 'Smooth'], ['easeIn', 'Ease in'], ['easeOut', 'Ease out'], ['expo', 'Fast then slow'],
  ['back', 'Overshoot'], ['bounce', 'Bounce'], ['elastic', 'Elastic'], ['hold', 'Hold (jump)']];
export function bezier([x1, y1, x2, y2], x) {
  if (x <= 0) return 0; if (x >= 1) return 1;
  let lo = 0, hi = 1, u = x;
  for (let i = 0; i < 18; i++) { const v = 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u * u * x2 + u ** 3; if (v < x) lo = u; else hi = u; u = (lo + hi) / 2; }
  return 3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u * u * y2 + u ** 3;
}
export const ease = (e, t) => Array.isArray(e) ? bezier(e, t) : (EASE[e] || EASE.linear)(t);

// ------------------------------------------------------------------ keyframes:  clip.kf = { prop: [{t, v, e}] }
const hex = h => { h = (h || '#000').replace('#', ''); if (h.length === 3) h = [...h].map(x => x + x).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) || 0); };
export const rgb = h => hex(h).map(v => v / 255);
export const toHex = a => '#' + a.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
function mixV(a, b, t) {
  if (typeof a === 'number') return a + (b - a) * t;
  if (typeof a === 'string' && a[0] === '#') { const x = hex(a), y = hex(b), k = clamp(t, 0, 1); return toHex(x.map((v, i) => mix(v, y[i], k))); }
  return t < 1 ? a : b;
}
export function kfAt(list, t, loop) {
  const n = list.length, a = list[0], z = list[n - 1];
  if (loop && n > 1 && t > z.t) {
    const L = z.t - a.t; let u = t - a.t;
    if (loop === 'pingpong') { u %= 2 * L; if (u > L) u = 2 * L - u; } else u %= L;
    t = a.t + u;
  }
  if (t <= a.t) return a.v; if (t >= z.t) return z.v;
  let i = 0; while (t >= list[i + 1].t) i++;
  const p = list[i], q = list[i + 1];
  return mixV(p.v, q.v, ease(p.e, (t - p.t) / (q.t - p.t)));
}
export function getProp(c, k) {
  if (k.startsWith('fx.')) { const [, id, p] = k.split('.'); return c.effects?.find(f => f.id === id)?.p?.[p]; }
  const i = k.indexOf('.'); if (i > 0) return c[k.slice(0, i)]?.[k.slice(i + 1)];
  return c[k];
}
export function setProp(c, k, v) {
  if (k.startsWith('fx.')) { const [, id, p] = k.split('.'); const f = c.effects?.find(f => f.id === id); if (f) f.p[p] = v; return; }
  const i = k.indexOf('.'); if (i > 0) { const a = k.slice(0, i); (c[a] ||= {})[k.slice(i + 1)] = v; return; }
  c[k] = v;
}
// smooth deterministic noise in [-1, 1]
const h1 = n => { const s = Math.sin(n * 127.1) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
export const wobble = (t, seed) => { const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f); return mix(h1(i + seed * 57.3), h1(i + 1 + seed * 57.3), u); };
export const seedOf = id => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) % 9973; return h; };

export const hasKf = c => { if (c.kf) for (const k in c.kf) if (c.kf[k]?.length) return true; return false; };
// clip with every keyframed property evaluated at local time l
export function resolve(c, l) {
  const w = c.wiggle;
  if (!hasKf(c) && !(w && w.on)) return c;
  const r = { ...c };
  for (const k of ['adj', 'maskP', 'crop']) if (c[k]) r[k] = { ...c[k] };
  if (c.effects) r.effects = c.effects.map(f => ({ ...f, p: { ...f.p } }));
  for (const k in c.kf || {}) if (c.kf[k]?.length) setProp(r, k, kfAt(c.kf[k], l, c.kfLoop));
  if (w && w.on) {
    const s = seedOf(c.id), t = l * (w.freq ?? 2);
    r.x = (r.x || 0) + wobble(t, s) * (w.pos ?? 20); r.y = (r.y || 0) + wobble(t, s + 1) * (w.pos ?? 20);
    r.rot = (r.rot || 0) + wobble(t, s + 2) * (w.rot ?? 0); r.scale = (r.scale ?? 1) * (1 + wobble(t, s + 3) * (w.scale ?? 0) / 100);
  }
  return r;
}

// ------------------------------------------------------------------ source time (speed, ramps, loops)
export const RAMPS = {
  none: null, montage: [[0, 1], [.2, 3], [.45, 3], [.55, .5], [.8, .5], [1, 1]], hero: [[0, 3], [.35, 3], [.45, .4], [.75, .4], [.85, 3], [1, 3]],
  bullet: [[0, 2], [.4, 2], [.5, .25], [.65, .25], [.75, 2], [1, 2]], jump: [[0, .6], [.45, .6], [.5, 4], [.55, .6], [1, .6]],
  slowIn: [[0, .4], [.5, 1], [1, 2]], slowOut: [[0, 2.5], [.5, 1], [1, .35]],
};
export const RAMP_NAMES = [['none', 'Constant'], ['montage', 'Montage'], ['hero', 'Hero moment'], ['bullet', 'Bullet time'], ['jump', 'Jump cut'], ['slowIn', 'Slow → fast'], ['slowOut', 'Fast → slow']];
export function rampInt(pts, u) { // integral of speed over 0..u
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, va] = pts[i], [b, vb] = pts[i + 1];
    if (u <= a) break;
    const x = Math.min(u, b), vx = mix(va, vb, (x - a) / (b - a || 1)); s += (va + vx) / 2 * (x - a);
  }
  return s;
}
export const rampOf = c => c.ramp && !c.loop ? RAMPS[c.ramp] : null;
export const avgSpeed = c => { const r = rampOf(c); return (c.speed || 1) * (r ? rampInt(r, 1) : 1); };
let FPS = 30; export const setFps = f => { FPS = f || 30; };
export function loopLen(c, m) { // always a whole number of frames, so loops repeat exactly
  const so = c.srcOut && c.srcOut > c.srcIn ? c.srcOut : (m?.duration || 1);
  return Math.max(1, Math.round((so - c.srcIn) / (c.speed || 1) * FPS)) / FPS;
}
export function srcTimeOf(c, l, m) {
  if (c.loop && l >= 0) { const L = loopLen(c, m); l = (l + 1e-7) % L; }
  const r = rampOf(c);
  if (r) return c.srcIn + (l <= 0 ? l * r[0][1] : rampInt(r, Math.min(1, l / c.dur)) * c.dur) * (c.speed || 1);
  return c.srcIn + l * (c.speed || 1);
}
export function speedAt(c, l) {
  const r = rampOf(c); if (!r) return c.speed || 1;
  const u = clamp(l / c.dur, 0, 1); let i = 0; while (i < r.length - 2 && u > r[i + 1][0]) i++;
  return mix(r[i][1], r[i + 1][1], (u - r[i][0]) / (r[i + 1][0] - r[i][0] || 1)) * (c.speed || 1);
}

// ------------------------------------------------------------------ in / out / loop animations
export const ANIMS = [['none', 'None'], ['fade', 'Fade'], ['slideUp', 'Rise'], ['slideDown', 'Drop'], ['slideLeft', 'From right'], ['slideRight', 'From left'],
  ['pop', 'Pop'], ['stomp', 'Stomp'], ['tumble', 'Tumble'], ['wipe', 'Wipe'], ['zoomIn', 'Zoom in'], ['zoomOut', 'Zoom out'], ['spin', 'Spin'], ['flipX', 'Flip'], ['flipY', 'Fold'],
  ['bounceIn', 'Bounce'], ['elasticIn', 'Elastic'], ['swing', 'Swing'], ['blurIn', 'Blur'], ['skid', 'Skid'], ['fly', 'Fly in'], ['door', 'Door'], ['iris', 'Iris'], ['flicker', 'Flicker']];
export const MOTIONS = [['none', 'None'], ['zoomIn', 'Slow zoom in'], ['zoomOut', 'Slow zoom out'], ['panLeft', 'Pan left'], ['panRight', 'Pan right'],
  ['panUp', 'Pan up'], ['panDown', 'Pan down'], ['breathe', 'Breathe'], ['float', 'Float'], ['sway', 'Sway'], ['spinLoop', 'Spin'], ['pulse', 'Pulse'], ['wiggleLoop', 'Wiggle'], ['tilt3d', '3D tilt'], ['orbit', 'Orbit']];
export const TEXT_ANIMS = [['none', 'None'], ['typewriter', 'Typewriter'], ['lettersUp', 'Letters rise'], ['lettersPop', 'Letters pop'], ['lettersFade', 'Letters fade'], ['lettersBlur', 'Letters blur'],
  ['lettersSpin', 'Letters spin'], ['wordsUp', 'Words rise'], ['wordsPop', 'Words pop'], ['scramble', 'Decoder'], ['waveLoop', 'Wave (loops)'], ['bounceLoop', 'Bounce (loops)'], ['jitterLoop', 'Jitter (loops)'], ['rainbowLoop', 'Rainbow (loops)'], ['karaoke', 'Karaoke']];
export const isTextLoop = k => k?.endsWith('Loop') || k === 'karaoke';

const VEC = { slideUp: [0, 1], slideDown: [0, -1], slideLeft: [1, 0], slideRight: [-1, 0] };
export const A0 = () => ({ dx: 0, dy: 0, a: 1, z: 1, zx: 1, zy: 1, rot: 0, rx: 0, ry: 0, blur: 0, wipe: null, iris: null, iz: 1, ix: 0, iy: 0 });
function phase(r, k, q, sg, W, H, local) { // q: 0 = hidden, 1 = settled; sg: +1 in, -1 out
  const e = 1 - (1 - q) ** 3, v = VEC[k], n = 1 - q;
  if (v) { r.dx += sg * v[0] * W * .14 * (1 - e); r.dy += sg * v[1] * H * .14 * (1 - e); }
  if (k !== 'wipe' && k !== 'iris' && k !== 'flicker' && k !== 'bounceIn') r.a *= clamp(q * (k === 'fade' ? 1 : 1.8), 0, 1);
  switch (k) {
    case 'pop': r.z *= .5 + .5 * EASE.back(q); break;
    case 'stomp': r.z *= 1 + .9 * n * n; break;
    case 'tumble': r.z *= .7 + .3 * e; r.rot -= sg * 32 * n * n; break;
    case 'zoomIn': r.z *= .05 + .95 * e; break;
    case 'zoomOut': r.z *= 1 + 1.4 * (1 - e); break;
    case 'spin': r.rot -= sg * 360 * (1 - e); r.z *= .2 + .8 * e; break;
    case 'flipX': r.ry += sg * 95 * (1 - e); break;
    case 'flipY': r.rx += sg * 95 * (1 - e); break;
    case 'bounceIn': r.dy -= H * .6 * (1 - bounce(q)); r.a *= q > 0 ? 1 : 0; break;
    case 'elasticIn': r.z *= Math.max(.01, EASE.elastic(q)); break;
    case 'swing': r.rot += sg * 38 * n * Math.cos(q * 9); break;
    case 'blurIn': r.blur += 40 * n * n; break;
    case 'skid': r.dx -= sg * W * .5 * (1 - EASE.back(q)); r.blur += 8 * n; break;
    case 'fly': r.dy += sg * H * .7 * (1 - e); r.rx -= sg * 50 * (1 - e); break;
    case 'door': r.zx *= Math.max(.001, e); break;
    case 'wipe': r.wipe = sg > 0 ? [0, e] : [1 - e, 1]; break;
    case 'iris': r.iris = e; break;
    case 'flicker': r.a *= q >= 1 ? 1 : (h1(Math.floor(local * 18) + 3) > .2 - q ? 1 : .08); break;
  }
}
export function animAt(c, l, W, H, isMain) {
  const r = A0(), d = Math.max(.04, Math.min(c.animDur || .5, c.dur / 2)), dO = Math.max(.04, Math.min(c.animOutDur || c.animDur || .5, c.dur / 2));
  const ai = c.animIn || 'none', ao = c.animOut || 'none';
  if (ai !== 'none' && l < d) phase(r, ai, clamp(l / d, 0, 1), 1, W, H, l);
  if (ao !== 'none' && c.dur - l < dO) phase(r, ao, clamp((c.dur - l) / dO, 0, 1), -1, W, H, l);
  if (!isMain && c.fadeIn > 0) r.a *= clamp(l / c.fadeIn, 0, 1);
  if (!isMain && c.fadeOut > 0) r.a *= clamp((c.dur - l) / c.fadeOut, 0, 1);
  let mo = c.motion || 'none';
  if (mo === 'none' && c.type === 'image' && c.kenburns && c.kenburns !== 'none') mo = c.kenburns === 'in' ? 'kbIn' : 'kbOut';
  if (mo !== 'none') {
    const p = clamp(l / c.dur, 0, 1), k = c.motionAmt ?? 1, s = p * 2 - 1, T = 2 * Math.PI * l / LOOP;
    if (mo === 'zoomIn') r.iz = 1 + .2 * k * p; else if (mo === 'zoomOut') r.iz = 1 + .2 * k * (1 - p);
    else if (mo === 'kbIn') r.iz = 1 + .25 * p; else if (mo === 'kbOut') r.iz = 1.25 - .25 * p;
    else if (mo.startsWith('pan')) { r.iz = 1 + .15 * k; const m = (1 - 1 / r.iz) / 2; r.ix = mo === 'panLeft' ? m * s : mo === 'panRight' ? -m * s : 0; r.iy = mo === 'panUp' ? m * s : mo === 'panDown' ? -m * s : 0; }
    else if (mo === 'breathe') r.z *= 1 + .035 * k * (1 + Math.sin(T * 15));
    else if (mo === 'pulse') r.z *= 1 + .1 * k * Math.exp(-6 * ((l * 2) % 1));
    else if (mo === 'float') { r.dy += Math.sin(T * 15) * 14 * k; r.dx += Math.sin(T * 10) * 6 * k; }
    else if (mo === 'sway') r.rot += Math.sin(T * 20) * 6 * k;
    else if (mo === 'spinLoop') r.rot += l / LOOP * 360 * Math.max(1, Math.round(10 * k));
    else if (mo === 'wiggleLoop') { r.rot += Math.sin(T * 120) * 2.5 * k; r.dx += Math.sin(T * 97) * 4 * k; }
    else if (mo === 'tilt3d') { r.ry += Math.sin(T * 12) * 18 * k; r.rx += Math.cos(T * 9) * 10 * k; }
    else if (mo === 'orbit') { r.dx += Math.cos(T * 12) * 60 * k; r.dy += Math.sin(T * 12) * 60 * k; }
  }
  return r;
}
// motions that repeat every LOOP seconds vs. ones tied to the clip's length
const MO_ONCE = new Set(['zoomIn', 'zoomOut', 'panLeft', 'panRight', 'panUp', 'panDown']);

// ------------------------------------------------------------------ transitions (any picture track)
export function transWindow(B, list, F) {
  if (!B.transIn) return null;
  const A = list[list.indexOf(B) - 1];
  if (!A || Math.round(end(A) * F) !== Math.round(B.start * F)) return null;
  const T = Math.round(B.transIn.dur * F);
  const a = Math.min(Math.floor(T / 2), Math.floor(Math.round(A.dur * F) / 2)), b = Math.min(T - Math.floor(T / 2), Math.floor(Math.round(B.dur * F) / 2));
  return a + b < 2 ? null : { A, B, s: B.start - a / F, e: B.start + b / F, type: B.transIn.type };
}

// ------------------------------------------------------------------ per-project index (cached by the caller, rebuilt on change)
export function buildIndex(p) {
  const by = {};
  for (const t of p.tracks) by[t.id] = [];
  for (const c of p.clips) by[c.trackId]?.push(c);
  const trans = {};
  for (const t of p.tracks) { by[t.id].sort((a, b) => a.start - b.start); trans[t.id] = t.kind === 'audio' ? [] : by[t.id].map(c => transWindow(c, by[t.id], p.fps)).filter(Boolean); }
  let dur = 0; for (const c of p.clips) dur = Math.max(dur, end(c));
  return { by, trans, dur, main: p.tracks[0].id };
}
export function clipAt(list, t) { // binary search
  let lo = 0, hi = list.length - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1, c = list[m]; if (t < c.start - 1e-7) hi = m - 1; else if (t >= end(c) - 1e-7) lo = m + 1; else return c; }
  return null;
}
// what is on screen at t, bottom to top:  {c} or {trans, p}
export function layersAt(p, ix, t) {
  const out = [];
  for (const tr of p.tracks) {
    if (tr.kind === 'audio' || tr.hidden) continue;
    const w = ix.trans[tr.id].find(w => t >= w.s - 1e-7 && t < w.e - 1e-7);
    if (w) out.push({ w, tr }); else { const c = clipAt(ix.by[tr.id], t); if (c) out.push({ c, tr }); }
  }
  return out;
}

// is this clip's picture constant / periodic / unique over [a,b) (local seconds)? -> string key describing the phase
export const ALWAYS_MOVING = new Set(['karaoke']);
export function phaseKey(c, a, b, m, audio) {
  const parts = [], d = Math.max(.04, Math.min(c.animDur || .5, c.dur / 2)), dO = Math.max(.04, Math.min(c.animOutDur || c.animDur || .5, c.dur / 2)), eps = 1e-6;
  const fr = Math.round(a * FPS), LF = LOOP * FPS, uniq = () => parts.push('u' + fr), per = () => parts.push('L' + fr % LF);
  if (c.animIn && c.animIn !== 'none' && a < d - eps) uniq();
  if (c.animOut && c.animOut !== 'none' && b > c.dur - dO + eps) uniq();
  if ((c.fadeIn > 0 && a < c.fadeIn) || (c.fadeOut > 0 && b > c.dur - c.fadeOut + eps)) uniq();
  if (c.textAnim && c.textAnim !== 'none') { if (isTextLoop(c.textAnim) && c.textAnim !== 'karaoke') per(); else if (c.textAnim === 'karaoke' || a < (c.textAnimDur || 1.2) + .7) uniq(); }
  if (c.counter?.on) uniq();
  if (c.kf) for (const k in c.kf) { const l = c.kf[k]; if (l?.length > 1 && (c.kfLoop || (a < l[l.length - 1].t && b > l[0].t))) uniq(); else if (l?.length > 1) parts.push(a >= l[l.length - 1].t ? 'z' : 'a'); }
  if (c.wiggle?.on || rampOf(c) || c.parent) uniq();
  const mo = c.motion && c.motion !== 'none' ? c.motion : (c.type === 'image' && c.kenburns && c.kenburns !== 'none' ? 'zoomIn' : 'none');
  if (mo !== 'none') MO_ONCE.has(mo) ? uniq() : per();
  if (c.effects?.some(f => f.on !== false && FX[f.type]?.timed)) per();
  if (c.type === 'video') parts.push('v' + (c.loop ? fr % Math.round(loopLen(c, m) * FPS) : fr));
  if (c.type === 'viz') { if (audio.has(c.viz)) uniq(); else if (c.viz === 'progress' || c.viz === 'timer') uniq(); else per(); }
  return parts.join(',');
}
