// Shared state, history, helpers and API
import { buildIndex, loopLen as loopLenM, srcTimeOf, avgSpeed, setFps, clamp as clampM, end as endM } from './model.js';
import { baseSize, groupCentres } from './engine.js';
export const MAX_SECONDS = 12 * 3600;

export const S = {
  project: null,
  media: {},
  selected: new Set(),
  time: 0,
  playing: false,
  zoom: 60,          // timeline px per second
  quality: 'auto',
  magnetic: true,
  snap: true,
  dirty: false,
  info: null,
  clipboard: null,
  selectedCut: null, // clip id whose transIn is being edited
};

// ---------- events
const listeners = {};
export function on(ev, fn) { (listeners[ev] ||= []).push(fn); }
export function emit(ev, data) { (listeners[ev] || []).forEach(f => f(data)); }

// ---------- api
async function req(method, url, body) {
  const opt = { method, headers: {} };
  if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(url, opt);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
export const api = {
  get: u => req('GET', u), post: (u, b) => req('POST', u, b ?? {}), put: (u, b) => req('PUT', u, b), del: u => req('DELETE', u),
};

// ---------- utils
export const uid = (p = 'c') => p + Math.random().toString(36).slice(2, 9);
export const clamp = clampM;
export const fps = () => S.project?.fps || 30;
export const q = t => Math.round(t * fps()) / fps();
export const end = endM;

export function fmt(t, frames = false) {
  t = Math.max(0, t || 0);
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = Math.floor(t) % 60;
  const pad = n => String(n).padStart(2, '0');
  let out = h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  if (frames) out += '.' + pad(Math.floor((t % 1) * 100));
  return out;
}
export function parseTime(str) {
  const p = String(str).trim().split(':').map(Number);
  if (p.some(isNaN)) return null;
  return p.reduce((a, v) => a * 60 + v, 0);
}
export function toast(msg, ms = 2600) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------- project model
export const ADJ = { exposure: 0, brightness: 1, contrast: 1, highlights: 0, shadows: 0, whites: 0, blacks: 0, saturation: 1, vibrance: 0, temp: 0, tint: 0, hue: 0, clarity: 0, sharpen: 0, fade: 0, blur: 0, vignette: 0, sepia: 0, gray: 0, invert: 0 };
export const TEXT_DEFAULT = {
  text: 'Your text here', font: 'Poppins', size: 96, color: '#ffffff', bold: true, italic: false, align: 'center',
  stroke: '#000000', strokeW: 0, shadow: 0, bgOn: false, bg: '#000000', bgOpacity: 0.6, lineH: 1.2, letter: 0,
  animIn: 'none', animOut: 'none', animDur: 0.5,
};

export function newProject(name = 'My video', w = 1920, h = 1080) {
  return {
    version: 1, name, width: w, height: h, fps: 30, bg: '#000000',
    tracks: [
      { id: 'main', kind: 'video', name: 'Main' },
      { id: uid('t'), kind: 'text', name: 'Text' },
      { id: uid('t'), kind: 'audio', name: 'Music' },
    ],
    clips: [], markers: [],
  };
}

export function makeClip(type, props = {}) {
  const c = {
    id: uid(), type, trackId: null, start: 0, dur: 5, srcIn: 0, srcOut: null, speed: 1, loop: false,
    volume: 1, fadeIn: 0, fadeOut: 0, afadeIn: 0, afadeOut: 0, fit: 'contain', scale: 1, x: 0, y: 0, rot: 0,
    opacity: 1, flipH: false, flipV: false, kenburns: 'none', transIn: null, color: '#000000', chroma: null,
    adj: { ...ADJ }, filter: 'none', name: '',
  };
  if (type === 'text') Object.assign(c, structuredClone(TEXT_DEFAULT));
  if (type === 'shape') Object.assign(c, { shape: 'rect', w: 400, h: 400, color: '#5b5bf0', strokeW: 0, stroke: '#ffffff', trim: 1 });
  return Object.assign(c, props);
}

export const P = () => S.project;
export const track = id => S.project.tracks.find(t => t.id === id);
export const clip = id => S.project.clips.find(c => c.id === id);
// cached lookups, rebuilt only when the project changes
let ix = null, ixP = null, grp = null;
on('change', () => { ix = grp = null; });
export function IX() { if (!ix || ixP !== S.project) { ixP = S.project; setFps(S.project.fps); ix = buildIndex(S.project); grp = null; } return ix; }
export const touch = () => { ix = grp = null; };
export const clipsOn = tid => S.project.clips.filter(c => c.trackId === tid).sort((a, b) => a.start - b.start);
export const envBase = () => ({ W: S.project.width, H: S.project.height, fps: S.project.fps, media: S.media, main: S.project.tracks[0].id, mblur: S.project.mblur, clip });
export const GROUPS = () => { IX(); return grp ||= groupCentres(S.project, envBase()); };
export const sizeOf = c => baseSize(c, envBase(), null);
export const mainTrack = () => S.project.tracks[0];
export const isMain = c => c.trackId === S.project.tracks[0].id;
export const selClips = () => [...S.selected].map(clip).filter(Boolean);
export const mediaOf = c => c && c.mediaId ? S.media[c.mediaId] : null;

export function kindFor(type) { return type === 'audio' ? 'audio' : type === 'text' ? 'text' : 'video'; }

export function duration() {
  return IX().dur;
}

export function srcSpanMax(c) {
  const m = mediaOf(c);
  if (!m || !(c.type === 'video' || c.type === 'audio') || c.loop) return Infinity;
  return Math.max(1 / fps(), (m.duration - c.srcIn) / avgSpeed(c));
}
export const loopLen = c => { IX(); return loopLenM(c, mediaOf(c)); };
export const srcTime = (c, t) => { IX(); return srcTimeOf(c, t - c.start, mediaOf(c)); };

// ---------- history
let hist = [], hi = -1, saveTimer = null;
export function resetHistory() { hist = [JSON.stringify(S.project)]; hi = 0; }
export function commit(opts = {}) {
  if (S.magnetic && !opts.noCompact) compactMain();
  normalize(); touch();
  const snap = JSON.stringify(S.project);
  if (snap === hist[hi]) { emit('change'); return; }
  hist = hist.slice(0, hi + 1); hist.push(snap); if (hist.length > 150) hist.shift(); hi = hist.length - 1;
  scheduleSave(); emit('change');
}
export function undo() {
  if (hi <= 0) return;
  hi--; S.project = JSON.parse(hist[hi]); cleanSel(); scheduleSave(); emit('change'); toast('Undo');
}
export function redo() {
  if (hi >= hist.length - 1) return;
  hi++; S.project = JSON.parse(hist[hi]); cleanSel(); scheduleSave(); emit('change'); toast('Redo');
}
function cleanSel() { for (const id of [...S.selected]) if (!clip(id)) S.selected.delete(id); }

export function scheduleSave() {
  S.dirty = true; emit('saving', 'pending');
  clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 1200);
}
export async function saveNow() {
  clearTimeout(saveTimer);
  try {
    await api.put('/api/projects/' + encodeURIComponent(S.project.name), S.project);
    localStorage.setItem('ff_last', S.project.name);
    S.dirty = false; emit('saving', 'saved');
  } catch (e) { emit('saving', 'error'); }
}

export function compactMain() {
  const list = clipsOn(mainTrack().id);
  let t = 0;
  for (const c of list) { c.start = t; t = q(t + c.dur); }
}

function normalize() {
  for (const c of S.project.clips) {
    c.start = Math.max(0, q(c.start));
    c.dur = Math.max(1 / fps(), q(c.dur));
    if (end(c) > MAX_SECONDS) c.dur = Math.max(1 / fps(), MAX_SECONDS - c.start);
  }
}

// Place a clip on a track without overlap: returns a track id (may create a new track)
export function findFreeTrack(c, preferId) {
  const kind = kindFor(c.type);
  const fits = tid => clipsOn(tid).every(o => o.id === c.id || end(o) <= c.start + 1e-6 || o.start >= end(c) - 1e-6);
  const pref = preferId && track(preferId);
  if (pref && pref.kind === kind && fits(pref.id)) return pref.id;
  for (const t of S.project.tracks) {
    if (t.kind !== kind || t.cap || t.locked || (kind === 'video' && t === mainTrack() && !(pref && pref.id === t.id))) continue;
    if (fits(t.id)) return t.id;
  }
  return addTrack(kind).id;
}
export function addTrack(kind) {
  const names = { video: 'Layer', text: 'Text', audio: 'Audio' };
  const n = S.project.tracks.filter(t => t.kind === kind).length + 1;
  const t = { id: uid('t'), kind, name: `${names[kind]} ${n}` };
  const tr = S.project.tracks;
  if (kind === 'video') {
    // new picture layers go above other picture layers but below text
    let i = tr.length;
    while (i > 1 && tr[i - 1].kind !== 'video') i--;
    tr.splice(i, 0, t);
  } else tr.push(t);
  return t;
}

// bring projects made with older versions up to date
export function migrate(p) {
  p.markers ||= []; p.version = 2;
  for (const t of p.tracks) if (t.name === 'Captions') t.cap = true;
  for (const c of p.clips) {
    c.adj = { ...ADJ, ...c.adj };
    if (c.type === 'viz' && ['ecg'].includes(c.viz) === false && typeof c.speed !== 'number') c.speed = 1;
    if (c.fx && c.fx !== 'none') { const m = { shake: ['shake', { amt: 40, sp: 5, rotv: 0 }], grain: ['grain', { amt: .35, size: 1.4 }], vhs: ['vhs', { amt: .4, noise: .4 }], flash: ['strobe', { rate: 1.5, amt: .5, c1: '#ffffff' }], rgbsplit: ['rgbsplit', { amt: 6, ang: 0 }] }[c.fx]; if (m) (c.effects ||= []).push({ id: uid('e'), type: m[0], on: true, timed: m[0] !== 'rgbsplit', p: m[1] }); delete c.fx; }
    if (c.chroma?.on) { (c.effects ||= []).unshift({ id: uid('e'), type: 'chroma', on: true, p: { c1: c.chroma.color || '#00ff00', sim: (c.chroma.sim ?? .3) + .1, soft: .1, spill: .6 } }); c.chroma = null; }
    if (c.type === 'viz' && c.viz === 'ecg' && c.speed === 1) c.speed = 220;
  }
  return p;
}
