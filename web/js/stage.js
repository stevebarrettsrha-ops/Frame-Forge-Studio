// Canvas: move, scale, rotate, anchor, motion paths, inline text editing, and the play bar
import { S, P, on, emit, commit, end, clip, track, selClips, fmt, parseTime, clamp, duration, toast, envBase, GROUPS, sizeOf, IX, q } from './state.js';
import { toggle, seek, snapshot, resize, requestRender } from './player.js';
import { matrixOf, applyM, mul, inv, aff } from './engine.js';
import { resolve, animAt, layersAt } from './model.js';
import { select, clearSel, toggleSelect, selectOnly, writeProp } from './actions.js';
import { icon } from './icons.js';
let stage, wrap, ov, gv, gh, inp, k = 1, drag = null, editing = null;
export function initStage() {
  const $ = i => document.getElementById(i); stage = $('stage'); wrap = $('canvasWrap'); ov = $('ov'); gv = $('guideV'); gh = $('guideH'); inp = $('inlineText');
  new ResizeObserver(fit).observe(stage); on('canvasResized', () => { const p = P(); if (wrap._r !== p.width + 'x' + p.height) fit(); }); on('drawn', box); on('select', box);
  wrap.addEventListener('pointerdown', down); wrap.addEventListener('dblclick', e => { const c = hit(e); if (c?.type === 'text') edit(c); }); on('editText', edit);
  wrap.addEventListener('contextmenu', e => { e.preventDefault(); const c = hit(e); if (c && !S.selected.has(c.id)) select(c.id); emit('clipMenu', { x: e.clientX, y: e.clientY }); });
  stage.addEventListener('pointerdown', e => { if (e.target === stage) clearSel(); });
  stage.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-ff')) e.preventDefault(); }); stage.addEventListener('drop', e => { const s = e.dataTransfer.getData('text/x-ff'); if (!s) return; e.preventDefault(); const c = hit(e), d = JSON.parse(s); if (c && (d.fx || d.filter)) select(c.id); if (d.media && c && (c.type === 'color' || c.type === 'shape')) return emit('replaceWith', { c, id: d.media }); emit('applyDrop', d); });
  inp.addEventListener('input', () => { if (editing) { editing.text = inp.value; emit('change'); } }); inp.addEventListener('blur', stopEdit); inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) inp.blur(); }); playbar();
}
function fit() { const p = P(); if (!p) return; const s = Math.min((stage.clientWidth - 40) / p.width, (stage.clientHeight - 36) / p.height), w = Math.max(50, Math.floor(p.width * s)), h = Math.max(50, Math.floor(p.height * s)); wrap._r = p.width + 'x' + p.height; wrap.style.width = w + 'px'; wrap.style.height = h + 'px'; k = w / p.width; safe(); resize(); requestRender(); box(); }
const safe = () => document.getElementById('safeZone').classList.toggle('show', !!S.safeZones && P().height > P().width);
const toC = ([x, y]) => [x - P().width / 2, y - P().height / 2];
// where a clip sits right now, in project pixels from the canvas centre
export function quad(c, t = S.time) {
  const env = envBase(), l = clamp(t - c.start, 0, c.dur - 1e-4), r = resolve(c, l), A = animAt(r, l, env.W, env.H, c.trackId === env.main), pr = id => { const x = clip(id); if (!x || x.id === c.id) return null; const R = resolve(x, clamp(t - x.start, 0, x.dur)), B = animAt(R, t - x.start, env.W, env.H, false); return mul(aff({ x: (R.x || 0) + B.dx, y: (R.y || 0) + B.dy, rot: (R.rot || 0) + B.rot, scale: (R.scale ?? 1) * B.z }), inv(aff(c.parentRest || {}))); };
  const m = matrixOf(r, A, env, c.groupId ? GROUPS()[c.groupId] : null, pr), [w, h] = sizeOf(r), W = w / 2, H = h / 2; return { m, r, w, h, p: [[-W, -H], [W, -H], [W, H], [-W, H]].map(([x, y]) => toC(applyM(m, x, y))), c: toC(applyM(m, 0, 0)) };
}
const at = e => { const r = wrap.getBoundingClientRect(); return [(e.clientX - r.left) / k - P().width / 2, (e.clientY - r.top) / k - P().height / 2]; };
const inside = (p, [x, y]) => { let s = 0; for (let i = 0; i < 4; i++) { const a = p[i], b = p[(i + 1) % 4], z = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); if (z) { if (s && Math.sign(z) !== s) return false; s = Math.sign(z); } } return true; };
function hit(e) { const pt = at(e), l = layersAt(P(), IX(), S.time).reverse(); for (const L of l) { const c = L.c || L.w.B; if (L.tr.locked || c.type === 'adjust' || (c.type === 'viz' && sizeOf(c)[0] >= P().width * .98 && L.tr.id !== P().tracks[0].id && !S.selected.has(c.id))) continue; if (inside(quad(c).p, pt)) return c; } return null; }
const vis = c => c.type !== 'audio' && S.time >= c.start - 1e-6 && S.time < end(c) && !track(c.trackId)?.hidden;
function frame() {
  const l = selClips().filter(vis); if (!l.length) return null; const Q = l.map(c => quad(c)); if (l.length === 1) return { one: l[0], q: Q[0], p: Q[0].p, c: Q[0].c };
  const X = Q.flatMap(q => q.p.map(p => p[0])), Y = Q.flatMap(q => q.p.map(p => p[1])), a = Math.min(...X), b = Math.max(...X), c = Math.min(...Y), d = Math.max(...Y); return { all: Q, p: [[a, c], [b, c], [b, d], [a, d]], c: [(a + b) / 2, (c + d) / 2] };
}
let bk = '';
function box() {
  if (!ov || !P()) return; const f = S.playing || editing ? null : frame(); let h = ''; const X = v => (v + P().width / 2) * k, Y = v => (v + P().height / 2) * k, pts = p => p.map(a => `${X(a[0]).toFixed(1)},${Y(a[1]).toFixed(1)}`).join(' ');
  if (f) {
    const lock = selClips().some(c => c.locked || track(c.trackId)?.locked); if (f.all) h += f.all.map(q => `<polygon class="each" points="${pts(q.p)}"/>`).join('');
    const kx = f.one?.kf?.x, ky = f.one?.kf?.y; if (kx?.length > 1 || ky?.length > 1) { const c = f.one, L = []; for (let i = 0; i <= 60; i++) L.push(quad(c, c.start + c.dur * i / 60 - 1e-3).c); h += `<polyline class="path" points="${pts(L)}"/>` + [...new Set([...(kx || []), ...(ky || [])].map(x => x.t))].map(t => { const z = quad(c, c.start + Math.min(t, c.dur - 1e-3)).c; return `<circle class="pk" cx="${X(z[0])}" cy="${Y(z[1])}" r="3.5"/>`; }).join(''); }
    h += `<polygon class="fr${lock ? ' locked' : ''}" data-h="move" style="cursor:move" points="${pts(f.p)}"/>`;
    if (!lock) { const m = f.p.map(a => [X(a[0]), Y(a[1])]), md = (i, j) => [(m[i][0] + m[j][0]) / 2, (m[i][1] + m[j][1]) / 2], t = md(0, 1), cc = [X(f.c[0]), Y(f.c[1])], d = Math.hypot(t[0] - cc[0], t[1] - cc[1]) || 1; let r = [t[0] + (t[0] - cc[0]) / d * 24, t[1] + (t[1] - cc[1]) / d * 24]; if (r[1] < 8) { const u = md(2, 3); r = [u[0] - (t[0] - cc[0]) / d * 24, u[1] - (t[1] - cc[1]) / d * 24]; if (r[1] > wrap.clientHeight + 12) r = [t[0] - (t[0] - cc[0]) / d * 24, t[1] - (t[1] - cc[1]) / d * 24]; }
      h += m.map((a, i) => `<rect class="hd" data-h="scale" style="cursor:${i % 2 ? 'nesw' : 'nwse'}-resize" x="${a[0] - 5}" y="${a[1] - 5}" width="10" height="10" rx="2"/>`).join(''); if (f.one && ['shape', 'color'].includes(f.one.type)) h += [[1, 2, 'sx'], [2, 3, 'sy']].map(([i, j, n]) => { const a = md(i, j); return `<circle class="hd" data-h="${n}" style="cursor:${n === 'sx' ? 'ew' : 'ns'}-resize" cx="${a[0]}" cy="${a[1]}" r="5"/>`; }).join('');
      h += `<circle class="hd" data-h="rot" style="cursor:grab" cx="${r[0]}" cy="${r[1]}" r="6"/>`; if (f.one && (f.one.ax || f.one.ay)) { const a = toC(applyM(f.q.m, f.one.ax || 0, f.one.ay || 0)); h += `<circle class="pk" cx="${X(a[0])}" cy="${Y(a[1])}" r="4"/>`; } }
  }
  if (h !== bk) { bk = h; ov.innerHTML = h; }
}
function down(e) {
  if (e.button !== 0 || e.target === inp) return; const h = e.target.dataset?.h, pt = at(e); let c = null, was = false; document.activeElement?.blur?.();
  if (!h || h === 'move') { c = hit(e); if (e.shiftKey && c) return toggleSelect(c.id); if (!c && !h) return clearSel(); was = c && S.selected.has(c.id); if (c && !was && !(h === 'move' && S.selected.size > 1)) select(c.id); }
  const l = selClips().filter(x => x.type !== 'audio' && !x.locked && !track(x.trackId)?.locked), f = frame(); if (!l.length || !f) return;
  drag = { mode: !h || h === 'move' ? 'move' : h, pt, f, c, was, moved: false, o: l.map(x => { const r = resolve(x, S.time - x.start); return { c: x, x: r.x || 0, y: r.y || 0, s: r.scale ?? 1, r: r.rot || 0, sx: r.sx ?? 1, sy: r.sy ?? 1, w: r.w, h: r.h, tw: r.wrap }; }), d0: Math.hypot(pt[0] - f.c[0], pt[1] - f.c[1]), a0: Math.atan2(pt[1] - f.c[1], pt[0] - f.c[0]) };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); fin(); }; addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
function move(e) {
  const d = drag; if (!d) return; const pt = at(e), p = P(), f = d.f, [cx, cy] = f.c; if (!d.moved && Math.hypot(pt[0] - d.pt[0], pt[1] - d.pt[1]) * k < 3) return; d.moved = true; let sv = 0, sh = 0; const set = (o, n, v) => writeProp(o.c, n, v);
  if (d.mode === 'move') {
    let dx = pt[0] - d.pt[0], dy = pt[1] - d.pt[1]; if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0; const th = 7 / k; if (!e.altKey) { const X = f.p.map(a => a[0]), Y = f.p.map(a => a[1]), sn = (c, a, b, D, half) => { if (Math.abs(c + D) < th) return [-c, 1]; if (Math.abs(a + D + half) < th) return [-half - a, 0]; if (Math.abs(b + D - half) < th) return [half - b, 0]; return [D, 0]; };[dx, sv] = sn(cx, Math.min(...X), Math.max(...X), dx, p.width / 2);[dy, sh] = sn(cy, Math.min(...Y), Math.max(...Y), dy, p.height / 2); }
    for (const o of d.o) { set(o, 'x', Math.round(o.x + dx)); set(o, 'y', Math.round(o.y + dy)); }
  } else if (d.mode === 'scale') { const z = clamp(Math.hypot(pt[0] - cx, pt[1] - cy) / Math.max(1, d.d0), .02, 50); for (const o of d.o) { set(o, 'scale', clamp(o.s * z, .02, 12)); if (d.o.length > 1) { set(o, 'x', Math.round(cx + (o.x - cx) * z)); set(o, 'y', Math.round(cy + (o.y - cy) * z)); } }
  } else if (d.mode === 'sx' || d.mode === 'sy') { const o = d.o[0], z = clamp(Math.hypot(pt[0] - cx, pt[1] - cy) / Math.max(1, d.d0), .01, 40), n = o.c.type === 'shape' ? (d.mode === 'sx' ? 'w' : 'h') : d.mode; set(o, n, o.c.type === 'shape' ? Math.max(2, Math.round(o[n] * z)) : o[n] * z);
  } else { let da = (Math.atan2(pt[1] - cy, pt[0] - cx) - d.a0) * 180 / Math.PI; if (d.o.length === 1 && !e.altKey) { let r = ((d.o[0].r + da + 540) % 360) - 180; for (const s of [-180, -90, -45, 0, 45, 90, 180]) if (Math.abs(r - s) < 4) r = s; da = r - d.o[0].r; } const a = da * Math.PI / 180; for (const o of d.o) { set(o, 'rot', Math.round((o.r + da) * 10) / 10); if (d.o.length > 1) { const x = o.x - cx, y = o.y - cy; set(o, 'x', Math.round(cx + x * Math.cos(a) - y * Math.sin(a))); set(o, 'y', Math.round(cy + x * Math.sin(a) + y * Math.cos(a))); } } }
  gv.style.display = sv ? 'block' : 'none'; gh.style.display = sh ? 'block' : 'none'; emit('change');
}
function fin() { gv.style.display = gh.style.display = 'none'; const d = drag; drag = null; if (!d) return; if (d.moved) commit({ noCompact: true }); else if (d.was && d.c?.groupId && S.selected.size > 1) selectOnly(d.c.id); else if (d.mode === 'move' && d.c && !S.selected.has(d.c.id)) select(d.c.id); }
function edit(c) { if (c.locked || track(c.trackId)?.locked) return toast('Unlock it first'); if (S.time < c.start || S.time >= end(c)) seek(c.start + Math.min(c.dur / 2, .6)); if (!S.selected.has(c.id)) select(c.id); const q = quad(c), Y = q.p.map(a => a[1]), top = (Math.max(...Y) + P().height / 2) * k; editing = c; inp.value = c.text; inp.hidden = false; const w = Math.min(wrap.clientWidth - 16, 440), h = 40 + 21 * (c.text.split('\n').length - 1); inp.style.cssText = `width:${w}px;height:${h}px;left:${clamp((q.c[0] + P().width / 2) * k - w / 2, 8, wrap.clientWidth - w - 8)}px;top:${clamp(top + 8, 8, wrap.clientHeight - h - 8)}px`; box(); inp.focus(); inp.select(); }
function stopEdit() { if (!editing) return; editing = null; inp.hidden = true; commit({ noCompact: true }); }
function playbar() {
  const bar = document.getElementById('playbar'), b = (p, ic, t, z = 16, c = '') => `<button class="iconb ${c}" data-p="${p}" title="${t}">${icon(ic, z)}</button>`;
  bar.innerHTML = `<span class="pbt"><input type="text" id="pbCur" title="Type a time to jump there" value="00:00.00">/ <span id="pbDur"></span></span><span class="grow"></span>${b('start', 'skipb', 'Start (Home)')}${b('play', 'play', 'Play or pause (Space)', 17, 'play')}${b('end', 'skipf', 'End')}${b('loop', 'loop', 'Repeat. Press I and O to repeat only a part')}<span class="grow"></span>
    <select id="pbRate" title="Preview speed">${[.25, .5, 1, 1.5, 2, 4].map(v => `<option value="${v}"${v === 1 ? ' selected' : ''}>${v}x</option>`).join('')}</select><select id="pbQ" title="Preview quality. Lower it if playback stutters. Exports always use full quality."><option value="auto">Auto</option><option value="full">Full</option><option value="half">Half</option><option value="quarter">Quarter</option></select>${b('grid', 'grid', 'Thirds grid')}${b('safe', 'phone', 'Shorts and TikTok safe zones')}${b('snap', 'camera', 'Save this frame as a picture')}${b('full', 'fullscreen', 'Full screen')}`;
  const cur = bar.querySelector('#pbCur'), dur = bar.querySelector('#pbDur'); cur.onchange = () => { const t = parseTime(cur.value); if (t !== null) seek(q(t)); cur.blur(); }; bar.querySelector('#pbRate').onchange = e => { S.rate = +e.target.value; e.target.blur(); }; bar.querySelector('#pbQ').onchange = e => { S.quality = e.target.value; resize(); requestRender(); e.target.blur(); };
  bar.addEventListener('click', e => { const b = e.target.closest('[data-p]'), a = b?.dataset.p; if (!a) return; if (a === 'play') toggle(); if (a === 'start') seek(0); if (a === 'end') seek(duration()); if (a === 'loop') { S.loopPlay = !S.loopPlay; b.classList.toggle('on', S.loopPlay); } if (a === 'grid') { const g = document.getElementById('gridOv'); g.hidden = !g.hidden; b.classList.toggle('on', !g.hidden); }
    if (a === 'snap') { const l = document.createElement('a'); l.href = snapshot(); l.download = `${P().name} ${fmt(S.time).replace(/:/g, '-')}.png`; l.click(); } if (a === 'safe') { S.safeZones = !S.safeZones; safe(); b.classList.toggle('on', S.safeZones); if (S.safeZones && P().height <= P().width) toast('Safe zones are for vertical videos'); } if (a === 'full') document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen?.(); });
  const upd = () => { if (document.activeElement !== cur) cur.value = fmt(S.time, true); const d = fmt(duration()); if (dur.textContent !== d) dur.textContent = d; }; on('time', upd); on('change', upd); on('play', p => { bar.querySelector('.play').innerHTML = icon(p ? 'pause' : 'play', 17); box(); });
}
