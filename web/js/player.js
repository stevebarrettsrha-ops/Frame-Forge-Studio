// Live preview: clock, media players and audio. All drawing is done by engine.js.
import { S, P, emit, on, IX, GROUPS, envBase, clip, mediaOf, duration, clamp, fps, api, touch } from './state.js';
import { Engine } from './engine.js';
import { layersAt, clipAt, srcTimeOf, speedAt, end, kfAt } from './model.js';
import { spectrum, clearVizCache } from './draw2d.js';

let cv, E, raf = 0, last = 0, stallT = 0, fontV = 0;
const slots = new Map(), imgs = new Map(), luts = new Map();

export function initPreview(canvas) {
  cv = canvas; E = new Engine(cv); resize();
  on('change', () => { resize(); requestRender(); }); on('media', requestRender);
  document.fonts.addEventListener?.('loadingdone', () => { fontV++; E.flushText(); clearVizCache(); requestRender(); });
}
export function resize() {
  const p = P(); if (!p || !E) return;
  const shown = Math.round(Math.max(cv.clientWidth, cv.clientHeight, 320) * (devicePixelRatio || 1)), lim = { full: 4096, half: 960, quarter: 480 }[S.quality] || Math.min(1920, shown) * (S.playing ? ease_ : 1), s = Math.min(1, lim / Math.max(p.width, p.height));
  const w = Math.max(2, Math.round(p.width * s)), h = Math.max(2, Math.round(p.height * s));
  if (E.w !== w || E.h !== h) { E.size(w, h); if (last) frame(); }
  emit('canvasResized');
}
// slow computers: play at a lower resolution rather than dropping frames, and go sharp again on pause
let ease_ = 1, slow = 0;
function pace(dt) { if (S.quality && S.quality !== 'auto') return; slow = slow * .9 + dt * .1; if (slow > .045 && ease_ > .55) { ease_ = Math.max(.55, ease_ - .15); slow = .02; resize(); } }
export const requestRender = () => { if (!raf) raf = requestAnimationFrame(tick); };

function tick(now) {
  raf = 0;
  if (S.playing) {
    const dt = last ? Math.min(.25, (now - last) / 1000) : 0; last = now;
    if (!stalled(now)) { S.time += dt * (S.rate || 1); if (dt) pace(dt); }
    const d = duration(), r = S.range;
    if (r && S.time >= r[1]) S.time = r[0]; else if (S.time >= d) { if (S.loopPlay && d > 0) S.time = 0; else { S.time = d; pause(); } }
    emit('time');
  }
  frame();
  if (S.playing) requestRender();
}
function frame() { sync(); draw(); }
// hold the clock while a video is still loading, instead of skipping ahead and flashing
function stalled(now) {
  let bad = false;
  for (const o of slots.values()) if (o.active && o.kind === 'video' && o.el.readyState < 3 && !o.el.ended && !o.dead) bad = true;
  if (!bad) { stallT = 0; return false; }
  stallT ||= now; return now - stallT < 4000;
}
export function play() { if (S.playing) return; if (S.time >= duration() - .01) S.time = 0; S.playing = true; last = 0; audioCtx(); emit('play', true); requestRender(); }
export function pause() { if (!S.playing) return; S.playing = false; last = 1; for (const o of slots.values()) { o.el.pause(); o.alt?.pause(); } emit('play', false); resize(); requestRender(); }
export const toggle = () => S.playing ? pause() : play();
export function seek(t) { S.time = clamp(t, 0, Math.max(duration(), 0)); emit('time'); requestRender(); }

// ------------------------------------------------------------------ media players
const urlOf = m => `/api/media/${m.id}/play?v=${m.proxy ? 1 : 0}`;
const usable = m => m && !(m.needsProxy && !m.proxy) && (m.status === 'ready' || !String(m.name).includes('(reversed)'));
// back-to-back pieces of the same file share one player, so a cut never has to load anything
function slotId(c) {
  const list = IX().by[c.trackId] || []; let i = list.indexOf(c), k = c;
  while (i > 0) {
    const a = list[i - 1]; if (k.transIn || a.loop || k.loop || a.mediaId !== k.mediaId || a.ramp || k.ramp || a.speed !== k.speed || Math.abs(end(a) - k.start) > 1e-3 || Math.abs(a.srcIn + a.dur * (a.speed || 1) - k.srcIn) > .05) break; k = a; i--;
  }
  return k.id;
}
function mkEl(kind, m, o) {
  const el = document.createElement(kind); el.preload = 'auto'; el.playsInline = true; el.src = urlOf(m);
  el.addEventListener('seeked', () => { o.fresh = true; if (el._want != null) { const w = el._want; el._want = null; if (Math.abs(el.currentTime - w) > .012) el.currentTime = w; } requestRender(); });
  el.addEventListener('loadeddata', () => { o.fresh = true; requestRender(); }); el.addEventListener('error', () => { o.dead = true; });
  if (el.requestVideoFrameCallback) { const f = () => { if (o.el === el) { o.fresh = true; if (!S.playing) requestRender(); } el.requestVideoFrameCallback(f); }; el.requestVideoFrameCallback(f); }
  return el;
}
const seekEl = (el, t) => { if (el.seeking) el._want = t; else el.currentTime = t; };
function slot(c, m) {
  const id = slotId(c), key = m.id + (m.proxy ? 'p' : '') + (m.rev || ''); let o = slots.get(id);
  if (o && o.key !== key) { drop(o); slots.delete(id); o = null; }
  if (!o) { o = { key, kind: c.type, m, fresh: false, tex: null }; o.el = mkEl(c.type, m, o); slots.set(id, o); }
  o.seen = performance.now(); return o;
}
function drop(o) { for (const el of [o.el, o.alt]) if (el) { el.pause(); el.removeAttribute('src'); el.load(); } if (o.tex) E.gl.deleteTexture(o.tex.t); }

export function gainOf(c, t) {
  const l = t - c.start; let g = c.kf?.volume?.length ? kfAt(c.kf.volume, l, c.kfLoop) : c.volume;
  if (c.afadeIn > 0 && l < c.afadeIn) g *= clamp(l / c.afadeIn, 0, 1);
  if (c.afadeOut > 0 && l > c.dur - c.afadeOut) g *= clamp((c.dur - l) / c.afadeOut, 0, 1);
  const w = IX().trans[c.trackId]?.find(w => (w.A === c || w.B === c) && t >= w.s && t < w.e);
  if (w) { const p = (t - w.s) / (w.e - w.s); g *= w.A === c ? 1 - p : p; }
  return Math.max(0, g);
}
function sync() {
  const t = S.time, p = P(), ix = IX(), want = new Map();
  for (const o of slots.values()) o.active = false;
  for (const tr of p.tracks) {
    const list = ix.by[tr.id], c = clipAt(list, t), w = ix.trans[tr.id].find(w => t >= w.s && t < w.e), act = w ? [w.A, w.B] : c ? [c] : [];
    for (const k of act) want.set(k, true);
    const j = list.findIndex(k => k.start > t); // warm up what comes next
    if (j >= 0 && list[j].start - t < 3 && !want.has(list[j])) want.set(list[j], false);
  }
  const doneIds = new Set(), solo = p.tracks.some(x => x.solo);
  for (const [c, act] of want) {
    if (c.type !== 'video' && c.type !== 'audio') { if (c.type === 'image') image(c.mediaId); continue; }
    const m = mediaOf(c); if (!usable(m)) continue;
    const sid = slotId(c); if (!act && doneIds.has(sid)) continue; doneIds.add(sid);
    const o = slot(c, m), el = o.el, l = act ? t - c.start : 0, tr = p.tracks.find(x => x.id === c.trackId), lim = Math.max(0, (m.duration || 1) - .04);
    const st = clamp(srcTimeOf(c, l, m), 0, lim), rate = clamp(speedAt(c, l) * (S.rate || 1), .0625, 16);
    o.active = act; const g = act && !tr.muted && (!solo || tr.solo) ? gainOf(c, t) : 0; route(o, c, g);
    if (S.playing && act) {
      if (c.loop) { // second player waits at the loop start, then takes over without a gap
        const L = (c.srcOut || m.duration) - c.srcIn, left = c.srcIn + L - st;
        if (L > .8 && left < .8 && o.kind === 'video') { o.alt ||= mkEl('video', m, o); if (!o.primed) { o.alt.pause(); seekEl(o.alt, c.srcIn); o.primed = true; } }
        if (o.primed && st - c.srcIn < .5) { const a = o.el; o.el = o.alt; o.alt = a; a.pause(); o.primed = false; o.nodes = null; o.fresh = true; route(o, c, g); }
      }
      const e2 = o.el, d = st - e2.currentTime;
      if (Math.abs(d) > (o.kind === 'video' ? .3 : .22) && !e2.seeking) seekEl(e2, st);
      const r = Math.abs(d) > .05 && Math.abs(d) <= .3 ? rate * (1 + clamp(d * .5, -.06, .06)) : rate; if (Math.abs(e2.playbackRate - r) > .002) e2.playbackRate = r;
      if (e2.paused) e2.play().catch(() => { });
    } else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - st) > .5 / fps()) seekEl(el, st); }
  }
  const now = performance.now();
  for (const [id, o] of slots) if (now - o.seen > 100) { if (!o.el.paused) o.el.pause(); if (now - o.seen > 20000 || slots.size > 16) { drop(o); slots.delete(id); } }
}

// ------------------------------------------------------------------ audio graph (volume above 100 %, tone, live analysis)
let ac = null, an = null, buf = null;
function audioCtx() { if (!ac) { try { ac = new AudioContext(); an = ac.createAnalyser(); an.fftSize = 2048; an.connect(ac.destination); buf = new Float32Array(2048); } catch (e) { } } if (ac?.state === 'suspended') ac.resume(); return ac; }
function route(o, c, g) {
  const el = o.el;
  if (!ac) { el.volume = Math.min(1, g); el.muted = g <= .001; return; }
  if (!el._n) { try { const s = ac.createMediaElementSource(el), gn = ac.createGain(), lo = ac.createBiquadFilter(), hi = ac.createBiquadFilter(); lo.type = 'lowshelf'; lo.frequency.value = 160; hi.type = 'highshelf'; hi.frequency.value = 5000; s.connect(lo).connect(hi).connect(gn).connect(an); el._n = { gn, lo, hi }; el.volume = 1; el.muted = false; } catch (e) { return; } }
  const n = el._n, v = clamp(g, 0, 4); if (Math.abs(n.gn.gain.value - v) > .002) n.gn.gain.setTargetAtTime(v, ac.currentTime, .012);
  n.lo.gain.value = c.bass || 0; n.hi.gain.value = c.treble || 0; const pp = !(c.voice === 'chipmunk' || c.voice === 'deep'); if (el.preservesPitch !== pp) el.preservesPitch = pp;
}
let au = { t: -1 }, pcmAt = new Map();
function audioNow(t) {
  if (au.t === t) return au.v; let v;
  if (S.playing && ac?.state === 'running') { an.getFloatTimeDomainData(buf); v = spectrum(buf, 0); }
  else { // paused: look up the real sound at this moment
    let sum = null; for (const c of P().clips) { if ((c.type !== 'audio' && c.type !== 'video') || t < c.start || t >= end(c) || !c.volume) continue; const m = mediaOf(c); if (!m?.hasAudio) continue; const st = srcTimeOf(c, t - c.start, m).toFixed(2), k = m.id + st, x = pcmAt.get(k); if (!x) { pcmAt.set(k, 1); if (pcmAt.size > 400) pcmAt.clear(); fetch(`/api/media/${m.id}/pcm?t=${st}`).then(r => r.arrayBuffer()).then(b => { pcmAt.set(k, new Float32Array(b)); au.t = -1; requestRender(); }).catch(() => { }); } else if (x.length) { sum ||= new Float32Array(2048); for (let i = 0; i < 2048; i++) sum[i] += (x[i] || 0) * c.volume; } }
    v = sum ? spectrum(sum, 0) : null;
  }
  au = { t, v }; return v;
}

// ------------------------------------------------------------------ pictures handed to the engine
export function image(id) {
  const m = S.media[id]; if (!m) return null; const key = id + (m.proxy ? 'p' : ''); let o = imgs.get(key);
  if (!o) { o = {}; imgs.set(key, o); fetch(urlOf(m)).then(r => r.ok ? r.blob() : Promise.reject()).then(b => createImageBitmap(b, { imageOrientation: 'from-image' })).then(b => { o.b = b; clearVizCache(); requestRender(); }).catch(() => setTimeout(() => imgs.delete(key), 2500)); }
  return o.b || null;
}
const poster = new Map();
function posterOf(m) { let o = poster.get(m.id); if (!o && m.thumb) { o = {}; poster.set(m.id, o); const i = new Image(); i.onload = () => { o.i = i; requestRender(); }; i.src = `/api/media/${m.id}/thumb`; } return o?.i; }
function upload(o, pic, w, h, mip) {
  const gl = E.gl; o.tex ||= { t: E.tex() }; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, o.tex.t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if (mip) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
  o.tex.w = w; o.tex.h = h;
}
function source(E_, c) {
  const m = mediaOf(c); if (!m) return null;
  if (c.type === 'image') { const b = image(m.id); if (!b) return null; const o = imgs.get(m.id + (m.proxy ? 'p' : '')); if (!o.tex) upload(o, b, b.width, b.height, true); return o.tex; }
  const o = slots.get(slotId(c)); if (!o) return null; const el = o.el;
  // only ever replace the picture with a finished frame; otherwise the previous one stays up
  if (o.fresh && el.readyState >= 2 && !el.seeking && el.videoWidth) { upload(o, el, el.videoWidth, el.videoHeight, el.videoWidth * .6 > m.width * (c.scale || 1) * E.w / P().width); o.fresh = false; o.got = true; }
  if (!o.tex && !o.got) { const i = posterOf(m); if (i) upload(o, i, i.width, i.height); }
  return o.tex;
}
export function lut(id) { let o = luts.get(id); if (!o) { o = {}; luts.set(id, o); fetch('/luts/' + encodeURIComponent(id)).then(r => r.text()).then(t => { o.v = parseCube(t); requestRender(); }).catch(() => { }); } return o.v; }
export function parseCube(t) { let n = 0; const d = []; for (const ln of t.split(/\r?\n/)) { const m = ln.match(/LUT_3D_SIZE\s+(\d+)/); if (m) n = +m[1]; else if (/^\s*[-\d.]/.test(ln)) { const v = ln.trim().split(/\s+/).map(Number); if (v.length >= 3) d.push(v[0], v[1], v[2]); } } if (!n || d.length < n ** 3 * 3) throw new Error('Not a 3D .cube file'); return { n, data: Uint8Array.from(d.slice(0, n ** 3 * 3), v => clamp(Math.round(v * 255), 0, 255)) }; }

export function previewEnv() { return { ...envBase(), groups: GROUPS(), img: image, source, lut, audio: audioNow, fontV }; }
function draw() {
  const p = P(); if (!p || !E) return; const t = Math.min(S.time, Math.max(0, duration() - .5 / fps()));
  let ls = layersAt(p, IX(), t); if (S.soloClip) ls = ls.filter(L => L.c?.id === S.soloClip);
  const env = previewEnv();
  if (S.compare && S.selected.size) { env.clip = clip; ls = ls.map(L => L.c && S.selected.has(L.c.id) ? { ...L, c: { ...L.c, adj: null, effects: null, curves: null, wheels: null, lut: null } } : L); }
  try { E.render(p, ls, t, env); } catch (e) { if (S._err !== e.message) { S._err = e.message; console.error(e); } }
  emit('drawn');
}
export const engine = () => E;
export function snapshot() { const p = P(); E.size(p.width, p.height); frame(); const u = cv.toDataURL('image/png'); resize(); frame(); return u; } // always full size
// one element drawn on its own small canvas (panel thumbnails use a private engine)
export const slotCount = () => slots.size;
