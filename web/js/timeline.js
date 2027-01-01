// Multi-track timeline. Every element is keyed and updated in place; nothing is rebuilt while dragging.
import { S, P, on, emit, commit, end, q, clip, clipsOn, mainTrack, isMain, kindFor, findFreeTrack, track, addTrack, mediaOf, srcSpanMax, fmt, clamp, duration, MAX_SECONDS, fps, compactMain, toast, IX, srcTime, selClips } from './state.js';
import { select, selectOnly, toggleSelect, clearSel, addMediaClip, splitAt, deleteSel, duplicateSel, addMarker, addAdjust, addElement, addViz, addShape } from './actions.js';
import { seek } from './player.js';
import { icon } from './icons.js';
import { VIZ_NAME } from './draw2d.js';
import { kfAt, avgSpeed } from './model.js';
import { TYPE, pickedKey } from './inspector.js';
import { ask, menu } from './ui.js';

let root, scroll, inner, heads, ruler, layer, ph, dropInd, zoomRange, rows = [], sched = 0, drag = null, colors = null;
const pool = new Map(), imgs = new Map(), peaks = new Map(), RH = 24;

export function initTimeline(el) {
  root = el; const t = (a, ic, l, tip, x = '') => `<button class="iconb ${l ? 't' : ''}" data-a="${a}" title="${tip}">${icon(ic, 16)}${l ? `<span>${l}</span>` : ''}</button>${x}`, sep = '<span class="sep"></span>';
  root.innerHTML = `<div class="tl-bar">${t('split', 'scissors', 'Split', 'Split at the playhead (S)')}${t('dup', 'copy', '', 'Duplicate (Ctrl+D)')}${t('del', 'trash', '', 'Delete (Del). Shift+Del closes the gap')}${t('marker', 'flag', '', 'Add a marker (M)', sep)}${t('magnet', 'magnet', '', 'Magnetic main track: no gaps')}${t('snap', 'snap', '', 'Snap to edges, markers and the playhead', sep)}${t('addv', 'plus', 'Track', 'Add a track')}${t('adj', 'adjust', '', 'Adjustment layer: color and effects over everything beneath')}
    <span class="grow"></span><span id="tlDur"></span>${t('zout', 'minus', '', 'Zoom out (-)')}<input type="range" id="tlZoom" min="0" max="1000" aria-label="Zoom">${t('zin', 'plus', '', 'Zoom in (+)')}${t('fit', 'fit', '', 'Fit the whole video')}</div>
  <div class="tl-main"><div class="tl-heads"><div class="tl-heads-top"></div><div class="tl-heads-in"></div></div><div class="tl-scroll" tabindex="-1"><div class="tl-inner"><canvas class="tl-ruler"></canvas><div class="lay"></div><div class="tl-drop"></div><div class="tl-ph"></div></div></div></div>`;
  const $ = s => root.querySelector(s); scroll = $('.tl-scroll'); inner = $('.tl-inner'); heads = $('.tl-heads-in'); ruler = $('.tl-ruler'); layer = $('.lay'); layer.className = ''; ph = $('.tl-ph'); dropInd = $('.tl-drop'); zoomRange = $('#tlZoom');
  $('.tl-bar').addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b) return; const r = b.getBoundingClientRect();
    ({ split: () => splitAt(), dup: duplicateSel, del: () => deleteSel(), marker: addMarker, adj: addAdjust, zin: () => setZoom(S.zoom * 1.5), zout: () => setZoom(S.zoom / 1.5), fit: fitZoom,
      magnet: () => { S.magnetic = !S.magnetic; if (S.magnetic) commit(); toast(S.magnetic ? 'Clips on the main track stay together' : 'You can now leave gaps on the main track'); }, snap: () => { S.snap = !S.snap; toast(S.snap ? 'Snapping on' : 'Snapping off'); },
      addv: () => menu(r.left, r.bottom, [['video', 'layers', 'Picture layer'], ['text', 'type', 'Text track'], ['audio', 'music', 'Audio track']].map(([k, ic, label]) => ({ ic, label, fn: () => { addTrack(k); commit({ noCompact: true }); } }))) })[b.dataset.a](); schedule();
  });
  zoomRange.addEventListener('input', () => setZoom(ZMIN * (ZMAX / ZMIN) ** (zoomRange.value / 1000), true));
  scroll.addEventListener('scroll', () => { heads.style.transform = `translateY(${-scroll.scrollTop}px)`; render(); }); scroll.addEventListener('wheel', onWheel, { passive: false }); scroll.addEventListener('pointerdown', onDown); scroll.addEventListener('dblclick', onDbl);
  scroll.addEventListener('contextmenu', e => { e.preventDefault(); const c = e.target.closest('.clip'); if (c && !S.selected.has(c.dataset.id)) select(c.dataset.id); emit('clipMenu', { x: e.clientX, y: e.clientY }); });
  scroll.addEventListener('dragover', onDragOver); scroll.addEventListener('dragleave', () => dropInd.style.display = 'none'); scroll.addEventListener('drop', onDrop);
  heads.addEventListener('click', onHead); heads.addEventListener('dblclick', async e => { const h = e.target.closest('span'); if (!h) return; const t = track(h.parentNode.dataset.tid), n = await ask('Rename track', '', t.name, 'Rename'); if (n) { t.name = n; commit({ noCompact: true }); } });
  new ResizeObserver(schedule).observe(scroll); for (const e of ['change', 'select', 'media', 'theme', 'kfpick']) on(e, schedule); on('theme', () => { colors = null; for (const el of pool.values()) if (el._cv) el._cv._key = ''; }); on('time', () => { placePlayhead(); follow(); }); on('select', reveal); on('loaded', () => setTimeout(() => { scroll.scrollTop = 0; const r = rowOf(mainTrack().id); if (r && r.y + r.h > scroll.clientHeight) scroll.scrollTop = r.y + r.h - scroll.clientHeight + 8; }, 60));
}
function reveal() { if (drag) return; const c = selClips()[0]; if (!c) return; layout(); const r = rowOf(c.trackId); if (!r) return; if (r.y - RH < scroll.scrollTop) scroll.scrollTop = r.y - RH - 4; else if (r.y + r.h > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = r.y + r.h - scroll.clientHeight + 8; }
// ------------------------------------------------------------ zoom
const ZMIN = .015, ZMAX = 900;
export function setZoom(z, fromSlider = false, anchorX = null) { const old = S.zoom; z = clamp(z, ZMIN, ZMAX); let ax = anchorX ?? (S.time * old - scroll.scrollLeft); if (anchorX === null && (ax < 0 || ax > scroll.clientWidth)) ax = scroll.clientWidth / 2; const tAt = (scroll.scrollLeft + ax) / old; S.zoom = z; if (!fromSlider) zoomRange.value = Math.log(z / ZMIN) / Math.log(ZMAX / ZMIN) * 1000; render(); scroll.scrollLeft = tAt * z - ax; schedule(); }
export function fitZoom() { setZoom((scroll.clientWidth - 40) / Math.max(duration() * 1.03, 8)); scroll.scrollLeft = 0; }
function onWheel(e) { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(S.zoom * (e.deltaY < 0 ? 1.18 : 1 / 1.18), false, e.clientX - scroll.getBoundingClientRect().left); } else if (!e.shiftKey && Math.abs(e.deltaX) < Math.abs(e.deltaY) && inner.offsetHeight <= scroll.clientHeight + 4) { e.preventDefault(); scroll.scrollLeft += e.deltaY; } }
// ------------------------------------------------------------ layout and keyed drawing
function layout() { rows = []; let y = RH + 5; const tr = P().tracks, l = [...tr.filter(t => t.kind !== 'audio').reverse(), ...tr.filter(t => t.kind === 'audio')]; for (const t of l) { const h = t === mainTrack() ? 62 : { video: 44, text: 30, audio: 42 }[t.kind]; rows.push({ t, y, h }); y += h + 5; } return y + 10; }
const rowAt = y => rows.find(r => y >= r.y - 3 && y < r.y + r.h + 3), rowOf = id => rows.find(r => r.t.id === id);
export function schedule() { if (!sched) sched = requestAnimationFrame(() => { sched = 0; render(); }); }
let seen;
function node(key, cls, parent = layer) { seen.add(key); let el = pool.get(key); if (!el) { el = document.createElement('div'); el._p = {}; pool.set(key, el); parent.append(el); } if (el._cls !== cls) el.className = el._cls = cls; return el; }
const put = (el, o) => { for (const k in o) if (el._p[k] !== o[k]) { el._p[k] = o[k]; el.style.setProperty(k, o[k]); } };
const html = (el, s) => { if (el._h !== s) { el._h = s; el.innerHTML = s; } };
function render() {
  if (!P() || !scroll) return; seen = new Set(); const H = layout(), dur = duration(), W = Math.max((Math.max(dur, 8) + Math.max(20, 200 / S.zoom)) * S.zoom, scroll.clientWidth), Z = S.zoom;
  if (inner._w !== W) { inner._w = W; inner.style.width = W + 'px'; } const ih = Math.max(H, scroll.clientHeight); if (inner._hh !== ih) { inner._hh = ih; inner.style.height = heads.style.height = ih + 'px'; }
  const td = root.querySelector('#tlDur'), tx = fmt(dur) + (dur > MAX_SECONDS - 1 ? ' (12 h max)' : ''); if (td.textContent !== tx) td.textContent = tx; for (const [a, v] of [['magnet', S.magnetic], ['snap', S.snap]]) root.querySelector(`[data-a=${a}]`).classList.toggle('on', v);
  const main = mainTrack(), b = (k, on, a, z, tip) => `<button data-h="${k}" class="${on ? 'on' : ''}" title="${tip}">${icon(on ? a : z, 13)}</button>`;
  for (const { t, y, h } of rows) {
    const e = node('h' + t.id, `th_ k-${t.kind}`, heads); e.dataset.tid = t.id; put(e, { top: y + 'px', height: h + 'px' });
    html(e, `<span title="${t === main ? 'Main track' : 'Double-click to rename'}"></span>${t.kind !== 'audio' ? b('hidden', t.hidden, 'eyeoff', 'eye', 'Show or hide') : b('solo', t.solo, 'headph', 'headph', 'Solo: hear only this')}${t.kind !== 'text' ? b('muted', t.muted, 'mute', 'volume', 'Mute') : ''}${b('locked', t.locked, 'lock', 'unlock', 'Lock')}${t === main ? '' : `<button data-h="del" title="Delete track">${icon('x', 12)}</button>`}`); const s = e.firstChild, n = t === main ? 'Main' : t.name; if (s.textContent !== n) s.textContent = n;
    put(node('r' + t.id, `tl-row${t.locked ? ' locked' : ''}`), { top: y + 'px', height: h + 'px' });
  }
  const x0 = scroll.scrollLeft - 300, x1 = scroll.scrollLeft + scroll.clientWidth + 300, vis = (a, b) => b * Z >= x0 && a * Z <= x1;
  for (const m of P().markers || []) if (vis(m.t, m.t)) { const e = node('m' + m.id, 'mk' + (m.beat ? ' beat' : '')); put(e, { left: m.t * Z + 'px' }); }
  for (const { t, y, h } of rows) {
    if (t.kind === 'audio') continue; const l = clipsOn(t.id);
    for (let i = 1; i < l.length; i++) { const c = l[i]; if (!vis(c.start, c.start) || Math.abs(end(l[i - 1]) - c.start) > 1e-3 || (Math.min(c.dur, l[i - 1].dur) * Z < 26 && !c.transIn) || (t.kind === 'text' && !c.transIn && t.cap)) continue; const e = node('x' + c.id, `cut${c.transIn ? ' has' : ''}${S.selectedCut === c.id ? ' sel' : ''}`); e.dataset.cut = c.id; e.title = c.transIn ? 'Change transition' : 'Add a transition'; put(e, { left: c.start * Z + 'px', top: y + h - 18 + 'px' }); html(e, icon(c.transIn ? 'transition' : 'plus', 12)); }
    for (const w of IX().trans[t.id] || []) if (vis(w.s, w.e)) put(node('w' + w.B.id, 'tw'), { left: w.s * Z + 'px', width: (w.e - w.s) * Z + 'px', top: y + 'px', height: h + 'px' });
  }
  const pk = pickedKey();
  for (const c of P().clips) {
    const r = rowOf(c.trackId); if (!r || !vis(c.start, end(c))) continue; const m = mediaOf(c), L = c.start * Z, Wd = Math.max(2, c.dur * Z - 1), sel = S.selected.has(c.id);
    const e = node('c' + c.id, `clip k-${c.type}${sel ? ' sel' : ''}${r.t.hidden || r.t.muted && c.type === 'audio' ? ' off' : ''}${m && m.status !== 'ready' ? ' busy' : ''}`); if (!e._cv) { e.dataset.id = c.id; e.innerHTML = '<canvas class="cth" width="0"></canvas><div class="clbl"><span></span><em></em></div><div class="hl"></div><div class="hr"></div>'; e._cv = e.firstChild; e._nm = e.querySelector('span'); e._bd = e.querySelector('em'); }
    put(e, { left: L + 'px', width: Wd + 'px', top: r.y + 'px', height: r.h + 'px', '--cc': c.type === 'color' ? c.color : '' });
    const lx = Math.max(0, scroll.scrollLeft - L); put(e.children[1], (e.children[1]._p ||= {}, { transform: lx > 0 && lx < Wd - 40 ? `translateX(${lx}px)` : 'none' }));
    const n = c.type === 'text' ? (c.text || '').replace(/\n/g, ' ') : c.type === 'viz' ? c.name || VIZ_NAME[c.viz] : c.name || m?.name || TYPE[c.type]; if (e._nm.textContent !== n) e._nm.textContent = n;
    const bd = [c.speed !== 1 && m && `${+c.speed.toFixed(2)}x`, c.loop && 'loop', c.effects?.length && `fx ${c.effects.length}`, c.groupId && 'group', c.isMatte && 'cut-out', c.locked && 'locked', m && c.volume === 0 && 'muted'].filter(Boolean).join(' · '); if (e._bd.textContent !== bd) e._bd.textContent = bd;
    drawClip(e._cv, c, m, L, Wd, r.h);
    if (c.kf && Wd > 30) { const ts = new Set(); for (const k in c.kf) for (const x of c.kf[k]) ts.add(+x.t.toFixed(4)); for (const t of ts) if (t <= c.dur + .01) { const d = node('k' + c.id + '|' + t, `kd${pk?.id === c.id && Math.abs(pk.t - t) < 1e-3 ? ' on' : ''}`, e); d.dataset.kt = t; put(d, { left: clamp(t * Z, 5, Wd - 6) + 'px' }); } }
  }
  for (const [k, e] of pool) if (!seen.has(k) && !(drag?.key === k)) { e.remove(); pool.delete(k); }
  drawRuler(); placePlayhead();
}
async function onHead(e) {
  const b = e.target.closest('[data-h]'); if (!b) return; const t = track(b.parentNode.dataset.tid), a = b.dataset.h;
  if (a === 'del') { const n = clipsOn(t.id).length; if (n && !await ask('Delete this track?', `It has ${n} clip${n > 1 ? 's' : ''} on it.`, null, 'Delete')) return; P().clips = P().clips.filter(c => c.trackId !== t.id); P().tracks.splice(P().tracks.indexOf(t), 1); } else t[a] = !t[a]; commit({ noCompact: true });
}
function img(m, kind) { const k = m.id + kind; let i = imgs.get(k); if (!i) { i = new Image(); i.onload = () => { i.ok = 1; schedule(); }; i.src = `/api/media/${m.id}/${kind}`; imgs.set(k, i); } return i.ok ? i : null; }
function getPeaks(m) { let p = peaks.get(m.id); if (!p && m.peaks) { peaks.set(m.id, 'wait'); fetch(`/api/media/${m.id}/peaks`).then(r => r.json()).then(j => { peaks.set(m.id, j); schedule(); }).catch(() => peaks.delete(m.id)); } return p && p !== 'wait' ? p : null; }
function drawClip(cv, c, m, L, Wd, h) {
  if (!m || !['video', 'image', 'audio'].includes(c.type)) { if (cv.width) cv.width = 0; return; }
  // the canvas covers the visible part in 400 px steps, so scrolling rarely redraws it
  const a = Math.max(0, Math.floor((scroll.scrollLeft - L - 200) / 400) * 400), b = Math.min(Wd, Math.ceil((scroll.scrollLeft + scroll.clientWidth - L + 200) / 400) * 400), w = Math.ceil(b - a); if (w <= 0) return;
  const st = c.type === 'video' && m.strip ? img(m, 'strip') : null, th = c.type !== 'audio' && !st && m.thumb ? img(m, 'thumb') : null, pk = m.hasAudio && c.type !== 'image' ? getPeaks(m) : null;
  const key = [a, w, h, S.zoom, c.srcIn, c.speed, c.ramp, c.loop, c.srcOut, c.volume, !!st, !!th, !!pk, c.dur, c.afadeIn, c.afadeOut, c.kf?.volume && JSON.stringify(c.kf.volume), m.id].join(); if (cv._key === key) return; cv._key = key;
  const dpr = Math.min(2, devicePixelRatio || 1), g = cv.getContext('2d'); cv.width = w * dpr; cv.height = h * dpr; cv.style.cssText = `left:${a}px;width:${w}px;height:${h}px`; g.scale(dpr, dpr); const at = x => srcTime(c, c.start + clamp((a + x) / S.zoom, 0, c.dur - 1e-3));
  if (st || th) { const tw = Math.max(20, h * (m.width && m.height ? m.width / m.height : 16 / 9)); for (let x = Math.floor(a / tw) * tw - a; x < w; x += tw) if (st) { const n = m.strip, sw = st.width / n; g.drawImage(st, clamp(Math.floor(at(Math.max(0, x)) / m.duration * n), 0, n - 1) * sw, 0, sw, st.height, x, 0, tw + .5, h); } else g.drawImage(th, x, 0, tw + .5, h); }
  if (pk) {
    const au = c.type === 'audio', top = au ? 15 : h - 15, ah = au ? h - 17 : 14; if (!au) { g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, top - 1, w, ah + 2); } g.fillStyle = 'rgba(255,255,255,.85)'; const step = 2, per = pk.pps * avgSpeed(c) * step / S.zoom;
    for (let x = 0; x < w; x += step) { const l = (a + x) / S.zoom, i = Math.floor(at(x) * pk.pps); let v = pk.peaks[i] || 0; for (let j = 1; j < Math.min(per, 40); j++) v = Math.max(v, pk.peaks[i + Math.floor(j * Math.max(1, per / 40))] || 0); let vol = c.kf?.volume?.length ? kfAt(c.kf.volume, l) : c.volume; if (c.afadeIn > 0) vol *= clamp(l / c.afadeIn, 0, 1); if (c.afadeOut > 0) vol *= clamp((c.dur - l) / c.afadeOut, 0, 1); const bh = Math.max(1, v / 100 * Math.min(1.4, vol) * ah); g.fillRect(x, top + (ah - Math.min(bh, ah)) / 2, 1.3, Math.min(bh, ah)); }
  }
}
// ------------------------------------------------------------ ruler and playhead
function drawRuler() {
  const w = scroll.clientWidth, dpr = Math.min(2, devicePixelRatio || 1); if (!colors) { const s = getComputedStyle(document.documentElement); colors = ['--s1', '--ink2', '--line', '--acc'].map(k => s.getPropertyValue(k)); } const key = [w, S.zoom, scroll.scrollLeft, S.range, colors, dpr].join(); if (ruler._k === key) return; ruler._k = key;
  if (ruler._w !== w * dpr) { ruler._w = ruler.width = w * dpr; ruler.height = RH * dpr; ruler.style.width = w + 'px'; ruler.style.height = RH + 'px'; } const g = ruler.getContext('2d'), Z = S.zoom, sl = scroll.scrollLeft; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = colors[0]; g.fillRect(0, 0, w, RH);
  if (S.range) { g.fillStyle = colors[3]; g.globalAlpha = .3; g.fillRect(S.range[0] * Z - sl, 0, (S.range[1] - S.range[0]) * Z, RH); g.globalAlpha = 1; }
  const step = [1 / fps(), .1, .2, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200].find(s => s * Z >= 80) || 10800, mi = step / 5; g.strokeStyle = colors[2]; g.fillStyle = colors[1]; g.font = '11px Figtree, sans-serif'; g.beginPath();
  for (let i = Math.floor(sl / Z / mi); i * mi * Z <= sl + w; i++) { const x = Math.round(i * mi * Z - sl) + .5, M = i % 5 === 0; g.moveTo(x, M ? 13 : 19); g.lineTo(x, RH); if (M) g.fillText(fmt(i * mi + 1e-6, step < 1), x + 4, 12); } g.stroke();
}
function placePlayhead() { if (ph) ph.style.transform = `translateX(${S.time * S.zoom}px)`; }
function follow() { if (!S.playing || drag) return; const x = S.time * S.zoom; if (x > scroll.scrollLeft + scroll.clientWidth - 60 || x < scroll.scrollLeft) scroll.scrollLeft = x - 80; }
export function scrollToTime(t) { scroll.scrollLeft = Math.max(0, t * S.zoom - scroll.clientWidth / 3); }
// ------------------------------------------------------------ interactions
const pos = e => { const r = scroll.getBoundingClientRect(); return { x: e.clientX - r.left + scroll.scrollLeft, y: e.clientY - r.top + scroll.scrollTop, vy: e.clientY - r.top }; };
function snapPoints(ex) { const p = [0, S.time]; for (const c of P().clips) if (!ex.has(c.id)) p.push(c.start, end(c)); for (const m of P().markers || []) p.push(m.t); return p; }
function snapT(t, pts, alt) { if (!S.snap || alt) return null; let best = null, bd = 8 / S.zoom; for (const p of pts) { const d = Math.abs(p - t); if (d < bd) { bd = d; best = p; } } return best; }
function onDown(e) {
  if (e.button !== 0) return; const p = pos(e), r = scroll.getBoundingClientRect(); if (e.clientX > r.left + scroll.clientWidth || e.clientY > r.top + scroll.clientHeight) return; document.activeElement?.blur?.();
  const cut = e.target.closest('.cut'); if (cut) { S.selectedCut = cut.dataset.cut; S.selected.clear(); emit('select'); emit('openPanel', 'transitions'); return; }
  const cEl = e.target.closest('.clip');
  if (p.vy < RH) { drag = { mode: 'scrub' }; seek(p.x / S.zoom); return capture(); }
  if (!cEl) { drag = { mode: 'marq', x0: p.x, y0: p.y, add: e.shiftKey, base: new Set(e.shiftKey ? S.selected : []) }; return capture(); }
  const c = clip(cEl.dataset.id); if (!c) return; if (track(c.trackId)?.locked) return toast('This track is locked');
  if (e.target.classList.contains('kd')) { const t = +e.target.dataset.kt; if (!S.selected.has(c.id)) select(c.id); const ks = Object.entries(c.kf).flatMap(([k, l]) => l.filter(x => Math.abs(x.t - t) < 1e-3).map(x => [k, x])); seek(c.start + t); emit('kfpick', { id: c.id, k: ks[0]?.[0], t: ks[0]?.[1].t }); drag = { mode: 'key', c, ks, x0: p.x, t0: t }; return capture(); }
  if (e.shiftKey || e.ctrlKey || e.metaKey) return toggleSelect(c.id); const was = S.selected.has(c.id); if (!was) select(c.id); if (c.locked) return toast('This clip is locked');
  const mode = e.target.classList.contains('hl') ? 'trimL' : e.target.classList.contains('hr') ? 'trimR' : 'move', ids = mode === 'move' ? [...S.selected].filter(i => clip(i) && !clip(i).locked) : [c.id];
  if (mode === 'move' && e.altKey) { duplicateSel(); }
  drag = { mode, c, x0: p.x, y0: p.y, moved: false, ids, was, orig: new Map(ids.map(i => { const o = clip(i); return [i, { start: o.start, dur: o.dur, srcIn: o.srcIn, trackId: o.trackId, kf: structuredClone(o.kf) }]; })), pts: snapPoints(new Set(ids)) }; capture();
}
function capture() { const up = e => { removeEventListener('pointermove', onMove); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); onUp(e); }; addEventListener('pointermove', onMove); addEventListener('pointerup', up); addEventListener('pointercancel', up); }
function onMove(e) {
  if (!drag) return; const p = pos(e), d = drag, F = fps(), r = scroll.getBoundingClientRect(); if (d.mode !== 'key') { if (e.clientX > r.right - 25) scroll.scrollLeft += 12; else if (e.clientX < r.left + 25) scroll.scrollLeft -= 12; }
  if (d.mode === 'scrub') { const t = p.x / S.zoom, s = e.shiftKey ? snapT(t, snapPoints(new Set())) : null; return seek(q(Math.max(0, s ?? t))); }
  if (d.mode === 'marq') {
    if (!d.moved && Math.hypot(p.x - d.x0, p.y - d.y0) < 4) return; d.moved = true; if (!d.el) { d.el = document.createElement('div'); d.el.className = 'marq'; inner.append(d.el); } const x = Math.min(p.x, d.x0), y = Math.min(p.y, d.y0), w = Math.abs(p.x - d.x0), h = Math.abs(p.y - d.y0); d.el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
    const hit = P().clips.filter(c => { const r = rowOf(c.trackId); return r && !r.t.locked && end(c) * S.zoom > x && c.start * S.zoom < x + w && r.y + r.h > y && r.y < y + h; }).map(c => c.id), n = new Set([...d.base, ...hit]); if (n.size !== S.selected.size || [...n].some(i => !S.selected.has(i))) { S.selected = n; S.selectedCut = null; schedule(); } return;
  }
  if (d.mode === 'key') { const t = clamp(q(d.t0 + (p.x - d.x0) / S.zoom), 0, d.c.dur); if (t === d.ks[0]?.[1].t) return; d.moved = true; for (const [, x] of d.ks) x.t = t; emit('change'); return; }
  if (!d.moved && Math.abs(p.x - d.x0) < 3 && Math.abs(p.y - d.y0) < 3) return; d.moved = true; const c = d.c, o = d.orig.get(c.id), dt = (p.x - d.x0) / S.zoom, src = c.type === 'video' || c.type === 'audio';
  if (d.mode === 'move') {
    d.ptrT = p.x / S.zoom; let ns = o.start + dt; const s1 = snapT(ns, d.pts, e.altKey), s2 = snapT(ns + o.dur, d.pts, e.altKey); if (s1 !== null) ns = s1; else if (s2 !== null) ns = s2 - o.dur;
    const dl = Math.max(ns - o.start, -Math.min(...[...d.orig.values()].map(v => v.start))); for (const [i, v] of d.orig) clip(i).start = q(v.start + dl); if (d.ids.length === 1) { const r = rowAt(p.y); if (r && r.t.kind === kindFor(c.type) && !r.t.locked) c.trackId = r.t.id; }
  } else if (d.mode === 'trimL') {
    let ns = o.start + dt; const sn = snapT(ns, d.pts, e.altKey); if (sn !== null) ns = sn; let dl = clamp(ns - o.start, S.magnetic && isMain(c) ? -1e9 : -o.start, o.dur - 1 / F); const v = avgSpeed(c); if (src && !c.loop) dl = Math.max(dl, -o.srcIn / v); dl = q(dl); c.start = q(o.start + dl); c.dur = q(o.dur - dl); if (src && !c.loop) c.srcIn = Math.max(0, o.srcIn + dl * v);
    if (o.kf) for (const k in o.kf) c.kf[k] = o.kf[k].map(x => ({ ...x, t: Math.max(0, x.t - dl) }));
  } else { let ne = o.start + o.dur + dt; const sn = snapT(ne, d.pts, e.altKey); if (sn !== null) ne = sn; c.dur = Math.max(1 / F, q(Math.min(Math.max(1 / F, ne - o.start), srcSpanMax(c), MAX_SECONDS - o.start))); }
  if (S.magnetic && isMain(c) && d.mode !== 'move') compactMain(); emit('change');
}
function onUp(e) {
  const d = drag; drag = null; if (!d || d.mode === 'scrub') return;
  if (d.mode === 'marq') { d.el?.remove(); if (d.moved) emit('select'); else { if (!d.add) clearSel(); seek(q(d.x0 / S.zoom)); } return; }
  if (d.mode === 'key') { if (d.moved) { for (const k in d.c.kf) { const s = new Map(); for (const x of d.c.kf[k].sort((a, b) => a.t - b.t)) s.set(x.t.toFixed(4), x); d.c.kf[k] = [...s.values()]; } emit('kfpick', { id: d.c.id, k: d.ks[0][0], t: d.ks[0][1].t }); commit({ noCompact: true }); } return; }
  if (!d.moved) { if (d.mode === 'move' && !e.shiftKey) d.was && d.c.groupId && S.selected.size > 1 ? selectOnly(d.c.id) : select(d.c.id); return; }
  if (d.mode === 'move') for (const i of d.ids) { const c = clip(i); if (!c) continue; if (isMain(c) && S.magnetic) { const at = d.ids.length === 1 ? d.ptrT : c.start, bf = clipsOn(c.trackId).filter(o => o !== c && !d.ids.includes(o.id) && o.start + o.dur / 2 <= at); c.start = bf.length ? end(bf[bf.length - 1]) - 1e-4 + d.ids.indexOf(i) * 1e-6 : -1e-4 + d.ids.indexOf(i) * 1e-6; } else c.trackId = findFreeTrack(c, c.trackId); } else if (!isMain(d.c) || !S.magnetic) { d.c.trackId = findFreeTrack(d.c, d.c.trackId); }
  commit();
}
function onDbl(e) { if (e.target.closest('.kd')) return; const c = clip(e.target.closest('.clip')?.dataset.id); if (c?.type === 'text') { seek(clamp(S.time, c.start, end(c) - .05)); emit('editText', c); } else if (c) document.body.classList.remove('insp-off'); const y = pos(e); if (y.vy < RH + 14) { const m = (P().markers || []).find(m => Math.abs(m.t * S.zoom - y.x) < 6); if (m) { P().markers = P().markers.filter(x => x !== m); commit({ noCompact: true }); } } }
const DT = 'text/x-ff';
function onDragOver(e) { if (!e.dataTransfer.types.includes(DT)) return; e.preventDefault(); const p = pos(e), r = rowAt(p.y); dropInd.style.cssText = `display:block;left:${p.x}px;top:${r ? r.y : RH}px;height:${r ? r.h : 60}px`; }
function onDrop(e) {
  dropInd.style.display = 'none'; const s = e.dataTransfer.getData(DT); if (!s) return; e.preventDefault(); const d = JSON.parse(s), p = pos(e), r = rowAt(p.y), t = Math.max(0, p.x / S.zoom);
  if (d.media) return addMediaClip(d.media, { time: t, trackId: r?.t.id }); const c = P().clips.find(c => c.trackId === r?.t.id && t >= c.start && t < end(c)); if (d.fx || d.filter) { if (!c) return toast('Drop it on a clip'); select(c.id); return emit('applyDrop', d); }
  seek(q(t)); emit('applyDrop', d);
}
