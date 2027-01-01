// Music Video Studio - turn a playlist into a music video / mix with animated visuals
import { S, P, api, on, emit, commit, toast, fmt, uid, q, makeClip, newProject, resetHistory, saveNow, end } from './state.js';
import { pickFiles, uniqueName, loadProject } from './panels.js';
import { esc, modal, copyText } from './ui.js';
import { draw } from './previews.js';
import { loadUsed } from './fonts.js';
import { icon } from './icons.js';

let page, picked = null;
const opt = {
  title: 'MY PLAYLIST MIX', subtitle: 'YOUR CHANNEL NAME', theme: 'gold', size: 'yt', xfade: 0,
  vinyl: true, ecg: true, wave: false, bars: false, particles: true, dotgrid: true, progress: false, circle: false, confetti: false, songTitles: true, mixTitle: true,
  spell: true, upper: true, label: '', bgKind: 'color', bgMedia: '', bgBlur: true,
};

export const THEMES = {
  gold: { name: 'Gold vinyl', bg: '#ffc800', ink: '#111111', accent: '#ff6a2c', ring: '#ffd02a', disc: '#111111' },
  midnight: { name: 'Midnight neon', bg: '#0d0f1a', ink: '#5ef2ff', accent: '#ff4fd8', ring: '#1d2240', disc: '#0a0a0a' },
  sunset: { name: 'Sunset radio', bg: '#ff7a59', ink: '#2b0f2f', accent: '#fff3b0', ring: '#ff9a7a', disc: '#1a0f1a' },
  mint: { name: 'Fresh mint', bg: '#c9f2e3', ink: '#0f3d3e', accent: '#ff5757', ring: '#aeead3', disc: '#102a2a' },
  paper: { name: 'Paper', bg: '#f4ede4', ink: '#222222', accent: '#c0392b', ring: '#e8dccb', disc: '#151515' },
  ember: { name: 'Ember', bg: '#1c1210', ink: '#ffb08f', accent: '#ff6a35', ring: '#3a221b', disc: '#0b0706' },
  ocean: { name: 'Deep sea', bg: '#0b3a53', ink: '#c7f0ff', accent: '#ffd166', ring: '#125171', disc: '#04161f' },
  rose: { name: 'Rose', bg: '#f3b6c0', ink: '#4a1626', accent: '#a81f45', ring: '#f9d2d8', disc: '#2b0c16' },
  mono: { name: 'Black and white', bg: '#111111', ink: '#ffffff', accent: '#ffffff', ring: '#2a2a2a', disc: '#000000' },
  royal: { name: 'Royal', bg: '#2a1b5c', ink: '#ffd400', accent: '#ffffff', ring: '#3b2a7a', disc: '#0c0820' },
};

export function initMusic() {
  page = document.getElementById('musicPage');
  on('openMusic', open);
  on('media', () => { if (page.classList.contains('show') && !page.contains(document.activeElement)) render(); });
}
function open() { page.classList.add('show'); render(); }
function close() { page.classList.remove('show'); }

// ------------------------------------------------------------------ text helpers
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
export function numWords(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + numWords(n % 100) : '');
  if (n < 10000) return numWords(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + numWords(n % 1000) : '');
  return String(n);
}
export function songTitle(name, spell, upper) {
  let t = name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').replace(/^\d+\s*[.)\-–]\s*/, '').replace(/\s+/g, ' ').trim();
  if (spell) t = t.replace(/\d+/g, d => numWords(+d)).replace(/\b\w/g, ch => ch.toUpperCase());
  return upper ? t.toUpperCase() : t;
}
const stamp = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + String(x).padStart(2, '0'); };
export function chaptersFor(proj) {
  const songs = proj.clips.filter(c => c.type === 'audio' && c.songTitle).sort((a, b) => a.start - b.start);
  return songs.map((c, i) => `${stamp(i === 0 ? 0 : c.start)} ${c.songTitle}`).join('\n');
}

// ------------------------------------------------------------------ page
function audios() { return Object.values(S.media).filter(m => m.type === 'audio').sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); }

function render() {
  const all = audios();
  if (!picked) picked = all.map(m => m.id);
  picked = picked.filter(id => S.media[id]);
  const imgs = Object.values(S.media).filter(m => m.type === 'image'), vids = Object.values(S.media).filter(m => m.type === 'video');
  const total = picked.reduce((a, id) => a + (S.media[id]?.duration || 0), 0) - Math.max(0, picked.length - 1) * opt.xfade;
  const th = THEMES[opt.theme];
  const ck = (k, n) => `<label class="ctl chk"><input type="checkbox" data-o="${k}" ${opt[k] ? 'checked' : ''}><span>${n}</span></label>`;
  page.innerHTML = `
  <div class="sp-head">
    <div><h1>${icon('disc', 24)} Music video</h1><p>Turn your songs into a music video or a mix of up to 12 hours.</p></div>
    <div class="row-btns"><button class="btn" id="mvChap">${icon('copy', 15)} YouTube chapters</button><button class="btn" data-x>${icon('x')} Back to editor</button></div>
  </div>
  <div class="mv-grid">
    <section class="sp-card">
      <h2>${icon('music')} Songs <small class="mv-total">${picked.length} songs · ${fmt(Math.max(0, total))}</small></h2>
      <div class="row2"><button class="btn sm" id="mvUp">${icon('upload', 15)} Upload songs</button><button class="btn sm" id="mvAll">${picked.length === all.length ? 'Untick all' : 'Tick all'}</button></div>
      <div class="mv-songs">${all.map(m => {
        const i = picked.indexOf(m.id);
        return `<div class="mv-song${i < 0 ? ' off' : ''}" data-id="${m.id}"><input type="checkbox" ${i >= 0 ? 'checked' : ''}>
          <span class="mv-n">${i >= 0 ? i + 1 : ''}</span><div class="mv-t"><b>${esc(m.name)}</b><small>${esc(songTitle(m.name, opt.spell, opt.upper))}</small></div>
          <span class="mv-d">${fmt(m.duration)}</span>
          ${i >= 0 ? `<button data-mv="up" title="Move up">${icon('up', 14)}</button><button data-mv="down" title="Move down">${icon('down', 14)}</button>` : ''}</div>`;
      }).join('') || '<div class="empty">Upload your songs (MP3, WAV, M4A…) to start.</div>'}</div>
      <label class="ctl"><span>Blend songs together (crossfade)</span><input type="range" data-o="xfade" min="0" max="6" step="0.5" value="${opt.xfade}"><output>${opt.xfade ? opt.xfade + 's' : 'Off'}</output></label>
    </section>

    <section class="sp-card">
      <h2>${icon('palette')} Look</h2>
      <canvas id="mvPrev" width="800" height="450" style="${opt.size === 'yt' ? '' : 'width:240px;margin:0 auto 12px'}"></canvas><div class="mv-themes">${Object.entries(THEMES).map(([k, t]) => `<button class="mv-theme${opt.theme === k ? ' on' : ''}" data-theme="${k}">
        <span class="mv-mock" style="background:${t.bg}"><i style="background:${t.disc};box-shadow:0 0 0 3px ${t.ring}"></i></span>${t.name}</button>`).join('')}</div>
      <div class="row2">
        <label class="ctl"><span>Mix title</span><input type="text" data-o="title" value="${esc(opt.title)}"></label>
        <label class="ctl"><span>Subtitle / channel</span><input type="text" data-o="subtitle" value="${esc(opt.subtitle)}"></label>
      </div>
      <div class="row2">
        <label class="ctl"><span>Vinyl center picture</span><select data-o="label"><option value="">None</option>${imgs.map(m => `<option value="${m.id}"${opt.label === m.id ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
        <label class="ctl"><span>Background</span><select data-o="bgKind"><option value="color"${opt.bgKind === 'color' ? ' selected' : ''}>Theme color</option><option value="image"${opt.bgKind === 'image' ? ' selected' : ''}>A photo</option><option value="video"${opt.bgKind === 'video' ? ' selected' : ''}>A video (looped)</option></select></label>
      </div>
      ${opt.bgKind !== 'color' ? `<div class="row2"><label class="ctl"><span>${opt.bgKind === 'image' ? 'Photo' : 'Video'}</span><select data-o="bgMedia">${(opt.bgKind === 'image' ? imgs : vids).map(m => `<option value="${m.id}"${opt.bgMedia === m.id ? ' selected' : ''}>${esc(m.name)}</option>`).join('') || '<option value="">Upload one first</option>'}</select></label>${ck('bgBlur', 'Soft blur')}</div>` : ''}
      <h3>Animated pieces</h3>
      <div class="mv-checks">${ck('vinyl', 'Spinning vinyl')}${ck('ecg', 'Heartbeat line')}${ck('wave', 'Sound wave')}${ck('bars', 'Spectrum bars')}${ck('circle', 'Spectrum ring')}${ck('confetti', 'Bokeh lights')}${ck('particles', 'Floating dots')}${ck('dotgrid', 'Dot grid')}${ck('progress', 'Song progress dot')}${ck('mixTitle', 'Mix title at top')}${ck('songTitles', 'Song name for each track')}</div>
      <h3>Song names</h3>
      <div class="mv-checks">${ck('spell', 'Spell numbers as words (49 → Forty Nine)')}${ck('upper', 'CAPITAL LETTERS')}</div>
      <h3>Size</h3>
      <div class="seg small"><button data-size="yt" class="${opt.size === 'yt' ? 'on' : ''}">YouTube 16:9</button><button data-size="short" class="${opt.size === 'short' ? 'on' : ''}">Shorts / Reels 9:16</button></div>
      <button class="btn primary wide big" id="mvGo" ${picked.length ? '' : 'disabled'}>${icon('wand')} Make music video (${fmt(Math.max(0, total))})</button>
    </section>
  </div>`;
  page.querySelector('[data-x]').onclick = close;
  page.querySelector('#mvUp').onclick = () => pickFiles('audio/*');
  page.querySelector('#mvAll').onclick = () => { picked = picked.length === all.length ? [] : all.map(m => m.id); render(); };
  page.querySelector('#mvChap').onclick = () => showChapters(P());
  page.querySelectorAll('.mv-song').forEach(row => {
    row.querySelector('input').onchange = e => { const id = row.dataset.id; picked = e.target.checked ? [...picked, id] : picked.filter(x => x !== id); render(); };
    row.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => {
      const i = picked.indexOf(row.dataset.id), j = i + (b.dataset.mv === 'up' ? -1 : 1);
      if (j < 0 || j >= picked.length) return;
      [picked[i], picked[j]] = [picked[j], picked[i]]; render();
    });
  });
  page.querySelectorAll('[data-theme]').forEach(b => b.onclick = () => { opt.theme = b.dataset.theme; render(); });
  page.querySelectorAll('[data-size]').forEach(b => b.onclick = () => { opt.size = b.dataset.size; render(); });
  page.querySelectorAll('[data-o]').forEach(inp => {
    const k = inp.dataset.o;
    inp.addEventListener(inp.type === 'text' ? 'input' : 'change', () => {
      opt[k] = inp.type === 'checkbox' ? inp.checked : inp.type === 'range' ? +inp.value : inp.value;
      inp.type === 'text' ? preview() : render();
    });
    if (inp.type === 'range') inp.addEventListener('input', () => { inp.nextElementSibling.textContent = +inp.value ? inp.value + 's' : 'Off'; });
  });
  page.querySelector('#mvGo').onclick = build; preview();
}

// ------------------------------------------------------------------ build the project
async function build() {
  const songs = picked.map(id => S.media[id]).filter(Boolean);
  if (!songs.length) return toast('Tick at least one song');
  const p = compose(songs, await uniqueName((opt.title || 'Music video').slice(0, 60)));
  S.magnetic = false; await loadProject(p); emit('fit'); close();
  toast(`Music video ready: ${songs.length} song${songs.length > 1 ? 's' : ''}`, 4000);
  if (songs.length > 1) setTimeout(() => showChapters(p), 400);
}
function compose(songs, name) {
  const L = opt.size === 'yt', W = L ? 1920 : 1080, H = L ? 1080 : 1920;
  const t = THEMES[opt.theme];
  const p = newProject(name, W, H);
  p.bg = t.bg;
  const tr = (id, kind, nm) => ({ id, kind, name: nm });
  p.tracks = [tr('main', 'video', 'Main'), tr('mvBack', 'video', 'Lines'), tr('mvBokeh', 'video', 'Lights'), tr('mvBars', 'video', 'Bars'), tr('mvRing', 'video', 'Ring'), tr('mvVinyl', 'video', 'Vinyl'),
    tr('mvFx', 'video', 'Dots'), tr('mvDeco', 'video', 'Details'), tr('mvTitle', 'text', 'Title'), tr('mvSub', 'text', 'Subtitle'),
    tr('mvSong', 'text', 'Song names'), tr('mvA1', 'audio', 'Songs A'), tr('mvA2', 'audio', 'Songs B')];
  // songs, alternating two tracks so they can crossfade
  const xf = opt.xfade;
  let at = 0;
  const starts = [];
  songs.forEach((m, i) => {
    const title = songTitle(m.name, opt.spell, opt.upper);
    const a = makeClip('audio', { mediaId: m.id, name: m.name, start: q(at), dur: q(m.duration), songTitle: title,
      afadeIn: i && xf ? xf : 0, afadeOut: i < songs.length - 1 && xf ? xf : 0, trackId: i % 2 ? 'mvA2' : 'mvA1' });
    p.clips.push(a); starts.push([a.start, a.dur, title]);
    at = q(at + m.duration - (i < songs.length - 1 ? xf : 0));
  });
  const total = q(at);
  const add = (type, props, track) => { const c = makeClip(type, { start: 0, dur: total, ...props }); c.trackId = track; p.clips.push(c); return c; };
  // background
  if (opt.bgKind !== 'color' && S.media[opt.bgMedia]) {
    const bm = S.media[opt.bgMedia];
    const blur = opt.bgBlur ? { brightness: 0.75, contrast: 1, saturation: 1, hue: 0, temp: 0, sepia: 0, gray: 0, invert: 0, blur: 16, sharpen: 0, vignette: 0.35 } : undefined;
    add(bm.type, { mediaId: bm.id, name: bm.name, fit: 'cover', volume: 0, ...(bm.type === 'video' ? { loop: true, srcOut: bm.duration } : {}), ...(blur ? { adj: blur } : {}) }, 'main');
  } else add('color', { color: t.bg, fit: 'stretch', name: 'Background' }, 'main');
  const vy = L ? 0 : -120;
  if (opt.ecg) add('viz', { viz: 'ecg', name: 'Heartbeat line', color: t.ink, lineW: L ? 4 : 5, speed: 220, y: vy }, 'mvBack');
  if (opt.wave) add('viz', { viz: 'wave', name: 'Sound wave', color: t.ink, y: opt.ecg ? (L ? 255 : 440) : vy, scale: opt.ecg ? 0.8 : (L ? 1 : 0.95) }, opt.ecg ? 'mvBars' : 'mvBack');
  if (opt.bars) add('viz', { viz: 'bars', name: 'Spectrum bars', color: t.ink, opacity: 0.55, y: L ? 330 : 560 }, opt.wave && opt.ecg ? 'mvDeco' : 'mvBars');
  if (opt.confetti) add('viz', { viz: 'bokeh', name: 'Bokeh', color: t.accent, opacity: .5 }, 'mvBokeh');
  if (opt.circle) add('viz', { viz: 'circbars', name: 'Spectrum ring', color: t.accent, y: vy, scale: 1.12 }, 'mvRing');
  if (opt.vinyl) add('viz', { viz: 'vinyl', name: 'Spinning vinyl', color: t.disc, color2: t.ring, rpm: 33.3, y: vy, scale: L ? 1 : 1.1, labelMedia: opt.label || '', labelText: opt.label ? '' : (opt.subtitle || '').slice(0, 18), animIn: 'pop', animDur: 0.8 }, 'mvVinyl');
  if (opt.particles) add('viz', { viz: 'particles', name: 'Floating dots', color: t.ink, count: 8, dotSize: L ? 14 : 16 }, 'mvFx');
  if (opt.dotgrid) add('viz', { viz: 'dotgrid', name: 'Dot grid', color: t.ink, x: L ? -880 : -470, y: L ? 445 : 860 }, opt.bars && opt.wave && opt.ecg ? 'mvFx2' : 'mvDeco');
  if (opt.mixTitle) {
    add('text', { text: opt.title, font: 'Oswald', size: L ? 78 : 70, color: t.ink, bold: true, y: L ? -470 : -800, animIn: 'slideDown', animOut: 'none', animDur: 0.8, name: 'Mix title' }, 'mvTitle');
    if (opt.subtitle) add('text', { text: opt.subtitle, font: 'Oswald', size: L ? 40 : 38, color: t.ink, bold: true, letter: 9, y: L ? -400 : -730, animIn: 'fade', animOut: 'none', animDur: 1.2, name: 'Subtitle' }, 'mvSub');
  }
  for (const [s0, d0, title] of starts) {
    const showEnd = Math.min(total, s0 + d0 - (xf ? xf / 2 : 0)), showStart = s0 + (s0 > 0 && xf ? xf / 2 : 0);
    if (opt.songTitles) {
      const c = makeClip('text', { text: title, font: 'Caveat', size: L ? 120 : 92, color: t.accent, bold: true, italic: false, y: L ? 430 : 680,
        start: q(showStart), dur: q(Math.max(1, showEnd - showStart)), animIn: 'slideUp', animOut: 'fade', animDur: 0.6, name: 'Song name', trackId: 'mvSong' });
      p.clips.push(c);
    }
    if (opt.progress) {
      const c = makeClip('viz', { viz: 'progress', name: 'Progress', color: t.ink, color2: t.ink, y: L ? 515 : 900, start: q(s0), dur: q(Math.min(d0, total - s0)), trackId: 'mvDeco' });
      if (p.clips.some(o => o.trackId === 'mvDeco' && o.viz === 'dotgrid')) c.trackId = 'mvProg';
      p.clips.push(c);
    }
  }
  // tracks that ended up used but not declared
  for (const id of new Set(p.clips.map(c => c.trackId))) if (!p.tracks.some(x => x.id === id)) p.tracks.splice(6, 0, tr(id, 'video', 'Details'));
  p.tracks = p.tracks.filter(x => x.id === 'main' || p.clips.some(c => c.trackId === x.id));
  if (!p.tracks.some(x => x.kind === 'text')) p.tracks.push(tr('mvSong', 'text', 'Text'));
  return p;
}

export function showChapters(proj) {
  const text = chaptersFor(proj), m = modal('YouTube chapters', text ? `<p class="hint">Paste this into the video description so viewers can jump to each song.</p><textarea rows="12" readonly style="margin:10px 0">${esc(text)}</textarea><button class="btn primary wide" id="cc">${icon('copy', 16)} Copy</button>` : '<p class="hint">This project has no songs from the Music video page yet.</p>');
  const b = m.querySelector('#cc'); if (b) b.onclick = async () => toast(await copyText(text) ? 'Copied' : 'Select the text and copy it');
}
let pvT = 0; // live picture of the chosen look
function preview() {
  const cv = page.querySelector('#mvPrev'), id = ++pvT; if (!cv) return; const songs = picked.map(i => S.media[i]).filter(Boolean).slice(0, 1), L = opt.size === 'yt', p = compose(songs.length ? songs : [{ id: 'none', name: 'Song name.mp3', duration: 200 }], 'x');
  loadUsed(document.fonts, p); const t0 = performance.now(); let n = 0; const f = now => { if (id !== pvT || !cv.isConnected || !page.classList.contains('show')) return; if (n++ % 2 === 0) draw(cv, p.clips, 1.5 + (now - t0) / 1000 % 60, { w: L ? 1920 : 1080, h: L ? 1080 : 1920, tracks: p.tracks, bg: p.bg, big: 4 }); requestAnimationFrame(f); }; requestAnimationFrame(f);
}
