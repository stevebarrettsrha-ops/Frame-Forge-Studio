// Export dialog, render queue and planner. Pieces that repeat (loops, stills, visuals) are rendered once and reused.
import { S, P, api, on, emit, toast, fmt, saveNow, IX, MAX_SECONDS } from './state.js';
import { buildIndex, layersAt, phaseKey, loopLen, setFps, LOOP, end } from './model.js';
import { groupCentres } from './engine.js';
import { AUDIO_VIZ } from './draw2d.js';
import { icon } from './icons.js';
import { esc, modal, closeModal } from './ui.js';

const hash = s => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36) + (a >>> 0).toString(36); };

export function plan(p, media, salt) {
  setFps(p.fps); const F = p.fps, ix = buildIndex(p), total = Math.round(Math.min(ix.dur, MAX_SECONDS) * F), cuts = new Set([0, total]), add = s => { const f = Math.round(s * F); if (f > 0 && f < total) cuts.add(f); }, fr = s => Math.round(s * F);
  const env = { W: p.width, H: p.height, media }, groups = groupCentres(p, env), byId = new Map(p.clips.map(c => [c.id, c]));
  for (const tr of p.tracks) {
    if (tr.kind === 'audio' || tr.hidden) continue;
    for (const w of ix.trans[tr.id]) { add(w.s); add(w.e); }
    for (const c of ix.by[tr.id]) {
      add(c.start); add(end(c)); const d = Math.min(c.animDur || .5, c.dur / 2), o = Math.min(c.animOutDur || c.animDur || .5, c.dur / 2);
      if ((c.animIn || 'none') !== 'none') add(c.start + d); if ((c.animOut || 'none') !== 'none') add(end(c) - o); if (c.fadeIn > 0) add(c.start + c.fadeIn); if (c.fadeOut > 0) add(end(c) - c.fadeOut);
      if ((c.textAnim || 'none') !== 'none') add(c.start + (c.textAnimDur || 1.2) + .75);
      if (c.kf && !c.kfLoop) for (const k in c.kf) { const l = c.kf[k]; if (l?.length > 1) { add(c.start + l[0].t); add(c.start + l[l.length - 1].t); } }
    }
  }
  const B = [...cuts].sort((a, b) => a - b), segs = [], uniq = new Map(), json = new Map(), J = c => { let v = json.get(c); if (!v) { const { start, dur, id, trackId, name, groupId, transIn, locked, volume, afadeIn, afadeOut, ...r } = c; v = JSON.stringify(r); json.set(c, v); } return v; };
  for (let i = 0; i < B.length - 1; i++) {
    const [b0, b1] = [B[i], B[i + 1]], mid = layersAt(p, ix, (b0 + .5) / F), cl = mid.flatMap(L => L.w ? [L.w.A, L.w.B] : [L.c]);
    const loops = cl.filter(c => c.type === 'video' && c.loop), keyAt = f => cl.map(c => phaseKey(c, (f - fr(c.start)) / F, (f + 1 - fr(c.start)) / F, media[c.mediaId], AUDIO_VIZ)).join(), per = !mid.some(L => L.w) && !/u\d|v\d/.test(cl.filter(c => !loops.includes(c)).map(c => phaseKey(c, (b0 - fr(c.start)) / F, (b1 - fr(c.start)) / F, media[c.mediaId], AUDIO_VIZ)).join());
    let step = 6 * F, base = b0;
    if (per && loops.length) { const L = Math.round(loopLen(loops[0], media[loops[0].mediaId]) * F); step = L * Math.max(1, Math.ceil(5 * F / L)); if (step > 20 * F) step = L / Math.ceil(L / (10 * F)); base = fr(loops[0].start); }
    else if (per) { step = 10 * F; const q = cl.find(c => /L\d/.test(phaseKey(c, 0, 1, null, AUDIO_VIZ))); if (q) base = fr(q.start); }
    for (let f = b0; f < b1;) {
      let e = Math.round(base + (Math.floor((f - base) / step + 1e-6) + 1) * step); if (e <= f) e = f + Math.max(1, Math.round(step)); e = Math.min(e, b1); const n = e - f; let audio = false;
      const parts = mid.map(L => {
        const one = c => { const a = (f - fr(c.start)) / F, k = phaseKey(c, a, a + n / F, media[c.mediaId], AUDIO_VIZ), av = c.type === 'viz' && AUDIO_VIZ.has(c.viz); if (av) audio = true; return J(c) + '#' + k + (k.includes('u') ? '#' + c.dur : '') + (av || c.parent ? '@' + c.start : '') + (c.parent ? JSON.stringify(byId.get(c.parent) || 0) : '') + (c.wiggle?.on ? c.id : '') + (c.groupId ? JSON.stringify(groups[c.groupId]) : '') + ((c.fadeIn || c.fadeOut) ? c.dur : ''); };
        return (L.tr.id === ix.main ? 'M' : 'o') + (L.w ? 'T' + L.w.type + (f - fr(L.w.s)) + '/' + fr(L.w.e - L.w.s) + one(L.w.A) + '|' + one(L.w.B) : one(L.c));
      });
      const key = hash(salt + p.bg + n + (p.mblur ? 'b' : '') + parts.join('§')); segs.push([key, n]); if (!uniq.has(key)) uniq.set(key, { key, f0: f, n, audio }); f = e;
    }
  }
  return { segs, uniq: [...uniq.values()], total, audio: [...uniq.values()].some(u => u.audio) };
}

// ------------------------------------------------------------------ queue
let jobs = [], active = null, pollT = 0, seen = null;
export const RES = [[480, '480p'], [720, '720p HD'], [1080, '1080p Full HD'], [1440, '1440p 2K'], [2160, '2160p 4K']];
export const bestEncoder = () => (S.info?.encoders || []).find(e => ['nvenc', 'amf', 'qsv', 'vt'].includes(e.id))?.id || 'x264';
export async function exportProject(p, st) {
  const ix = buildIndex(p); if (ix.dur <= 0) return toast('Add something to the timeline first');
  const { audio } = plan(p, S.media, ''); await api.post('/api/jobs', { project: p, settings: { ...st, needPcm: audio }, duration: Math.min(ix.dur, MAX_SECONDS) }); poll(); pump();
}
async function pump() { if (active) return; const j = jobs.find(x => x.status === 'queued'); if (!j) { await poll(); if (!jobs.some(x => x.status === 'queued')) return; return pump(); } active = { id: j.id, w: [] }; try { await run(j.id); } catch (e) { console.error(e); if (!active.stop) await api.post(`/api/jobs/${j.id}/fail`, { error: e.message }).catch(() => { }); } for (const w of active.w) w.terminate(); active = null; await poll(); if (jobs.some(x => x.status === 'queued')) pump(); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function run(id) {
  await api.post(`/api/jobs/${id}/start`); const me = active, d = await api.get(`/api/jobs/${id}`), st = d.settings, p = d.project, k = st.resolution / Math.min(p.width, p.height), rgba = st.format === 'mov-alpha';
  const w = Math.max(16, Math.round(p.width * k / 8) * 8), h = Math.max(16, Math.round(p.height * k / 4) * 4);
  const wait = async () => { for (; ;) { const j = await api.get(`/api/jobs/${id}`); if (j.status === 'error') throw new Error(j.error); if (j.status !== 'running') { me.stop = true; return false; } if (j.audio === 'ready' || j.audio === 'error') return true; await sleep(400); } };
  if (['mp3', 'wav'].includes(st.format)) return waitDone(id);
  const media = Object.fromEntries(p.clips.filter(c => c.mediaId || c.labelMedia).flatMap(c => [c.mediaId, c.labelMedia]).filter(x => x && S.media[x]).map(x => [x, S.media[x]]));
  const pl = plan(p, media, [w, h, p.fps, st.encoder, st.quality, st.format].join('/')), have = new Set(d.have), todo = pl.uniq.filter(u => !have.has(u.key)), work = todo.reduce((a, u) => a + u.n, 0) || 1; let done = 0; const part = {}, t0 = performance.now();
  if (pl.audio && !await wait()) return;
  const report = () => { const f = done + Object.values(part).reduce((a, b) => a + b, 0), el = (performance.now() - t0) / 1000, sp = f / el; const j = jobs.find(x => x.id === id), o = { progress: Math.min(.98, f / work * .98), eta: f > 20 ? (work - f) / sp : null, message: `Rendering ${Math.round(sp)} frames per second` + (pl.total > work * 1.3 ? ` · ${Math.round((1 - work / pl.total) * 100)}% reused` : '') }; if (j) Object.assign(j, o); draw(); return o; };
  let tick = 0; const fonts = S.userFonts || [];
  const N = Math.min(st.workers || ((navigator.hardwareConcurrency || 4) >= 8 && w * h <= 2.1e6 ? 2 : 1), Math.max(1, todo.length));
  const err = await new Promise(res => {
    let live = N, bad = null; if (!todo.length) return res(null);
    const fin = e => { bad ||= e; for (const x of me.w) x.terminate(); res(bad); };
    me.cancel = () => fin({ cancelled: true });
    for (let i = 0; i < N; i++) {
      const wk = new Worker(new URL('./exportworker.js', import.meta.url), { type: 'module' }); me.w.push(wk);
      const next = () => { const u = todo.shift(); if (!u) { if (!--live) res(null); return; } wk.cur = u; wk.postMessage({ seg: u }); };
      wk.onerror = e => fin({ message: e.message || 'The export worker could not start.' });
      wk.onmessage = ({ data }) => { if (data.ready) next(); else if (data.frames !== undefined) part[data.key] = data.frames; else if (data.done) { done += wk.cur.n; delete part[data.done]; next(); } else if (data.error) fin({ message: data.error, enc: data.enc }); const o = report(); if (performance.now() - tick > 1500) { tick = performance.now(); api.post(`/api/jobs/${id}/progress`, o).catch(() => { }); } };
      wk.postMessage({ init: { id, project: p, media, w, h, rgba, fonts } });
    }
  });
  if (err?.cancelled) { me.stop = true; return; }
  if (err) { if (err.enc && !['x264', 'x265'].includes(st.encoder) && st.format !== 'mov-alpha') { toast('The graphics-card encoder had a problem. Carrying on with the CPU.', 6000); await api.post(`/api/jobs/${id}/encoder`); for (const x of me.w) x.terminate(); me.w = []; return run(id); } throw new Error(err.message); }
  if (!await wait()) return;
  await api.post(`/api/jobs/${id}/finish`, { segs: pl.segs }); await waitDone(id);
}
async function waitDone(id) { for (; ;) { const j = await api.get(`/api/jobs/${id}`); if (j.status !== 'running') { if (j.status === 'error') throw new Error(j.error); return; } await sleep(500); } }

// ------------------------------------------------------------------ dialog
export function initExport() {
  document.getElementById('btnExport').onclick = openExport; document.getElementById('jobsPill').onclick = openExport; poll().then(() => jobs.some(j => j.status === 'queued') && pump());
  window.addEventListener('beforeunload', e => { if (active) { e.preventDefault(); e.returnValue = ''; } });
}
export function openExport() {
  const d = IX().dur, enc = S.info?.encoders || [], sv = JSON.parse(localStorage.getItem('ff_export') || '{}'), short = Math.min(P().width, P().height), vert = P().height > P().width;
  const m = modal(`${icon('download')} Export`, `<div class="ex-grid"><div>
      <label class="ctl"><span>File name</span><input type="text" id="exName" value="${esc(P().name)}"></label>
      <div class="row2"><label class="ctl"><span>File type</span><select id="exFmt"><optgroup label="Video"><option value="mp4">MP4 (recommended)</option><option value="mov">MOV</option><option value="mkv">MKV</option><option value="webm">WebM</option><option value="mov-alpha">MOV with transparent background</option><option value="gif">Animated GIF</option></optgroup><optgroup label="Sound only"><option value="mp3">MP3</option><option value="wav">WAV</option></optgroup></select></label>
      <label class="ctl"><span>Resolution</span><select id="exRes">${RES.map(([v, l]) => `<option value="${v}"${v === Math.min(1080, short) ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="row2"><label class="ctl"><span>Quality</span><select id="exQ"><option value="draft">Draft (smallest)</option><option value="good" selected>Good</option><option value="high">High</option><option value="max">Best (largest)</option></select></label>
      <label class="ctl"><span>Encoder</span><select id="exEnc">${enc.map(e => `<option value="${e.id}">${esc(e.label)}</option>`).join('')}</select></label></div>
      <label class="ctl chk"><input type="checkbox" id="exLoud"><span>Match YouTube loudness (−14 LUFS)</span></label>
      <p class="exinfo">${fmt(d)} · ${P().width}×${P().height} · ${P().fps} fps${vert && d > 180 ? ' · <b class="warn">over 3 minutes, too long for a YouTube Short</b>' : ''}</p>
      <button class="btn primary wide big" id="exGo">${icon('download')} Export</button></div>
    <div><h3>Queue</h3><div id="jobList" class="jobs"></div><button class="btn sm" id="exFolder">${icon('folder', 15)} Open exports folder</button></div></div>`, 'wide');
  const $ = i => m.querySelector('#' + i); if (enc.length && !sv.encoder) $('exEnc').value = bestEncoder();
  for (const [i, k] of [['exFmt', 'format'], ['exRes', 'resolution'], ['exQ', 'quality'], ['exEnc', 'encoder']]) if (sv[k] && [...$(i).options].some(o => o.value == sv[k])) $(i).value = sv[k]; $('exLoud').checked = !!sv.loud;
  $('exGo').onclick = async () => {
    const st = { name: $('exName').value || P().name, format: $('exFmt').value, resolution: +$('exRes').value, quality: $('exQ').value, encoder: $('exEnc').value, loud: $('exLoud').checked }; localStorage.setItem('ff_export', JSON.stringify(st));
    try { await saveNow(); await exportProject(structuredClone(P()), st); } catch (e) { toast(e.message, 5000); }
  };
  $('exFolder').onclick = () => api.post('/api/open-folder', {}).catch(e => toast(e.message)); draw(); poll();
}
async function poll() {
  clearTimeout(pollT); try { const l = await api.get('/api/jobs'); for (const n of l) { const o = jobs.find(x => x.id === n.id); if (o && active?.id === n.id && n.status === 'running' && !/Joining/.test(n.message)) Object.assign(n, { progress: o.progress, eta: o.eta, message: o.message }); if (n.status === 'running' && active?.id !== n.id && n.idle > 15) Object.assign(n, { status: 'paused', message: 'Interrupted. Press Resume to carry on.' }); } jobs = l; } catch (e) { }
  const fin = jobs.filter(j => j.status === 'done').map(j => j.id); if (seen) for (const i of fin) if (!seen.has(i)) toast(`${jobs.find(j => j.id === i).name} is ready. Open Export to see it.`, 6000); seen = new Set(fin); draw();
  pollT = setTimeout(poll, active ? 1500 : 6000);
}
const eta = s => s == null || !isFinite(s) ? '' : s < 60 ? `${Math.ceil(s)} s left` : s < 3600 ? `${Math.ceil(s / 60)} min left` : `${(s / 3600).toFixed(1)} h left`;
function draw() {
  const pill = document.getElementById('jobsPill'), r = jobs.find(j => j.status === 'running'); pill.hidden = !r; if (r) pill.innerHTML = `<i style="width:${r.progress * 100}%"></i><span>Exporting ${Math.round(r.progress * 100)}%</span>`;
  const el = document.getElementById('jobList'); if (!el) return; if (!jobs.length) { el.innerHTML = '<p class="empty">Your exports will show up here.</p>'; return; }
  const key = jobs.map(j => j.id + j.status).join();
  if (el._k !== key) { // rebuild only when a job changes state; progress updates in place
    el._k = key; el.innerHTML = [...jobs].reverse().map(j => `<div class="job ${j.status}" data-j="${j.id}"><div class="jtop"><b title="${esc(j.output)}">${esc(j.name)}</b><span class="jst"></span></div>
      ${['running', 'queued'].includes(j.status) ? '<div class="bar"><i></i></div>' : ''}<small></small>${j.status === 'error' ? `<pre>${esc(j.error)}</pre>` : ''}
      <div class="jbtns">${j.status === 'done' ? `<a class="btn sm primary" href="/api/jobs/${j.id}/file" download>${icon('download', 14)} Save a copy</a><button class="btn sm" data-a="show">Show in folder</button>` : ''}${j.status === 'paused' ? '<button class="btn sm primary" data-a="resume">Resume</button>' : ''}${['running', 'queued', 'paused'].includes(j.status) ? '<button class="btn sm" data-a="cancel">Cancel</button>' : '<button class="btn sm ghost" data-a="rm">Remove</button>'}</div></div>`).join('');
    el.onclick = async e => { const b = e.target.closest('[data-a]'); if (!b) return; const id = b.closest('.job').dataset.j, j = jobs.find(x => x.id === id), a = b.dataset.a; if (a === 'cancel') { await api.post(`/api/jobs/${id}/cancel`); if (active?.id === id) active.cancel?.(); } if (a === 'rm') await api.del('/api/jobs/' + id); if (a === 'show') await api.post('/api/open-folder', { path: j.output }).catch(e => toast(e.message)); if (a === 'resume') { j.status = 'queued'; return pump(); } poll(); };
  }
  for (const j of jobs) { const d = el.querySelector(`[data-j="${j.id}"]`); if (!d) continue; d.querySelector('.jst').textContent = { queued: 'Waiting', running: Math.round(j.progress * 100) + '%', done: 'Ready', error: 'Failed', cancelled: 'Cancelled', paused: 'Interrupted' }[j.status]; const i = d.querySelector('.bar i'); if (i) i.style.width = j.progress * 100 + '%'; d.querySelector('small').textContent = ['running', 'queued', 'paused'].includes(j.status) ? [j.message, eta(j.eta)].filter(Boolean).join(' · ') : ''; }
}
