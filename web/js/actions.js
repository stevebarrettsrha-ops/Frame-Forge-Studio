// Editing actions shared by panels, timeline and shortcuts
import { S, P, api, commit, uid, q, end, clip, clipsOn, mainTrack, isMain, makeClip, kindFor, findFreeTrack, addTrack,
  track, selClips, mediaOf, srcSpanMax, toast, emit, MAX_SECONDS, ADJ, duration, fps, sizeOf, IX, touch, srcTime } from './state.js';
import { kfAt, getProp, setProp, resolve, avgSpeed, srcTimeOf, end as endOf } from './model.js';
import { FX } from './effects.js';
import { VIZ_NAME } from './draw2d.js';

const groupOf = id => { const c = clip(id); return c?.groupId ? P().clips.filter(o => o.groupId === c.groupId).map(o => o.id) : [id]; };
export function select(ids, add = false) {
  if (!add) S.selected.clear();
  for (const id of [].concat(ids)) for (const g of groupOf(id)) S.selected.add(g);
  S.selectedCut = null;
  emit('select');
}
export function selectOnly(id) { S.selected.clear(); S.selected.add(id); S.selectedCut = null; emit('select'); }
export function toggleSelect(id) {
  const ids = groupOf(id), on = S.selected.has(id);
  for (const g of ids) on ? S.selected.delete(g) : S.selected.add(g);
  emit('select');
}
export function groupSel() {
  const sel = selClips();
  if (sel.length < 2) return toast('Shift-click two or more things to group them');
  const gid = uid('g');
  for (const c of sel) c.groupId = gid;
  commit({ noCompact: true }); toast(`Grouped ${sel.length} items. They now move together`);
}
export function ungroupSel() {
  const sel = selClips(); let n = 0;
  for (const c of sel) if (c.groupId) { delete c.groupId; n++; }
  if (n) { commit({ noCompact: true }); toast('Ungrouped'); }
}
// apply an element animation to the selection (any clip type except audio)
export function applyAnim(kind, mode = 'both', dur) {
  const sel = selClips().filter(c => c.type !== 'audio');
  if (!sel.length) return toast('Select a video, photo, text or group first');
  for (const c of sel) {
    if (mode !== 'out') c.animIn = kind;
    if (mode !== 'in') c.animOut = kind;
    if (dur) c.animDur = dur;
  }
  commit({ noCompact: true });
}
export function clearSel() { S.selected.clear(); S.selectedCut = null; emit('select'); }

export function addMediaClip(mediaId, opts = {}) {
  const m = S.media[mediaId];
  if (!m) return null;
  const type = m.type;
  const c = makeClip(type, { mediaId, name: m.name });
  if (type === 'image') c.dur = opts.dur || 5;
  else c.dur = Math.min(m.duration || 5, MAX_SECONDS);
  if (type === 'audio') c.volume = 1;
  c.dur = q(c.dur);
  const kind = kindFor(type);
  let tid = opts.trackId && track(opts.trackId)?.kind === kind ? opts.trackId : null;
  if (!tid && opts.layer && kind === 'video' && clipsOn(mainTrack().id).some(o => S.time >= o.start && S.time < end(o))) { tid = P().tracks.find(t => t.kind === 'video' && t !== mainTrack())?.id || addTrack('video').id; c.scale = .5; }
  if (!tid) tid = kind === 'video' ? mainTrack().id : P().tracks.find(t => t.kind === kind)?.id;
  const main = tid === mainTrack().id;
  if (opts.time !== undefined) c.start = q(Math.max(0, opts.time));
  else if (main) c.start = q(clipsOn(tid).reduce((a, o) => Math.max(a, end(o)), 0));
  else c.start = q(S.time);
  if (main && S.magnetic && opts.time !== undefined) {
    // insert at the cut nearest to the drop point
    const list = clipsOn(tid);
    let at = 0;
    for (const o of list) if (o.start + o.dur / 2 < opts.time) at = end(o);
    c.start = at - 0.0001;
  }
  c.trackId = tid;
  P().clips.push(c);
  if (!(main && S.magnetic)) c.trackId = findFreeTrack(c, tid);
  if (end(c) > MAX_SECONDS) c.dur = MAX_SECONDS - c.start;
  commit();
  select(c.id);
  return c;
}

export function addText(preset = {}) {
  let tid = P().tracks.find(t => t.kind === 'text' && !t.cap)?.id;
  const c = makeClip('text', { start: q(S.time), dur: 5, ...structuredClone(preset), name: preset.name || 'Text' });
  c.trackId = tid || null;
  c.trackId = findFreeTrack(c, tid);
  P().clips.push(c);
  commit(); select(c.id);
  return c;
}

// ---------------------------------------------------------------- generic element insertion
export function addElement(type, props = {}, opts = {}) {
  const c = makeClip(type, { start: q(S.time), dur: 5, ...structuredClone(props) }), kind = kindFor(type);
  if (c.start + c.dur > duration() && S.time < duration() - 1 && opts.fill) c.dur = duration() - c.start; if (opts.fill && duration() > S.time + 1) c.dur = q(duration() - S.time);
  const tid = P().tracks.find(t => t.kind === kind && t !== mainTrack())?.id; c.trackId = tid || null; P().clips.push(c); touch(); c.trackId = null; c.trackId = findFreeTrack(c, tid); commit({ noCompact: true }); select(c.id); return c;
}
export const addShape = (shape, props = {}) => { const u = Math.min(P().width, P().height) * .35; return addElement('shape', { shape, w: ['line', 'arrow', 'wave'].includes(shape) ? u * 1.4 : u, h: { line: 10, arrow: u * .5, wave: u * .15 }[shape] || u, name: 'Shape', ...props }); };
export function addViz(viz, props = {}) {
  const p = P(), b = { vinyl: { color: '#111111', color2: '#ffc400', rpm: 33.3 }, ecg: { color: '#ffffff', lineW: 5, speed: 220 }, bars: { y: p.height * .25 }, dotgrid: { x: -p.width * .44, y: p.height * .4 }, progress: { y: p.height * .44, color2: '#ffffff' }, mesh: { color: '#4b3bd6', color2: '#ff5f8f', color3: '#35c9ff' }, aurora: { color2: '#2bff9e', color3: '#7a5cff', color: '#2bd4ff' }, sunburst: { color: '#ffc857', color2: '#ffb01f' }, synth: { color: '#ff3d81', color2: '#4df3ff' }, waves: { color: '#0f2f57', color2: '#1d6fb8', color3: '#35b6e6' }, stripes: { color: '#ffd23f', color2: '#1d1d1f' }, embers: { color: '#ff8a2a', color2: '#ffd166' }, fireflies: { color: '#ffe66d', color2: '#a8ff78' }, hearts: { color: '#ff4d6d', color2: '#ff9eb5' } }[viz] || {};
  return addElement('viz', { viz, name: VIZ_NAME[viz], color: '#ffffff', ...b, ...props }, { fill: true });
}
export const addAdjust = () => { const c = addElement('adjust', { name: 'Adjustment layer' }, { fill: true }); toast('Color and effects on this layer change everything beneath it'); return c; };
export function addEffect(type, props) {
  let sel = selClips().filter(c => c.type !== 'audio'); if (!sel.length) { const c = IX().by[mainTrack().id].find(c => S.time >= c.start && S.time < end(c)); if (!c) return toast('Select a clip first'); select(c.id); sel = [c]; }
  const p = {}; for (const d of FX[type].params) p[d.k] = d.def; for (const c of sel) (c.effects ||= []).push({ id: uid('e'), type, on: true, p: { ...p, ...props } }); commit({ noCompact: true }); emit('openTab', 'effects');
}
export function copyStyle() { const c = selClips()[0]; if (!c) return; S.style = structuredClone(c); toast('Style copied. Select other clips and press Ctrl+Shift+V'); }
export function pasteStyle() {
  const s = S.style, sel = selClips(); if (!s) return toast('Copy a style first (Ctrl+Shift+C)'); const any = ['adj', 'filter', 'wheels', 'curves', 'lut', 'lutMix', 'effects', 'blend', 'opacity', 'mask', 'maskP', 'maskR', 'animIn', 'animOut', 'animDur', 'motion', 'wiggle', 'mblur'], tx = ['font', 'size', 'color', 'color2', 'gradOn', 'gradAng', 'bold', 'italic', 'align', 'stroke', 'strokeW', 'stroke2', 'stroke2W', 'shadow', 'shadowC', 'glow', 'bgOn', 'bg', 'bgOpacity', 'bgR', 'lineH', 'letter', 'upper', 'textAnim', 'textAnimDur', 'hiColor'], au = ['volume', 'voice', 'bass', 'treble', 'denoise', 'normalize', 'afadeIn', 'afadeOut'];
  for (const c of sel) { for (const k of [...any, ...(c.type === 'text' && s.type === 'text' ? tx : []), ...(s.type === c.type && (c.type === 'audio' || c.type === 'video') ? au : [])]) if (s[k] !== undefined) c[k] = structuredClone(s[k]); for (const e of c.effects || []) e.id = uid('e'); } commit({ noCompact: true }); toast('Style pasted');
}
export function alignSel(how) {
  const sel = selClips().filter(c => c.type !== 'audio'), W = P().width, H = P().height; if (!sel.length) return; const one = sel.length === 1, B = sel.map(c => { const [w, h] = sizeOf(c), s = c.scale ?? 1; return { c, w: w * s, h: h * s, x: c.x, y: c.y }; });
  const L = one ? -W / 2 : Math.min(...B.map(b => b.x - b.w / 2)), R = one ? W / 2 : Math.max(...B.map(b => b.x + b.w / 2)), T = one ? -H / 2 : Math.min(...B.map(b => b.y - b.h / 2)), Bt = one ? H / 2 : Math.max(...B.map(b => b.y + b.h / 2));
  if (how === 'dh' || how === 'dv') { const a = how === 'dh' ? 'x' : 'y'; B.sort((p, q) => p[a] - q[a]); const n = B.length - 1; B.forEach((b, i) => b.c[a] = Math.round(B[0][a] + (B[n][a] - B[0][a]) * i / Math.max(1, n))); }
  else for (const b of B) { if (how === 'l') b.c.x = L + b.w / 2; if (how === 'r') b.c.x = R - b.w / 2; if (how === 'c') b.c.x = (L + R) / 2; if (how === 't') b.c.y = T + b.h / 2; if (how === 'b') b.c.y = Bt - b.h / 2; if (how === 'm') b.c.y = (T + Bt) / 2; } commit({ noCompact: true });
}

// ---------------------------------------------------------------- keyframes
export const localT = c => q(clampT(S.time - c.start, 0, c.dur)); const clampT = (v, a, b) => Math.max(a, Math.min(b, v));
export function setKey(c, k, v, t = localT(c)) { const l = ((c.kf ||= {})[k] ||= []), i = l.findIndex(x => Math.abs(x.t - t) < .5 / fps()); if (i >= 0) l[i].v = v; else { l.push({ t, v, e: 'easeInOut' }); l.sort((a, b) => a.t - b.t); } }
export function writeProp(c, k, v) { c.kf?.[k]?.length ? setKey(c, k, v) : setProp(c, k, v); }
export function toggleKey(cs, k) {
  for (const c of cs) { const t = localT(c), l = c.kf?.[k], i = l ? l.findIndex(x => Math.abs(x.t - t) < .5 / fps()) : -1; if (i >= 0) { const v = l[i].v; l.splice(i, 1); if (!l.length) { delete c.kf[k]; setProp(c, k, v); } } else setKey(c, k, getProp(resolve(c, t), k) ?? 0, t); } commit({ noCompact: true });
}
export function stepKey(c, dir) { const ts = [...new Set(Object.values(c.kf || {}).flat().map(k => +(c.start + k.t).toFixed(4)))].sort((a, b) => a - b); return dir > 0 ? ts.find(t => t > S.time + .001) : ts.reverse().find(t => t < S.time - .001); }

// ---------------------------------------------------------------- parent / matte
export function setParent(c, pid) { if (!pid) { delete c.parent; delete c.parentRest; } else { let a = clip(pid); for (let i = 0; a && i < 20; i++) { if (a.id === c.id) return toast('That would make a loop'); a = clip(a.parent); } const p = clip(pid), r = resolve(p, clampT(S.time - p.start, 0, p.dur)); c.parent = pid; c.parentRest = { x: r.x, y: r.y, rot: r.rot || 0, scale: r.scale ?? 1 }; } commit({ noCompact: true }); }

// ---------------------------------------------------------------- smart cutting
async function pcm(m, r = 8000, a = 0, d = 1800) { const x = await fetch(`/api/media/${m.id}/pcm?t=${a}&d=${d}&r=${r}`); if (!x.ok) throw new Error('Could not read the sound'); return new Float32Array(await x.arrayBuffer()); }
export async function findBeats(c) {
  const m = mediaOf(c), R = 11025, d = await pcm(m, R, c.srcIn, Math.min(1800, c.dur * (c.speed || 1))), H = 256, n = Math.floor(d.length / H), e = new Float32Array(n); let lp = 0; for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < H; j++) { lp += (d[i * H + j] - lp) * .12; s += lp * lp; } e[i] = Math.log1p(s * 100); }
  const f = e.map((v, i) => Math.max(0, v - (e[i - 1] || 0) * .5 - (e[i - 2] || 0) * .5)), fps_ = R / H; let best = [0, 0]; for (let bpm = 70; bpm < 180; bpm += .5) { const L = 60 / bpm * fps_; let s = 0; for (let i = 0; i + 4 * L < n; i++) s += f[i] * (f[Math.round(i + L)] + .6 * f[Math.round(i + 2 * L)] + .4 * f[Math.round(i + 4 * L)]); s *= 1 - Math.abs(Math.log2(bpm / 118)) * .25; if (s > best[0]) best = [s, bpm]; }
  const L = 60 / best[1] * fps_, out = []; let ph = [0, 0]; for (let o = 0; o < L; o++) { let s = 0; for (let i = o; i < Math.min(n, L * 32); i += L) s += f[Math.round(i)] || 0; if (s > ph[0]) ph = [s, o]; } let x = ph[1]; while (x < n) { let b = x, v = -1; for (let i = Math.round(x - L * .12); i <= x + L * .12; i++) if ((f[i] || 0) > v) { v = f[i]; b = i; } x = v > .05 ? x * .5 + b * .5 : x; out.push(x / fps_); x += L; }
  return { bpm: best[1], times: out.map(t => q(c.start + t / (c.speed || 1))).filter(t => t < end(c)) };
}
export async function beatMarkers(c, every = 1) { toast('Listening for the beat'); const b = await findBeats(c); P().markers = (P().markers || []).filter(m => !m.beat); b.times.forEach((t, i) => { if (i % every === 0) P().markers.push({ id: uid('m'), t, beat: true }); }); commit({ noCompact: true }); toast(`${Math.round(b.bpm)} BPM. Markers added on every ${every > 1 ? every + ' beats' : 'beat'}; clips snap to them`); return b; }
export async function cutToBeat(every = 4) { // retime the main track so every cut lands on a beat
  const a = selClips().find(c => c.type === 'audio') || P().clips.find(c => c.type === 'audio'); if (!a) return toast('Add some music first'); const b = await beatMarkers(a, every), ts = P().markers.filter(m => m.beat).map(m => m.t), l = clipsOn(mainTrack().id); if (l.length < 2) return; let t = 0, i = 0;
  for (const c of l) { while (i < ts.length && ts[i] <= t + .15) i++; const n = ts[i]; if (n === undefined) break; const mx = Math.min(srcSpanMax(c), 1e9); let j = i; while (ts[j] !== undefined && ts[j] - t > mx) j--; const e = ts[Math.max(i, j)]; if (e - t <= mx + 1e-3) c.dur = q(e - t); c.start = t; t = q(t + c.dur); } commit(); toast(`Cut to the beat at ${Math.round(b.bpm)} BPM`);
}
function keepRanges(c, keep) { // replace c by the kept [a,b] source ranges, back to back
  const out = []; let t = c.start; const ripple = clipsOn(c.trackId).filter(o => o.start >= end(c) - 1e-6), was = end(c); for (const [a, b] of keep) { const k = structuredClone(c); k.id = uid(); k.srcIn = a; k.start = q(t); k.dur = q((b - a) / (c.speed || 1)); if (k.dur < 2 / fps()) continue; k.transIn = out.length ? null : c.transIn; t = k.start + k.dur; out.push(k); }
  if (!out.length) return 0; P().clips.splice(P().clips.indexOf(c), 1, ...out); for (const o of ripple) o.start = q(o.start - (was - t)); return out.length;
}
export async function cutSilence(c, db = -38, minGap = .45) {
  const m = mediaOf(c); if (!m?.hasAudio || c.loop) return toast('Pick a clip with speech in it'); toast('Looking for pauses'); const R = 8000, a0 = c.srcIn, d = await pcm(m, R, a0, c.dur * (c.speed || 1)), W = 160, th = 10 ** (db / 20), talk = []; for (let i = 0; i * W < d.length; i++) { let s = 0; for (let j = 0; j < W; j++) s += (d[i * W + j] || 0) ** 2; talk.push(Math.sqrt(s / W) > th); }
  const dt = W / R, pad = .1, r = []; let st = -1, last = -9; talk.forEach((v, i) => { const t = i * dt; if (v) { if (st < 0) st = t; else if (t - last > minGap) { r.push([st, last]); st = t; } last = t; } }); if (st >= 0) r.push([st, last]); const L = d.length / R, keep = r.filter(x => x[1] - x[0] > .08).map(([a, b]) => [a0 + Math.max(0, a - pad), a0 + Math.min(L, b + pad)]); const was = c.dur, n = keepRanges(c, keep); if (!n) return toast('No speech found'); S.selected.clear(); commit(); emit('select'); toast(`Removed ${(was - keep.reduce((s, [a, b]) => s + b - a, 0) / (c.speed || 1)).toFixed(1)} s of pauses (${n} pieces)`, 4500);
}
export async function splitScenes(c) { const m = mediaOf(c); if (c.type !== 'video') return; toast('Looking for scene changes'); const l = await api.get(`/api/media/${m.id}/scenes?a=${c.srcIn}&b=${c.srcIn + c.dur * (c.speed || 1)}`); if (!l.length) return toast('No scene changes found'); const e = c.srcIn + c.dur * (c.speed || 1), pts = [c.srcIn, ...l.filter(t => t > c.srcIn + .2 && t < e - .2), e]; keepRanges(c, pts.slice(0, -1).map((a, i) => [a, pts[i + 1]])); S.selected.clear(); commit(); emit('select'); toast(`Split into ${pts.length - 1} scenes`); }

// ---------------------------------------------------------------- captions
export const CAP_STYLES = {
  clean: ['Clean', { font: 'Poppins', size: 54, color: '#ffffff', bgOn: true, bg: '#000000', bgOpacity: .6, bgLines: true, textAnim: 'none' }], pop: ['Word highlight', { font: 'Montserrat', size: 72, color: '#ffffff', strokeW: 7, stroke: '#000000', upper: true, textAnim: 'karaoke', hiColor: '#ffd400' }], one: ['One word', { font: 'Anton', size: 120, color: '#ffffff', strokeW: 8, stroke: '#000000', upper: true, textAnim: 'karaoke', karaokeOne: false, hiColor: '#ffffff' }, 1],
  green: ['Highlight green', { font: 'Archivo Black', size: 68, color: '#ffffff', strokeW: 6, stroke: '#000000', textAnim: 'karaoke', hiColor: '#3dff7f' }], cinema: ['Film subtitle', { font: 'Poppins', bold: false, size: 46, color: '#fff7d6', shadow: 1, textAnim: 'none' }], type: ['Typewriter', { font: 'Special Elite', bold: false, size: 56, color: '#ffffff', shadow: 1, textAnim: 'typewriter' }],
};
export function capTrack() { let t = P().tracks.find(t => t.cap); if (!t) { t = addTrack('text'); t.name = 'Captions'; t.cap = true; } return t; }
export function addCaptions(lines, style = 'pop') { // lines: [{a,b,text,words:[[a,b]..]}] in timeline seconds
  const t = capTrack(), [, st] = CAP_STYLES[style], k = Math.min(P().width, P().height) / 1080, y = P().height * (P().height > P().width ? .2 : .36), gid = uid('cap'); P().clips = P().clips.filter(c => c.trackId !== t.id);
  for (let i = 0; i < lines.length; i++) { const L = lines[i], b = Math.min(L.b, lines[i + 1]?.a ?? 1e9), start = q(L.a), dur = q(Math.max(.1, b - start)); P().clips.push(makeClip('text', { ...structuredClone(st), size: Math.round(st.size * k), strokeW: (st.strokeW || 0) * k, wrap: P().width * .84, text: L.text, start, dur, y, animIn: 'none', animOut: 'none', trackId: t.id, name: 'Caption', cap: true, words: L.words?.map(w => [w[0] - start, w[1] - start]) })); }
  commit({ noCompact: true }); toast(`${lines.length} captions added`);
}
export function styleCaptions(style) { const t = P().tracks.find(t => t.cap); if (!t) return toast('Make captions first'); const [, st] = CAP_STYLES[style], k = Math.min(P().width, P().height) / 1080, base = { gradOn: false, shadow: 0, strokeW: 0, bgOn: false, bgLines: false, upper: false, bold: true, karaokeOne: false }; for (const c of clipsOn(t.id)) Object.assign(c, base, structuredClone(st), { size: Math.round(st.size * k), strokeW: (st.strokeW || 0) * k }); commit({ noCompact: true }); }
export async function autoCaptions(c, o, onMsg) {
  const m = mediaOf(c), sp = c.speed || 1, { id } = await api.post('/api/captions', { id: m.id, a: c.srcIn, b: c.srcIn + c.dur * sp, model: o.model, lang: o.lang });
  for (; ;) { await new Promise(r => setTimeout(r, 900)); const s = await api.get('/api/captions/' + id); if (s.status === 'error') throw new Error(s.error); if (s.status === 'working') { onMsg(s.message + (s.progress ? ` ${s.progress}%` : '')); continue; } const W = s.words.map(w => ({ a: c.start + w.s / sp, b: c.start + w.e / sp, w: w.w.trim() })), mx = o.words || 4, L = []; let cur = null; for (const w of W) { if (!cur || cur.n >= mx || w.a - cur.b > .7 || /[.!?]$/.test(cur.text)) { cur = { a: w.a, b: w.b, text: w.w, n: 1, words: [[w.a, w.b]] }; L.push(cur); } else { cur.text += ' ' + w.w; cur.b = w.b; cur.n++; cur.words.push([w.a, w.b]); } } if (!L.length) throw new Error('No speech was recognised.'); addCaptions(L, o.style); return; }
}
const srtT = s => { const m = s.trim().match(/(?:(\d+):)?(\d+):(\d+)[.,](\d+)/); return m ? (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + +('0.' + m[4]) : 0; };
export function importSrt(t) { const L = t.replace(/\r/g, '').split(/\n\s*\n/).map(b => { const l = b.split('\n'), i = l.findIndex(x => x.includes('-->')); if (i < 0) return null; const [a, z] = l[i].split('-->'); return { a: srtT(a), b: srtT(z), text: l.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').trim() }; }).filter(x => x?.text); L.length ? addCaptions(L, 'clean') : toast('No captions found in that file'); }
export function exportSrt() { const t = P().tracks.find(t => t.cap), l = t ? clipsOn(t.id) : []; if (!l.length) return toast('There are no captions yet'); const f = s => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x.toFixed(3).padStart(6, '0').replace('.', ',')}`; }; save(new Blob([l.map((c, i) => `${i + 1}\n${f(c.start)} --> ${f(end(c))}\n${c.text}\n`).join('\n')], { type: 'text/plain' }), P().name + '.srt'); }
export function save(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

export function addColor(color) {
  const c = makeClip('color', { color, dur: 5, name: 'Color' });
  const main = mainTrack().id;
  c.trackId = main;
  c.start = q(clipsOn(main).reduce((a, o) => Math.max(a, end(o)), 0));
  if (!S.magnetic) { c.start = q(S.time); c.trackId = findFreeTrack(c, main); }
  P().clips.push(c); commit(); select(c.id);
}

export function splitAt(t = S.time) {
  let targets = selClips().filter(c => c.start < t && end(c) > t);
  if (!targets.length) targets = P().clips.filter(c => !track(c.trackId)?.locked && c.start < t && end(c) > t && c.trackId === mainTrack().id);
  const F = fps();
  const tt = Math.round(t * F) / F;
  let n = 0;
  const newIds = [];
  for (const c of targets) {
    if (!(tt > c.start + 0.5 / F && tt < end(c) - 0.5 / F)) continue;
    const b = structuredClone(c);
    b.id = uid();
    const left = tt - c.start;
    b.start = tt; b.dur = c.dur - left;
    if ((c.type === 'video' || c.type === 'audio') && !c.loop) { b.srcIn = srcTime(c, tt); if (c.ramp && c.ramp !== 'none') { const v = avgSpeed(c); c.ramp = b.ramp = 'none'; c.speed = b.speed = v; b.srcIn = c.srcIn + left * v; } }
    for (const k in c.kf || {}) { const l = c.kf[k]; if (!l?.length) continue; const v = kfAt(l, left), pe = [...l].reverse().find(x => x.t <= left)?.e || 'easeInOut'; c.kf[k] = [...l.filter(x => x.t < left - 1e-4), { t: left, v, e: pe }]; b.kf[k] = [{ t: 0, v, e: pe }, ...l.filter(x => x.t > left + 1e-4).map(x => ({ ...x, t: x.t - left }))]; }
    if (c.words) { b.words = c.words.filter(w => w[0] >= left).map(w => [w[0] - left, w[1] - left]); }
    b.transIn = null; c.fadeOut = 0; c.afadeOut = 0; b.fadeIn = 0; b.afadeIn = 0; b.animIn = 'none'; c.animOut = 'none'; if (b.type === 'text' && !b.textAnim?.endsWith('Loop')) b.textAnim = 'none';
    c.dur = left;
    P().clips.push(b); newIds.push(b.id); n++;
  }
  if (n) { commit(); toast('Split'); } else toast('Move the playhead over a clip to split it');
}

export function deleteSel(ripple = false) {
  const sel = selClips().filter(c => !track(c.trackId)?.locked);
  if (!sel.length) return;
  for (const c of sel) {
    const i = P().clips.indexOf(c);
    P().clips.splice(i, 1);
    if (ripple && !isMain(c)) {
      for (const o of clipsOn(c.trackId)) if (o.start >= end(c) - 1e-6) o.start -= c.dur;
    }
  }
  S.selected.clear(); commit(); emit('select');
}

export function duplicateSel() {
  const sel = selClips(); if (!sel.length) return;
  const ids = [], gmap = {};
  for (const c of sel) {
    const b = structuredClone(c); b.id = uid(); b.start = end(c); b.transIn = null;
    if (c.groupId) b.groupId = gmap[c.groupId] ||= uid('g');
    if (isMain(c) && S.magnetic) {
      // insert right after the original
      for (const o of clipsOn(c.trackId)) if (o.start >= end(c) - 1e-6) o.start += c.dur;
      P().clips.push(b);
    } else { P().clips.push(b); b.trackId = findFreeTrack(b, c.trackId); }
    ids.push(b.id);
  }
  commit(); select(ids);
}

export function copySel() { const s = selClips(); if (s.length) { S.clipboard = structuredClone(s); toast(`Copied ${s.length} clip${s.length > 1 ? 's' : ''}`); } }
export function paste() {
  if (!S.clipboard) return;
  const base = Math.min(...S.clipboard.map(c => c.start));
  const ids = [], gmap = {};
  for (const src of S.clipboard) {
    const b = structuredClone(src); b.id = uid(); b.start = q(S.time + (src.start - base)); b.transIn = null;
    if (src.groupId) b.groupId = gmap[src.groupId] ||= uid('g');
    if (!track(b.trackId)) b.trackId = null;
    P().clips.push(b);
    if (!(b.trackId === mainTrack().id && S.magnetic)) b.trackId = findFreeTrack(b, b.trackId);
    ids.push(b.id);
  }
  commit(); select(ids);
}

export function update(c, props, doCommit = true) {
  Object.assign(c, props);
  if (doCommit) commit(); else emit('change');
}

export function detachAudio(c) {
  const m = mediaOf(c);
  if (!m?.hasAudio) return toast('This clip has no sound');
  const a = makeClip('audio', { mediaId: c.mediaId, name: m.name + ' (audio)', start: c.start, dur: c.dur, srcIn: c.srcIn,
    srcOut: c.srcOut, speed: c.speed, loop: c.loop, volume: c.volume, afadeIn: c.afadeIn, afadeOut: c.afadeOut });
  a.trackId = findFreeTrack(a, P().tracks.find(t => t.kind === 'audio')?.id);
  P().clips.push(a);
  c.volume = 0;
  commit(); toast('Audio moved to its own track');
}

export async function freezeFrame(c) {
  const m = mediaOf(c);
  if (!m || c.type !== 'video') return;
  const t = Math.max(0, Math.min(m.duration - 0.05, c.srcIn + (S.time - c.start) * c.speed));
  toast('Grabbing frame...');
  try {
    const nm = await api.post(`/api/media/${m.id}/frame`, { t });
    S.media[nm.id] = nm; emit('media');
    // wait for it to be usable then insert
    const img = makeClip('image', { mediaId: nm.id, name: nm.name, dur: 3, start: q(S.time) });
    if (isMain(c) && S.time > c.start && S.time < end(c)) {
      select(c.id); splitAt(S.time);
      for (const o of clipsOn(c.trackId)) if (o.start >= S.time - 1e-6) o.start += 3;
      img.trackId = c.trackId;
    } else img.trackId = findFreeTrack(img, c.trackId);
    Object.assign(img, { effects: structuredClone(c.effects), wheels: structuredClone(c.wheels), curves: structuredClone(c.curves), lut: c.lut, crop: structuredClone(c.crop), fit: c.fit, scale: c.scale, x: c.x, y: c.y, rot: c.rot, adj: structuredClone(c.adj) });
    P().clips.push(img); commit(); select(img.id);
  } catch (e) { toast(e.message); }
}

// transitions
const prevOf = c => { const l = clipsOn(c.trackId), p = l[l.indexOf(c) - 1]; return p && Math.abs(end(p) - c.start) < 1e-3 ? p : null; };
export function cutTarget() {
  // the chosen cut, then the selected clip's cut, then the main-track cut nearest the playhead
  if (S.selectedCut && clip(S.selectedCut)) return clip(S.selectedCut);
  const sel = selClips().find(c => c.type !== 'audio' && prevOf(c)); if (sel) return sel;
  let best = null, bd = Infinity;
  for (const c of clipsOn(mainTrack().id)) if (prevOf(c)) { const d = Math.abs(c.start - S.time); if (d < bd) { bd = d; best = c; } }
  return best;
}
export { prevOf };
export function applyTransition(type, dur, all = false) {
  if (all) { let n = 0; for (const t of P().tracks) if (t.kind === 'video') for (const c of clipsOn(t.id)) if (prevOf(c)) { c.transIn = type ? { type: type === 'random' ? RANDOM[Math.floor(Math.random() * RANDOM.length)] : type, dur } : null; n++; } commit(); toast(type ? `Added to ${n} cut${n === 1 ? '' : 's'}` : 'Transitions removed'); return; }
  const c = cutTarget(); if (!c) return toast('Put two clips next to each other first');
  c.transIn = type ? { type, dur } : null; S.selectedCut = c.id; commit(); emit('select');
  if (type) emit('previewCut', c);
}
const RANDOM = ['fade', 'whipleft', 'zoomin', 'circleopen', 'slideleft', 'cube', 'glitchtr', 'ink', 'hexes', 'leaktr', 'liquid', 'spinzoom', 'wipeup', 'radial', 'page'];

export const FILTERS = {
  none: ['Original', {}], vivid: ['Vivid', { vibrance: .5, saturation: 1.15, contrast: 1.1 }], warm: ['Warm', { temp: .55, highlights: -.1 }], cool: ['Cool', { temp: -.55 }], golden: ['Golden hour', { temp: .8, tint: .1, saturation: 1.15, exposure: .1, shadows: .15 }],
  cinematic: ['Cinematic', { contrast: 1.14, saturation: .88, vignette: .35, shadows: -.1 }, { lift: [-.05, .01, .07], gamma: [0, 0, 0], gain: [.08, .01, -.07] }], teal: ['Teal & orange', { saturation: 1.1 }, { lift: [-.1, .02, .12], gamma: [0, 0, 0], gain: [.14, .02, -.14] }], blockbuster: ['Blockbuster', { contrast: 1.3, saturation: .9, clarity: .4, vignette: .4 }, { lift: [-.06, 0, .08], gamma: [.02, 0, -.02], gain: [.1, 0, -.1] }],
  matte: ['Matte', { fade: .8, contrast: .95, saturation: .85 }], faded: ['Faded', { fade: 1, saturation: .7, exposure: .08 }], vintage: ['Vintage', { sepia: .3, fade: .6, saturation: .85, vignette: .4 }], retro: ['Retro 70s', { temp: .5, tint: .15, fade: .7, saturation: 1.1 }, { lift: [.06, .02, -.04], gamma: [0, 0, 0], gain: [.05, 0, -.1] }], polaroid: ['Instant photo', { exposure: .15, fade: .5, contrast: .95, temp: .2 }, { lift: [0, .03, .06], gamma: [0, 0, 0], gain: [.03, 0, -.04] }],
  bw: ['B & W', { gray: 1, contrast: 1.12 }], noir: ['Noir', { gray: 1, contrast: 1.45, vignette: .6, exposure: -.1 }], silver: ['Silver', { gray: 1, fade: .5, clarity: .5 }], sepia: ['Sepia', { sepia: .85 }], dramatic: ['Dramatic', { contrast: 1.35, clarity: .7, saturation: .85, vignette: .45 }],
  moody: ['Moody', { exposure: -.25, saturation: .75, temp: -.25, contrast: 1.12, fade: .3 }], forest: ['Forest', { saturation: .9, tint: -.35, shadows: -.1, contrast: 1.08 }], rose: ['Rose', { tint: .4, temp: .15, exposure: .08, fade: .25 }], night: ['Moonlight', { exposure: -.4, temp: -.8, saturation: .6, contrast: 1.15 }], crisp: ['Crisp', { clarity: .5, sharpen: .5, contrast: 1.08, vibrance: .25 }], soft: ['Soft glow', { clarity: -.6, exposure: .12, highlights: -.2, fade: .2 }], neg: ['Negative', { invert: 1 }],
};
export function applyFilter(key) {
  const sel = selClips().filter(c => ['video', 'image', 'adjust'].includes(c.type)); if (!sel.length) return toast('Select a video or photo first');
  const [, a, w] = FILTERS[key]; for (const c of sel) { c.adj = { ...ADJ, ...a }; c.wheels = w ? structuredClone(w) : null; c.filter = key; } commit();
}

export function addMarker() {
  P().markers ||= [];
  P().markers.push({ t: q(S.time), id: uid('m') });
  commit(); toast('Marker added (M)');
}

export function seekCut(dir) {
  const pts = new Set([0]);
  for (const c of P().clips) { pts.add(c.start); pts.add(end(c)); }
  for (const m of P().markers || []) pts.add(m.t);
  const arr = [...pts].sort((a, b) => a - b);
  const t = S.time;
  if (dir > 0) return arr.find(x => x > t + 1e-3) ?? duration();
  return [...arr].reverse().find(x => x < t - 1e-3) ?? 0;
}

// ---------------------------------------------------------------- element options
export async function reverseClip(c) {
  const m = mediaOf(c);
  if (!m || c.type !== 'video') return;
  const span = c.loop ? (c.srcOut || m.duration) - c.srcIn : Math.min(m.duration - c.srcIn, c.dur * c.speed);
  toast('Reversing… this runs in the background, keep editing');
  try {
    const nm = await api.post(`/api/media/${m.id}/reverse`, { start: c.srcIn, end: c.srcIn + span });
    S.media[nm.id] = nm; emit('media');
    c.mediaId = nm.id; c.name = nm.name; c.srcIn = 0; if (c.loop) c.srcOut = nm.duration;
    commit({ noCompact: true });
  } catch (e) { toast(e.message, 4000); }
}

export function replaceMedia(c, mid) {
  const m = S.media[mid]; if (!m) return;
  if (c.type === 'color' || c.type === 'shape') {
    if (c.type === 'shape') { c.sx = c.w / P().width; c.sy = c.h / P().height; c.fit = 'stretch'; }
    // a placeholder box becomes the photo/video, cropped to the box's shape (like a Canva frame)
    const p = P(), sw = p.width * (c.fit === 'stretch' ? 1 : 1) * (c.sx || 1) * c.scale, sh = p.height * (c.sy || 1) * c.scale;
    const ar = (m.width || 16) / (m.height || 9), want = sw / sh;
    c.crop = ar > want ? { l: (1 - want / ar) / 2, r: (1 - want / ar) / 2, t: 0, b: 0 } : { t: (1 - ar / want) / 2, b: (1 - ar / want) / 2, l: 0, r: 0 };
    const cw = (m.width || 16) * (1 - c.crop.l - c.crop.r), ch = (m.height || 9) * (1 - c.crop.t - c.crop.b);
    const k = Math.min(p.width / cw, p.height / ch);
    Object.assign(c, { type: m.type === 'audio' ? 'color' : m.type, fit: 'contain', scale: sw / (cw * k), sx: 1, sy: 1, mediaId: mid, name: m.name, srcIn: 0, srcOut: null, speed: 1, loop: false });
    if (c.type === 'video') c.dur = Math.min(c.dur, m.duration);
    commit(); toast('Replaced'); return;
  }
  const wasLoop = c.loop;
  c.mediaId = mid; c.name = m.name; c.srcIn = 0; c.srcOut = null;
  if (m.type === 'image' && c.type === 'video') { c.type = 'image'; c.loop = false; c.speed = 1; }
  else if (m.type === 'video' && c.type === 'image') { c.type = 'video'; c.kenburns = 'none'; }
  if (c.type === 'video' || c.type === 'audio') {
    if (wasLoop) { c.srcOut = m.duration; } else c.dur = Math.min(c.dur, srcSpanMax(c));
  }
  commit(); toast('Replaced');
}

// move clips to the layer above (dir 1) or below (dir -1) - same kind of track only
export function moveLayer(clips, dir) {
  const tr = P().tracks;
  let moved = 0;
  for (const c of clips) {
    if (c.type === 'audio') continue;
    const kind = c.type === 'text' ? 'text' : 'video';
    const same = tr.filter(t => t.kind === kind);
    const i = same.findIndex(t => t.id === c.trackId);
    let target = same[i + dir];
    if (dir < 0 && target === mainTrack()) target = null;   // never drop onto the main track by accident
    if (!target) {
      if (dir < 0) { toast('Already the bottom layer'); continue; }
      target = addTrack(kind);
      if (kind === 'text') { tr.splice(tr.indexOf(target), 1); tr.push(target); }
    }
    const free = clipsOn(target.id).every(o => end(o) <= c.start + 1e-6 || o.start >= end(c) - 1e-6);
    if (!free) {
      // make room: a fresh track directly beyond the target
      const nt = { id: uid('t'), kind, name: kind === 'text' ? 'Text' : 'Layer' };
      tr.splice(tr.indexOf(target) + (dir > 0 ? 1 : 0), 0, nt);
      target = nt;
    }
    c.trackId = target.id; moved++;
  }
  if (moved) { commit({ noCompact: !clips.some(isMain) }); toast(dir > 0 ? 'Brought forward' : 'Sent backward'); }
}
