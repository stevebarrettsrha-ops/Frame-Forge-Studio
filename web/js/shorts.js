// YouTube Shorts studio - a dedicated page for vertical 9:16 videos
import { S, P, api, on, emit, commit, toast, fmt, parseTime, uid, q, makeClip, newProject, resetHistory, saveNow, end, clamp } from './state.js';
import { exportProject, bestEncoder } from './exporter.js';
import { pickFiles, uniqueName, loadProject } from './panels.js';
import { esc } from './ui.js';
import { draw, card } from './previews.js';
import { icon } from './icons.js';

const SW = 1080, SH = 1920, MAX_SHORT = 180;
let page;

export function initShorts() {
  page = document.getElementById('shortsPage');
  on('openShorts', open);
  on('media', () => { if (page.classList.contains('show') && !page.contains(document.activeElement)) render(); });
}

export function open() { page.classList.add('show'); render(); }
function close() { page.classList.remove('show'); }


let renderTok = 0;
async function render() {
  const tok = ++renderTok;
  const vids = Object.values(S.media).filter(m => m.type === 'video').sort((a, b) => b.added - a.added);
  const auds = Object.values(S.media).filter(m => m.type === 'audio');
  let mine = [];
  try {
    const list = await api.get('/api/projects');
    mine = list.filter(x => x.name.startsWith('Short') || x.name.includes('Short')).slice(0, 12);
  } catch (e) { }
  if (tok !== renderTok) return;
  const opt = (arr, none) => (none ? `<option value="">${none}</option>` : '') + arr.map(m => `<option value="${m.id}">${esc(m.name)} (${fmt(m.duration)})</option>`).join('');
  page.innerHTML = `
  <div class="sp-head">
    <div><h1>${icon('phone', 24)} Shorts</h1><p>Vertical 9:16 videos for YouTube Shorts, TikTok and Reels.</p></div>
    <button class="btn" data-x>${icon('x')} Back to editor</button>
  </div>
  <div class="sp-grid">
    <section class="sp-card sp-wide">
      <h2>${icon('wand')} Turn a long video into Shorts</h2>
      <div class="sp-form">
        <div class="sp-col">
          <label class="ctl"><span>Video</span><select id="shV">${opt(vids) || '<option value="">Upload a video first</option>'}</select></label>
          <button class="btn sm" id="shUp">${icon('upload', 15)} Upload a video</button>
          <div class="row2">
            <label class="ctl"><span>Start at (m:ss)</span><input type="text" id="shStart" value="0:00"></label>
            <label class="ctl"><span>Length of each Short</span><select id="shLen">${[15, 30, 45, 60, 90, 120, 180].map(s => `<option value="${s}"${s === 60 ? ' selected' : ''}>${s < 60 ? s + ' seconds' : s / 60 + ' min'}</option>`).join('')}</select></label>
          </div>
          <label class="ctl"><span>How many</span><select id="shCount"><option value="1">One Short</option><option value="all">Cut the whole video into Shorts (Part 1, 2, 3…)</option></select></label>
          <label class="ctl"><span>Layout</span></label>
          <div class="layouts">
            ${[['blur', 'Blurred background', 'Whole video, blurred copy behind'], ['fill', 'Fill screen', 'Crops the sides'],
      ['top', 'Video + caption', 'Video on top, big text below'], ['color', 'Color background', 'Whole video on a color']].map(([k, n, d], i) =>
      `<label class="lay"><input type="radio" name="lay" value="${k}" ${i === 0 ? 'checked' : ''}><i class="lay-${k}"></i><b>${n}</b><small>${d}</small></label>`).join('')}
          </div>
        </div>
        <div class="sp-col">
          <label class="ctl"><span>Hook title at the top (optional)</span><input type="text" id="shHook" placeholder="e.g. Wait for the end 😮"></label>
          <label class="ctl"><span>Captions, one line each (optional)</span><textarea id="shCaps" rows="4" placeholder="Type or paste your script.&#10;Each line becomes a caption,&#10;spread evenly over the Short."></textarea></label>
          <div class="row2">
            <label class="ctl"><span>Background music</span><select id="shMu">${opt(auds, 'None')}</select></label>
            <label class="ctl"><span>Background color</span><input type="color" id="shBg" value="#111118"></label>
          </div>
          <label class="ctl chk"><input type="checkbox" id="shExport"><span>Export them all straight away (1080×1920 MP4)</span></label>
          <button class="btn primary wide big" id="shGo">${icon('wand')} Make Short</button>
        </div>
      </div>
    </section>

    <section class="sp-card">
      <h2>${icon('plus')} Start from scratch</h2>
      <button class="sp-big" id="shBlank"><span class="phone"></span><b>Blank Short</b><small>Empty 9:16 canvas</small></button>
      <h3>Good to know</h3>
      <ul class="sp-tips">
        <li>Size <b>1080 × 1920</b>, 30 or 60 fps.</li>
        <li>Shorts can be up to <b>3 minutes</b>; under 60 s often keeps viewers to the end.</li>
        
        <li>Keep text out of the <b>safe zones</b>; turn them on with the ${icon('phone', 14)} button under the canvas.</li>
      </ul>
    </section>

    <section class="sp-card sp-wide">
      <h2>${icon('sparkles')} Templates</h2>
      <p class="hint">Drag your own photos and videos onto the gray boxes.</p>
      <div class="tpl-grid">${TEMPLATES.map((t, i) => `<button class="tpl" data-tpl="${i}"><canvas width="108" height="192"></canvas><b>${t.name}</b><small>${t.desc}</small></button>`).join('')}</div>
    </section>

    <section class="sp-card">
      <h2>${icon('folder')} Your Shorts</h2>
      <div class="plist">${mine.map(x => `<div class="li" data-open="${esc(x.name)}">${icon('phone', 16)}<div><b>${esc(x.name)}</b><small>${new Date(x.modified * 1000).toLocaleString()}</small></div></div>`).join('') || '<div class="empty small">Shorts you make will show up here.</div>'}</div>
    </section>
  </div>`;
  page.querySelector('[data-x]').onclick = close;
  page.querySelector('#shUp').onclick = () => pickFiles('video/*');
  page.querySelector('#shBlank').onclick = () => blank();
  page.querySelectorAll('[data-tpl]').forEach(b => { const t = TEMPLATES[+b.dataset.tpl]; b.onclick = () => fromTemplate(t); let p; card(b.querySelector('canvas'), (cv, x) => { if (!p) { p = shortProject('x'); t.build(p); spread(p); } draw(cv, p.clips, x === null ? 2.2 : x % 8, { w: SW, h: SH, tracks: p.tracks, bg: p.bg, big: 1.3 }); }); });
  page.querySelectorAll('[data-open]').forEach(d => d.onclick = () => { close(); emit('openProjectByName', d.dataset.open); });
  const cnt = page.querySelector('#shCount'), go = page.querySelector('#shGo');
  cnt.onchange = () => { go.innerHTML = `${icon('wand')} ${cnt.value === 'all' ? 'Make all Shorts' : 'Make Short'}`; };
  go.onclick = () => fromLongVideo();
}

// ------------------------------------------------------------------ helpers
function shortProject(name, bg = '#111118') {
  const p = newProject(name, SW, SH);
  p.bg = bg;
  p.tracks = [{ id: 'main', kind: 'video', name: 'Main' }, { id: 'shL1', kind: 'video', name: 'Layer 1' },
    { id: 'shTx', kind: 'text', name: 'Text' }, { id: 'shCp', kind: 'text', name: 'Captions' }, { id: 'shMu', kind: 'audio', name: 'Music' }];
  return p;
}
const T = (p, i) => ['main', 'shL1', 'shTx', 'shCp', 'shMu'][i];
async function loadIntoEditor(p) { await loadProject(p); close(); }

function hookText(text, start, dur) {
  return makeClip('text', { text, start, dur, font: 'Archivo Black', size: 74, color: '#111111', bgOn: true, bg: '#ffd400', bgOpacity: 1,
    y: -620, animIn: 'pop', animOut: 'none', animDur: 0.4, name: 'Hook' });
}
function captionClips(lines, start, dur) {
  const ls = lines.map(s => s.trim()).filter(Boolean);
  if (!ls.length) return [];
  const each = dur / ls.length;
  return ls.map((t, i) => makeClip('text', { text: t, start: q(start + i * each), dur: q(each), font: 'Archivo Black', size: 70, color: '#ffffff',
    strokeW: 6, stroke: '#000000', y: 330, animIn: 'pop', animOut: 'none', animDur: 0.2, name: 'Caption' }));
}

// ------------------------------------------------------------------ long video -> Shorts
async function fromLongVideo() {
  const vid = page.querySelector('#shV').value;
  const m = S.media[vid];
  if (!m) return toast('Upload or pick a video first');
  const start = Math.max(0, parseTime(page.querySelector('#shStart').value) ?? 0);
  const len = +page.querySelector('#shLen').value;
  const all = page.querySelector('#shCount').value === 'all';
  const lay = page.querySelector('input[name=lay]:checked').value;
  const hook = page.querySelector('#shHook').value.trim();
  const caps = page.querySelector('#shCaps').value.split('\n');
  const mu = page.querySelector('#shMu').value;
  const bg = page.querySelector('#shBg').value;
  const doExport = page.querySelector('#shExport').checked;
  if (start >= m.duration - 0.5) return toast('The start time is past the end of the video');
  const parts = [];
  for (let t = start; t < m.duration - 0.5; t += len) { parts.push([t, Math.min(len, m.duration - t)]); if (!all) break; }
  if (parts.length > 60) return toast(`That would make ${parts.length} Shorts - pick a longer length or a later start`);
  const base = (m.name.replace(/\.[^.]+$/, '') + ' Short').replace(/[^\w\- .]/g, '').trim();
  const made = [];
  for (let i = 0; i < parts.length; i++) {
    const [s0, d0] = parts[i];
    const d = q(Math.min(d0, MAX_SHORT));
    const name = await uniqueName(parts.length > 1 ? `${base} - Part ${i + 1}` : base);
    const p = shortProject(name, bg);
    buildLayout(p, m, lay, s0, d);
    const hk = hook ? (parts.length > 1 ? `${hook}\nPart ${i + 1}` : hook) : (parts.length > 1 ? `Part ${i + 1}` : '');
    if (hk) { const h = hookText(hk, 0, d); h.trackId = T(p, 2); p.clips.push(h); }
    if (caps.some(x => x.trim()) && parts.length === 1) for (const c of captionClips(caps, 0, d)) { c.trackId = T(p, 3); p.clips.push(c); }
    if (mu) {
      const am = S.media[mu];
      const a = makeClip('audio', { mediaId: mu, name: am.name, start: 0, dur: d, loop: d > am.duration, srcOut: am.duration, volume: 0.25, afadeOut: 1.5 });
      a.trackId = T(p, 4); p.clips.push(a);
    }
    await api.put('/api/projects/' + encodeURIComponent(name), p);
    made.push(p);
  }
  if (doExport) {
    for (const p of made) await exportProject(p, { name: p.name, format: 'mp4', resolution: 1080, quality: 'good', encoder: bestEncoder() });
    toast(`${made.length} Short${made.length > 1 ? 's' : ''} added to the export queue`, 5000);
  } else toast(made.length > 1 ? `Created ${made.length} Shorts - opening Part 1` : 'Short created');
  await loadIntoEditor(made[0]);
}

function buildLayout(p, m, lay, s0, d) {
  const v = (props) => makeClip('video', { mediaId: m.id, name: m.name, start: 0, dur: d, srcIn: s0, ...props });
  if (lay === 'fill') {
    const c = v({ fit: 'cover' }); c.trackId = T(p, 0); p.clips.push(c);
  } else if (lay === 'blur') {
    const back = v({ fit: 'cover', volume: 0, adj: { brightness: 0.65, contrast: 1, saturation: 1.1, hue: 0, temp: 0, sepia: 0, gray: 0, invert: 0, blur: 28, sharpen: 0, vignette: 0.3 }, name: m.name + ' (background)' });
    back.trackId = T(p, 0); p.clips.push(back);
    const front = v({ fit: 'contain' }); front.trackId = T(p, 1); p.clips.push(front);
  } else if (lay === 'top') {
    const bgc = makeClip('color', { color: p.bg, start: 0, dur: d, fit: 'stretch' }); bgc.trackId = T(p, 0); p.clips.push(bgc);
    const ar = m.width && m.height ? m.width / m.height : 16 / 9, want = SW / (SH * 0.5);
    const crop = ar > want ? { l: (1 - want / ar) / 2, r: (1 - want / ar) / 2, t: 0, b: 0 } : { t: (1 - ar / want) / 2, b: (1 - ar / want) / 2, l: 0, r: 0 };
    const top = v({ fit: 'contain', crop, y: -SH / 4 }); top.trackId = T(p, 1); p.clips.push(top);
    const cap = makeClip('text', { text: 'Write your caption here', start: 0, dur: d, font: 'Archivo Black', size: 80, color: '#ffffff', y: SH / 4 - 60, animIn: 'slideUp', animOut: 'none', name: 'Caption' });
    cap.trackId = T(p, 2); p.clips.push(cap);
  } else {
    const bgc = makeClip('color', { color: p.bg, start: 0, dur: d, fit: 'stretch' }); bgc.trackId = T(p, 0); p.clips.push(bgc);
    const c = v({ fit: 'contain', mask: 'rounded', maskR: 0.08, scale: 0.94 }); c.trackId = T(p, 1); p.clips.push(c);
  }
}

// ------------------------------------------------------------------ blank & templates
async function blank() {
  const p = shortProject(await uniqueName('Short ' + new Date().toLocaleDateString().replace(/\//g, '-')));
  const bg = makeClip('color', { color: '#111118', start: 0, dur: 15, fit: 'stretch' }); bg.trackId = T(p, 0); p.clips.push(bg);
  await loadIntoEditor(p);
  toast('Blank Short ready');
}

const slot = (props) => makeClip('color', { color: '#c9ccd6', fit: 'stretch', name: 'Placeholder', ...props });
const txt = (text, props) => makeClip('text', { text, font: 'Archivo Black', size: 90, color: '#ffffff', animIn: 'pop', animOut: 'fade', animDur: 0.4, ...props });

const TEMPLATES = [
  { name: 'Hook + video', desc: 'Big hook, full-screen clip, captions', bg: 'linear-gradient(160deg,#ffd400,#ff7a00)', icon: '😮',
    build: p => {
      p.clips.push(Object.assign(slot({ start: 0, dur: 15 }), { trackId: T(p, 0) }));
      p.clips.push(Object.assign(hookText('Wait for it', 0, 15), { trackId: T(p, 2) }));
      captionClips(['This is your caption', 'Swap in your own words', 'Keep lines short'], 0, 15).forEach(c => p.clips.push(Object.assign(c, { trackId: T(p, 3) })));
    } },
  { name: 'Quote card', desc: 'Elegant quote with slow zoom', bg: 'linear-gradient(160deg,#1e1e2f,#4b2a7a)', icon: '❝',
    build: p => {
      p.clips.push(Object.assign(makeClip('color', { color: '#1e1e2f', start: 0, dur: 8, fit: 'stretch' }), { trackId: T(p, 0) }));
      p.clips.push(Object.assign(txt('"Small steps every day\nadd up to big results."', { start: 0.3, dur: 7.7, font: 'Playfair Display', italic: true, bold: false, size: 78, motion: 'zoomIn', animIn: 'fade', animDur: 1 }), { trackId: T(p, 2) }));
      p.clips.push(Object.assign(txt('Your Name', { start: 1.2, dur: 6.8, font: 'Poppins', bold: false, size: 48, color: '#cbb6ff', y: 260, animIn: 'slideUp' }), { trackId: T(p, 3) }));
    } },
  { name: 'Top 5 countdown', desc: '5 → 1 with titles and slides', bg: 'linear-gradient(160deg,#00c4cc,#5a4ff3)', icon: '5️⃣',
    build: p => {
      for (let i = 0; i < 5; i++) {
        const s = i * 3;
        const sl = slot({ start: s, dur: 3, color: ['#c9ccd6', '#bfc4d1', '#c9ccd6', '#bfc4d1', '#c9ccd6'][i] });
        if (i) sl.transIn = { type: 'slideup', dur: 0.4 };
        sl.trackId = T(p, 0); p.clips.push(sl);
        p.clips.push(Object.assign(txt(`#${5 - i}`, { start: s, dur: 3, size: 220, color: '#ffd400', strokeW: 8, stroke: '#000', y: -560, animIn: 'stomp', animOut: 'none', animDur: 0.35 }), { trackId: T(p, 2) }));
        p.clips.push(Object.assign(txt(`Item name ${5 - i}`, { start: s + 0.3, dur: 2.7, size: 72, strokeW: 6, stroke: '#000', y: 520, animIn: 'slideUp', animOut: 'none' }), { trackId: T(p, 3) }));
      }
    } },
  { name: 'Photo dump', desc: '6 photos with quick transitions', bg: 'linear-gradient(160deg,#ff66c4,#ffbd59)', icon: '📸',
    build: p => {
      const tr = ['slideleft', 'circleopen', 'wipeup', 'zoomin', 'radial'];
      for (let i = 0; i < 6; i++) {
        const sl = slot({ start: i * 1.5, dur: 1.5, motion: i % 2 ? 'zoomOut' : 'zoomIn', color: i % 2 ? '#bfc4d1' : '#c9ccd6' });
        if (i) sl.transIn = { type: tr[(i - 1) % tr.length], dur: 0.4 };
        sl.trackId = T(p, 0); p.clips.push(sl);
      }
      p.clips.push(Object.assign(txt('photo dump', { start: 0, dur: 9, font: 'Pacifico', bold: false, size: 150, y: -650, shadow: 1, animIn: 'slideDown' }), { trackId: T(p, 2) }));
    } },
  { name: 'Before / After', desc: 'Two clips stacked with labels', bg: 'linear-gradient(180deg,#7ed957 50%,#ff5757 50%)', icon: '↕',
    build: p => {
      p.clips.push(Object.assign(makeClip('color', { color: '#111118', start: 0, dur: 10, fit: 'stretch' }), { trackId: T(p, 0) }));
      const g1 = uid('g'), g2 = uid('g');
      p.clips.push(Object.assign(slot({ start: 0, dur: 10, sy: 0.49, y: -480, animIn: 'slideRight', groupId: g1 }), { trackId: T(p, 1) }));
      p.tracks.splice(2, 0, { id: 'shL2', kind: 'video', name: 'Layer 2' });
      p.clips.push(Object.assign(slot({ start: 1, dur: 9, sy: 0.49, y: 480, color: '#bfc4d1', animIn: 'slideLeft', groupId: g2 }), { trackId: 'shL2' }));
      p.clips.push(Object.assign(txt('BEFORE', { start: 0, dur: 10, size: 70, bgOn: true, bg: '#000', bgOpacity: 0.6, y: -880, animIn: 'slideRight', groupId: g1 }), { trackId: T(p, 2) }));
      p.clips.push(Object.assign(txt('AFTER', { start: 1, dur: 9, size: 70, bgOn: true, bg: '#d9480f', bgOpacity: 0.9, y: 80, animIn: 'slideLeft', groupId: g2 }), { trackId: T(p, 3) }));
    } },
  { name: 'How-to steps', desc: 'Title and 3 steps that pop in', bg: 'linear-gradient(160deg,#38b6ff,#0f3d3e)', icon: '①',
    build: p => {
      p.clips.push(Object.assign(slot({ start: 0, dur: 12, motion: 'zoomIn', adj: { brightness: 0.6, contrast: 1, saturation: 1, hue: 0, temp: 0, sepia: 0, gray: 0, invert: 0, blur: 0, sharpen: 0, vignette: 0.4 } }), { trackId: T(p, 0) }));
      p.clips.push(Object.assign(txt('How to … in 3 steps', { start: 0, dur: 12, size: 84, bgOn: true, bg: '#d9480f', bgOpacity: 0.95, y: -680, animIn: 'slideDown', animOut: 'none' }), { trackId: T(p, 2) }));
      ['1. First step', '2. Second step', '3. Third step'].forEach((t, i) =>
        p.clips.push(Object.assign(txt(t, { start: 1 + i * 3, dur: 11 - i * 3, size: 64, align: 'left', x: -120, y: -200 + i * 170, bold: true, animIn: 'slideLeft', animOut: 'none' }), { trackId: T(p, 3 + 0) })));
    } },
];

async function fromTemplate(t) {
  const p = shortProject(await uniqueName(`Short - ${t.name}`));
  t.build(p);
  spread(p);
  await loadIntoEditor(p);
  toast('Drag your photos or videos onto the gray boxes', 5000);
}

function spread(p) {
  // captions/steps may overlap on one track - spread them over extra text tracks
  const byT = {};
  for (const c of [...p.clips].sort((a, b) => a.start - b.start)) {
    const list = byT[c.trackId] ||= [];
    if (list.some(o => o.start < end(c) - 1e-6 && end(o) > c.start + 1e-6)) {
      const tr = p.tracks.find(x => x.id === c.trackId);
      let alt = p.tracks.find(x => x.kind === tr.kind && x !== tr && x.id !== 'main' && !(byT[x.id] || []).some(o => o.start < end(c) - 1e-6 && end(o) > c.start + 1e-6));
      if (!alt) { alt = { id: uid('t'), kind: tr.kind, name: tr.kind === 'text' ? 'Text' : 'Layer' }; p.tracks.push(alt); }
      c.trackId = alt.id; (byT[alt.id] ||= []).push(c);
    } else list.push(c);
  }
}
