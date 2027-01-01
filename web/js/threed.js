// 3D studio: real 3D scenes rendered by Bloodshot (MIT), then used like any other clip
import { S, P, api, on, emit, commit, toast, fmt, clip } from './state.js';
import * as A from './actions.js';
import { esc, copyText } from './ui.js';
import { icon } from './icons.js';
import { BUNDLED } from './fonts.js';
import { pickFiles } from './panels.js';

const SCENES = [['title', '3D title'], ['vinyl', 'Record player'], ['frame', 'Picture on a wall'], ['phone', 'Phone'], ['model', 'Your 3D model'], ['orbs', 'Floating spheres'], ['bars', 'Moving towers'], ['helix', 'Twisted ribbon']];
const MATS = [['gold', 'Gold'], ['silver', 'Silver'], ['copper', 'Copper'], ['chrome', 'Chrome'], ['gloss', 'Glossy color'], ['matte', 'Matte color'], ['glass', 'Glass'], ['stone', 'Stone'], ['neon', 'Glowing']];
const LIGHT = [['studio', 'Studio'], ['warm', 'Warm'], ['cool', 'Cool'], ['noir', 'Dark'], ['bright', 'Bright']], CAM = [['sway', 'Gentle sway'], ['push', 'Move closer'], ['pull', 'Move away'], ['rise', 'Rise up'], ['still', 'Still']];
const START = { title: { material: 'gold', back: '#17212b', camera: 'push', dur: 3 }, vinyl: { material: 'gloss', color: '#1c1a19', color2: '#c8361c', back: '#f2b632', camera: 'still', dur: 3.6 }, frame: { material: 'gold', back: '#39424c', light: 'warm', camera: 'push', dur: 5 }, phone: { material: 'chrome', back: '#d9dee3', camera: 'still', dur: 5 }, model: { material: 'own', back: '#8fb8c9', color2: '#e8e2d6', camera: 'still', dur: 6 }, orbs: { material: 'glass', camera: 'still', dur: 5 }, bars: { material: 'gold', color: '#1f6f8b', back: '#0d1f2b', camera: 'still', dur: 5 }, helix: { material: 'gold', camera: 'still', dur: 5 } };
const base = () => ({ text: 'YOUR TITLE', font: 'Cinzel', spacing: 0, image: '', model: '', color: '#d9480f', color2: '#ffc83d', back: '#17212b', light: 'studio', energy: 1, zoom: 1, quality: 'good', at: .5, scale: 1280 });
const LOOPS = (s) => ['sway', 'still'].includes(s.camera);
let page, st = null, info = { ok: false, clips: [], jobs: [] }, models = [], tok = 0, tm = 0, busy = false, last = 0, poll = 0, known = new Set();

export function init3d() { page = document.getElementById('threedPage'); on('open3d', open); on('media', () => { if (shown()) fillImages(); }); }
const shown = () => page.classList.contains('show'), $ = s => page.querySelector(s);
async function open(o) {
  if (!st || o) st = { ...base(), ...(st || {}), ...START[o?.scene || 'title'], scene: 'title', ...(o || {}) }; if (o?.font && !BUNDLED.some(b => b.name === o.font)) st.font = 'Montserrat'; if (o?.text) st.text = o.text;
  page.classList.add('show'); render(); page.scrollTop = 0; await refresh(true); render(); models = await (await fetch('/api/models')).json().catch(() => []); if (st.scene === 'model') render(); look();
}
const close = () => page.classList.remove('show');
async function refresh(first) { try { info = await api.get('/api/3d'); } catch (e) { return; } if (first) info.jobs.forEach(j => j.status === 'done' && known.add(j.id)); drawJobs(); watch(); }
function watch() { clearTimeout(poll); if (info.jobs.some(j => ['queued', 'running'].includes(j.status))) poll = setTimeout(refresh, 1500); }

const opts = (l, v) => l.map(([k, n]) => `<option value="${k}"${k === v ? ' selected' : ''}>${n}</option>`).join('');
const sel = (k, l, o) => `<label class="ctl"><span>${l}</span><select data-k="${k}">${opts(o, st[k])}</select></label>`;
const rng = (k, l, a, b, s) => `<label class="ctl ln"><span style="width:78px">${l}</span><input type="range" data-k="${k}" min="${a}" max="${b}" step="${s}" value="${st[k]}"></label>`;
const colr = (k, l) => `<label class="ctl"><span>${l}</span><input type="color" data-k="${k}" value="${st[k]}"></label>`;
function size() { const p = P(), k = Math.min(1, st.scale / Math.max(p.width, p.height)); return [Math.round(p.width * k / 2) * 2, Math.round(p.height * k / 2) * 2]; }
function render() {
  const s = st.scene, own = s === 'model', colored = ['gloss', 'matte', 'glass', 'neon'].includes(st.material), img = ['vinyl', 'frame', 'phone'].includes(s), [w, h] = size(), y = page.scrollTop;
  const cols = [(colored || ['bars', 'orbs'].includes(s)) && !(own && st.material === 'own') ? colr('color', s === 'vinyl' ? 'Player' : 'Main color') : '', ['orbs', 'bars'].includes(s) || (s === 'helix' && colored) || own || (s === 'vinyl' && !st.image) ? colr('color2', { model: 'Stand', vinyl: 'Label' }[s] || 'Second color') : '', colr('back', s === 'frame' ? 'Wall' : 'Background')].filter(Boolean);
  page.innerHTML = `<div class="sp-head"><div><h1>${icon('cube', 24)} 3D studio</h1><p>Real 3D scenes with true light and reflections, rendered on this computer by Bloodshot.</p></div><button class="btn" data-x>${icon('x')} Back to editor</button></div>${note()}
  <div class="td-grid"><nav class="td-scenes">${SCENES.map(([k, n]) => `<button class="card${k === s ? ' on' : ''}" data-s="${k}"><img src="img3d/${k}.jpg" alt="">${n}</button>`).join('')}</nav>
  <section class="sp-card"><div class="td-view" style="aspect-ratio:${w}/${h};${h > w ? 'max-height:62vh;margin:0 auto' : ''}"><img id="tdImg" alt="Preview" src="img3d/${s}.jpg"><span id="tdMsg" hidden></span></div>
    <label class="td-look"><span>Look at</span><input type="range" data-k="at" min="0" max="1" step="0.02" value="${st.at}"></label>
    <div class="td-foot"><button class="btn primary big" id="tdGo" ${info.ok ? '' : 'disabled'}>${icon('cube', 17)} Render this clip</button><span class="hint" id="tdEst"></span></div><div id="tdJobs"></div></section>
  <section class="sp-card">${s === 'title' ? `<label class="ctl"><span>Words</span><textarea data-k="text" rows="2">${esc(st.text)}</textarea></label><label class="ctl"><span>Font</span><select data-k="font">${[...BUNDLED.map(b => b.name), 'Noto Sans Phoenician'].map(f => `<option${f === st.font ? ' selected' : ''} style="font-family:'${f}'">${f}</option>`).join('')}</select></label>${rng('spacing', 'Letter gap', -.05, .4, .01)}` : ''}
    ${img ? `<label class="ctl"><span>${s === 'vinyl' ? 'Label picture' : 'Picture'}</span><select data-k="image" id="tdPic"></select></label><button class="btn sm" id="tdUp">${icon('upload', 14)} Upload a picture</button>` : ''}
    ${own ? `<label class="ctl"><span>Model</span><select data-k="model">${models.length ? models.map(m => `<option${m === st.model ? ' selected' : ''}>${esc(m)}</option>`).join('') : '<option value="">Add one first</option>'}</select></label><button class="btn sm" id="tdMod">${icon('upload', 14)} Add a .glb or .obj file</button>` : ''}
    ${sel('material', { frame: 'Frame', vinyl: 'Player finish', phone: 'Phone finish', bars: 'Accents' }[s] || 'Material', own ? [['own', 'Its own colors'], ...MATS] : MATS)}<div class="td-cols">${cols.join('')}</div>
    <div class="row2">${sel('light', 'Light', LIGHT)}${sel('camera', 'Camera', CAM)}</div>${rng('energy', 'Movement', 0, 2, .05)}${rng('zoom', 'Closeness', .5, 2, .02)}
    <div class="row2"><label class="ctl"><span>Seconds</span><input type="number" data-k="dur" min="0.5" max="60" step="0.1" value="${st.dur}"></label>${sel('scale', 'Size', [[854, 'Small'], [1280, 'HD'], [1920, 'Full HD']].filter(([v]) => v === 854 || v <= Math.max(P().width, P().height)))}</div>${sel('quality', 'Quality', [['draft', 'Quick and grainy'], ['good', 'Good'], ['best', 'Best, slowest']])}
    <p class="hint" id="tdLoop"></p></section></div>
  ${info.clips?.length ? `<section class="sp-card" style="margin-top:16px"><h2>Ready-made clips</h2><p class="hint" style="margin-bottom:10px">Already rendered, and they repeat without a visible join. Good behind titles and long mixes.</p><div class="td-clips">${info.clips.map(c => `<div><video src="/clips3d/${encodeURIComponent(c)}.mp4" muted loop playsinline preload="metadata"></video><div class="row-btns"><span>${esc(c)}</span><button class="btn sm" data-c="${esc(c)}">Add</button></div></div>`).join('')}</div></section>` : ''}`;
  page.scrollTop = y; $('[data-x]').onclick = close; page.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { st = { ...st, ...base(), text: st.text, font: st.font, image: st.image, model: st.model, scale: st.scale, quality: st.quality, ...START[b.dataset.s], scene: b.dataset.s }; render(); look(); });
  page.querySelectorAll('[data-k]').forEach(e => { e.oninput = () => { const k = e.dataset.k; st[k] = ['range', 'number'].includes(e.type) || k === 'scale' ? +e.value : e.value; tail(); if (k !== 'quality' && k !== 'scale') look(500); }; e.onchange = () => { if (['material', 'image', 'scale'].includes(e.dataset.k)) render(); }; });
  $('#tdUp')?.addEventListener('click', () => pickFiles('image/*')); $('#tdMod')?.addEventListener('click', addModel); $('#tdGo').onclick = go; fillImages(); drawJobs(); tail();
  page.querySelectorAll('.td-clips video').forEach(v => { const d = v.parentNode; d.onpointerenter = () => v.play().catch(() => { }); d.onpointerleave = () => v.pause(); }); page.querySelectorAll('[data-c]').forEach(b => b.onclick = async () => { b.disabled = true; try { const m = await api.post('/api/3d/clip/' + encodeURIComponent(b.dataset.c)); S.media[m.id] = m; emit('media'); place(m.id, true); } catch (e) { toast(e.message); } b.disabled = false; });
  $('#tdCheck')?.addEventListener('click', async e => { e.target.disabled = true; e.target.textContent = 'Checking'; await api.post('/api/3d/check'); await refresh(); render(); if (info.ok) { toast('3D rendering is ready'); look(); } else toast('Still not ready'); }); $('#tdCopy')?.addEventListener('click', async () => toast(await copyText('wsl --install') ? 'Copied' : 'Select the command and copy it'));
  if (pic.key === key()) $('#tdImg').src = pic.url;
}
function note() {
  if (info.ok || !info.reason) return ''; if (info.reason !== 'wsl') return `<div class="td-note">${esc(info.reason)}</div>`;
  return `<div class="td-note"><b>One extra step on Windows.</b> Bloodshot runs inside Windows' own Linux feature, called WSL. Open the Start menu, type PowerShell, choose <b>Run as administrator</b>, and run <code>wsl --install</code>. Restart the computer, let Ubuntu finish setting up, then press Check again. The ready-made clips further down work without it.<br><button class="btn sm" id="tdCopy">${icon('copy', 14)} Copy the command</button> <button class="btn sm" id="tdCheck">Check again</button></div>`;
}
function fillImages() { const e = $('#tdPic'); if (!e) return; const l = Object.values(S.media).filter(m => m.type === 'image').sort((a, b) => b.added - a.added); e.innerHTML = `<option value="">${st.scene === 'vinyl' ? 'Plain label' : 'None'}</option>` + opts(l.map(m => [m.id, esc(m.name)]), st.image); }
function tail() {
  const l = $('#tdLoop'), e = $('#tdEst'); if (l) l.textContent = LOOPS(st) ? 'This one repeats without a visible join, so you can loop it.' : 'This camera move ends somewhere new, so it is best played once.';
  if (e) { const [w, h] = size(), n = Math.round(st.dur * 30), sp = { draft: 5, good: 12, best: 48 }[st.quality], pre = 640 / Math.max(w, h), t = last ? last * (1 / pre / pre) * (sp / 8) * n : 0; e.textContent = `${w} × ${h}, ${n} frames` + (t ? `. About ${t < 90 ? Math.ceil(t / 10) * 10 + ' seconds' : t < 5400 ? Math.ceil(t / 60) + ' minutes' : (t / 3600).toFixed(1) + ' hours'} on this computer` : ''); }
}
// ---------------------------------------------------------------- quick look: only the newest change is drawn
let pic = { key: '', url: '' }; const key = () => JSON.stringify([st, P().width, P().height], (k, v) => ['quality', 'scale'].includes(k) ? undefined : v), msg = t => { const m = $('#tdMsg'); if (m) { m.hidden = !t; m.textContent = t || ''; } };
function look(wait = 0) { clearTimeout(tm); if (info.ok) tm = setTimeout(draw, wait); }
async function draw() {
  if (busy) { tok++; return; } if (!shown()) return; if (st.scene === 'title' && !st.text.trim()) return msg('Type some words'); if (st.scene === 'model' && !st.model) return msg('Add a 3D model'); const k = key(); if (pic.key === k) return msg('');
  busy = true; const t = tok, [w, h] = size(); msg('Drawing'); try { const t0 = performance.now(), r = await fetch('/api/3d/still', { method: 'POST', body: JSON.stringify({ ...st, w, h }) }); if (!r.ok) throw new Error((await r.json()).error); const u = URL.createObjectURL(await r.blob()); if (pic.url) URL.revokeObjectURL(pic.url); pic = { key: k, url: u }; last = Math.max(.15, (performance.now() - t0) / 1000 - 1.1); const i = $('#tdImg'); if (i && key() === k) i.src = u; msg(''); tail(); } catch (e) { msg(e.message); }
  busy = false; if (t !== tok || key() !== k) look();
}
async function addModel() { const i = document.createElement('input'); i.type = 'file'; i.accept = '.glb,.obj'; i.onchange = async () => { const f = i.files[0]; if (!f) return; const r = await fetch('/api/models?name=' + encodeURIComponent(f.name), { method: 'POST', body: f }), j = await r.json(); if (!r.ok) return toast(j.error); const nw = j.find(x => !models.includes(x)); models = j; st.model = nw || j.find(x => x === f.name) || j[0]; render(); look(); }; i.click(); }
// ---------------------------------------------------------------- rendering
async function go() { const [w, h] = size(), nm = st.scene === 'title' ? '3D ' + st.text.split('\n')[0].trim().slice(0, 40) : SCENES.find(x => x[0] === st.scene)[1]; try { await api.post('/api/3d/render', { ...st, w, h, name: nm + (LOOPS(st) ? ' (loop)' : '') }); toast('Rendering. You can go back and keep editing'); refresh(); } catch (e) { toast(e.message, 5000); } }
function drawJobs() {
  for (const j of info.jobs) if (j.status === 'done' && !known.has(j.id)) { known.add(j.id); api.get('/api/media').then(l => { S.media = Object.fromEntries(l.map(m => [m.id, m])); emit('media'); }); if (!shown()) toast(`${j.name} is ready in Media`, 5000); }
  const g = $('#tdJobs'); if (!g) return; g.innerHTML = [...info.jobs].reverse().filter(j => j.status !== 'cancelled').slice(0, 6).map(j => `<div class="td-job"><div class="jtop"><b>${esc(j.name)}</b><span>${j.status === 'done' ? '' : j.status === 'running' ? `${j.done} of ${j.total} frames${j.eta ? ', about ' + fmt(j.eta) + ' left' : ''}` : j.status === 'queued' ? 'Waiting' : ''}</span></div>${j.status === 'running' ? `<div class="bar"><i style="width:${j.done / j.total * 100}%"></i></div>` : ''}${j.error ? `<small class="warn">${esc(j.error)}</small>` : ''}<div class="jbtns">${j.status === 'done' ? `<button class="btn sm primary" data-add="${j.media}" data-l="${/\(loop\)$/.test(j.name) ? 1 : ''}">Add to video</button>` : ['running', 'queued'].includes(j.status) ? `<button class="btn sm" data-stop="${j.id}">Stop</button>` : ''}</div></div>`).join('');
  g.querySelectorAll('[data-add]').forEach(b => b.onclick = () => place(b.dataset.add, !!b.dataset.l)); g.querySelectorAll('[data-stop]').forEach(b => b.onclick = async () => { await api.post('/api/3d/cancel/' + b.dataset.stop); refresh(); });
}
function place(id, loop) { if (!S.media[id]) return toast('That clip was removed from Media'); A.addMediaClip(id); const c = clip([...S.selected][0]); if (c && c.mediaId === id && loop) { c.loop = true; c.srcOut = S.media[id].duration; commit(); } close(); toast(loop ? 'Added. Drag its end to repeat it for as long as you like' : 'Added to your video', 4000); }
