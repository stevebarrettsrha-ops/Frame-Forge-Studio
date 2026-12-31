// Renders pieces of a project off the main thread and streams raw frames to the server's encoder.
import { Engine, groupCentres, baseSize } from './engine.js';
import { buildIndex, layersAt, srcTimeOf, rampOf, avgSpeed, setFps, loopLen } from './model.js';
import { spectrum } from './draw2d.js';
import { installFonts, loadUsed } from './fonts.js';

let E, P, J, ix, env, F, decs = new Map(), imgs = new Map(), luts = new Map(), pcm = null, stop = false;
const j = async (m, u, b) => { const r = await fetch(u, { method: m, body: b }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText); return r; };

self.onmessage = async ({ data }) => {
  try {
    if (data.init) { await init(data.init); postMessage({ ready: 1 }); }
    else if (data.seg) { await render(data.seg); postMessage({ done: data.seg.key }); }
    else if (data.stop) stop = true;
  } catch (e) { for (const d of decs.values()) d.close(); decs.clear(); postMessage({ error: e.message || String(e), enc: !!e.enc }); }
};

async function init(o) {
  J = o; P = o.project; F = P.fps; setFps(F); ix = buildIndex(P);
  E = new Engine(new OffscreenCanvas(o.w, o.h)); E.size(o.w, o.h);
  installFonts(self.fonts, o.fonts); await loadUsed(self.fonts, P);
  const byId = new Map(P.clips.map(c => [c.id, c]));
  env = { W: P.width, H: P.height, fps: F, media: o.media, main: ix.main, mblur: P.mblur, transparent: o.rgba, clip: id => byId.get(id), img: id => imgs.get(id)?.b, source, lut: id => luts.get(id), audio: () => au };
  env.groups = groupCentres(P, env);
  const need = new Set(); for (const c of P.clips) { if (c.type === 'image') need.add(c.mediaId); if (c.labelMedia) need.add(c.labelMedia); }
  await Promise.all([...need].map(async id => { const m = o.media[id]; if (!m) return; const b = await (await j('GET', `/api/media/${id}/play`)).blob(); imgs.set(id, { b: await createImageBitmap(b, { imageOrientation: 'from-image' }) }); }));
  for (const c of P.clips) if (c.lut && !luts.has(c.lut)) { const t = await (await j('GET', '/luts/' + encodeURIComponent(c.lut))).text(); luts.set(c.lut, cube(t)); }
}
function cube(t) { let n = 0; const d = []; for (const ln of t.split(/\r?\n/)) { const m = ln.match(/LUT_3D_SIZE\s+(\d+)/); if (m) n = +m[1]; else if (/^\s*[-\d.]/.test(ln)) { const v = ln.trim().split(/\s+/).map(Number); if (v.length >= 3) d.push(v[0], v[1], v[2]); } } return { n, data: Uint8Array.from(d.slice(0, n ** 3 * 3), v => Math.max(0, Math.min(255, Math.round(v * 255)))) }; }

// ------------------------------------------------------------------ decoding
class Dec {
  constructor(m, ss, n, speed, w, h, c) { Object.assign(this, { m, w, h, n, idx: -1, got: 0, q: [] }); this.fb = w * h * 1.5; this.batch = Math.max(1, Math.min(12, Math.floor(12e6 / this.fb))); this.body = { id: m.id, ss: Math.max(0, ss), n, speed, fps: F, w, h, stab: c.stab, smooth: c.smooth, clean: c.clean }; }
  async open() { this.id = (await (await j('POST', '/api/dec', JSON.stringify(this.body))).json()).id; this.next = this.pull(); }
  pull() { const k = Math.min(this.batch, this.n - this.got); if (k <= 0) return Promise.resolve(null); this.got += k; return j('GET', `/api/dec/${this.id}?bytes=${k * this.fb}`).then(r => r.arrayBuffer()).then(b => new Uint8Array(b)); }
  async at(i) { // forward only
    i = Math.max(0, Math.min(this.n - 1, i)); if (i <= this.idx) return this.cur;
    while (this.idx < i) {
      if (!this.buf || this.pos + this.fb > this.buf.length) { const b = await this.next; if (!b || b.length < this.fb) { if (this.cur) return this.cur; throw new Error(`Could not read "${this.m.name}".`); } this.buf = b; this.pos = 0; this.next = this.pull(); this.next.catch(() => { }); }
      this.cur = this.buf.subarray(this.pos, this.pos + this.fb); this.pos += this.fb; this.idx++; this.fresh = true;
    }
    return this.cur;
  }
  up() { // planes -> three small textures
    const gl = E.gl, { w, h } = this; this.t ||= { yuv: [0, 1, 2].map(i => { const t = E.tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, i ? w / 2 : w, i ? h / 2 : h, 0, gl.RED, gl.UNSIGNED_BYTE, null); return t; }), w, h };
    if (this.fresh) { let o = 0; this.t.yuv.forEach((t, i) => { const a = i ? w / 2 : w, b = i ? h / 2 : h; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, a, b, gl.RED, gl.UNSIGNED_BYTE, this.cur, o); o += a * b; }); this.fresh = false; }
    return this.t;
  }
  close() { if (this.id) fetch('/api/dec/' + this.id, { method: 'DELETE' }).catch(() => { }); if (this.t) for (const t of this.t.yuv) E.gl.deleteTexture(t); }
}
function wantSize(c, m) { // decode only as large as it will be shown
  const [bw] = baseSize(c, env), kf = c.kf?.scale?.map(k => k.v) || [c.scale ?? 1], cr = c.crop || {}, cw = 1 - (+cr.l || 0) - (+cr.r || 0);
  let z = 1; if ((c.motion || 'none') !== 'none') z = 1.35; for (const f of c.effects || []) if (['camera', 'bulge', 'fisheye', 'beat', 'shake'].includes(f.type)) z = Math.max(z, f.p?.zoom || 1.4);
  const r = Math.min(1, bw * Math.max(...kf) * (E.h / P.height) * z / (m.width * cw)); return [Math.max(16, Math.round(m.width * r / 2) * 2), Math.max(16, Math.round(m.height * r / 2) * 2)];
}
async function feed(c, f, fEnd) { // f: timeline frame, fEnd: end of this piece
  const m = env.media[c.mediaId]; if (!m) throw new Error(`"${c.name}" is missing. Import it again.`);
  const sf = Math.round(c.start * F), l = f - sf, L = c.loop ? Math.round(loopLen(c, m) * F) : 0, it = L && l >= 0 ? Math.floor(l / L) : 0; let d = decs.get(c.id);
  if (d && d.it !== it) { d.close(); decs.delete(c.id); d = null; }
  const ramp = rampOf(c), s0 = srcTimeOf(c, l / F, m);
  if (!d) {
    const [w, h] = wantSize(c, m); let n = fEnd - f; if (L && l >= 0) n = Math.min(n, L - l % L);
    if (ramp) { const s1 = srcTimeOf(c, (fEnd - sf) / F, m); d = new Dec(m, s0, Math.max(2, Math.ceil((s1 - Math.max(0, s0)) * F) + 2), 1, w, h, c); } else { const lead = Math.max(0, Math.round(-s0 / (c.speed || 1) * F)); d = new Dec(m, s0, Math.max(1, n - lead), c.speed || 1, w, h, c); d.lead = lead; }
    d.f0 = f; d.s0 = Math.max(0, s0); d.it = it; decs.set(c.id, d); await d.open();
  }
  await d.at(ramp ? Math.round((s0 - d.s0) * F) : f - d.f0 - d.lead);
}
function source(E_, c) {
  if (c.type === 'image') { const o = imgs.get(c.mediaId); if (!o) return null; if (!o.t) { const gl = E.gl; o.t = { t: E.tex(), w: o.b.width, h: o.b.height }; gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, o.b); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); } return o.t; }
  return decs.get(c.id)?.up() || null;
}

// ------------------------------------------------------------------ sound for reactive visuals
let au = null;
async function loadPcm(f0, n) { const R = 24000, off = Math.round(f0 / F * R), cnt = Math.ceil(n / F * R) + 1100; const b = new Int16Array(await (await j('GET', `/api/jobs/${J.id}/pcm?off=${off}&n=${cnt}`)).arrayBuffer()); pcm = { off, d: Float32Array.from(b, v => v / 32768) }; }
function hear(f) { const s = spectrum(pcm.d, Math.round(f / F * 24000) - pcm.off, 1024), q = new Float32Array(1024); q.set(s.freq); au = { ...s, freq: q }; }

// ------------------------------------------------------------------ one piece
async function render({ key, f0, n, audio }) {
  const id = (await (await j('POST', `/api/jobs/${J.id}/enc?seg=${key}&w=${E.w}&h=${E.h}`)).json()).id;
  const fb = E.w * E.h * (J.rgba ? 4 : 1.5), K = Math.max(1, Math.min(n, Math.floor(24e6 / fb))), bufs = [new Uint8Array(fb * K), new Uint8Array(fb * K)]; let bi = 0, fill = 0, post = Promise.resolve(), pend = [], t0 = performance.now();
  const send = (b, k, end) => j('POST', `/api/enc/${id}${end ? '?end=1' : ''}`, b.subarray(0, k * fb)).catch(e => { e.enc = true; throw e; });
  const take = async last => { E.fetch(pend.shift(), bufs[bi], fill * fb); fill++; if (fill === K || last) { await post; post = send(bufs[bi], fill, last); post.catch(() => { }); bi ^= 1; fill = 0; } };
  if (audio) await loadPcm(f0, n);
  try {
    for (let i = 0; i < n; i++) {
      if (stop) return; const f = f0 + i, t = f / F, ls = layersAt(P, ix, t + 1e-6);
      for (const L of ls) for (const c of L.w ? [L.w.A, L.w.B] : [L.c]) if (c.type === 'video') await feed(c, f, f0 + n);
      if (audio) hear(f);
      pend.push(E.read(E.render(P, ls, t, env, false), J.rgba)); if (pend.length > 2) await take(false);
      if (performance.now() - t0 > 400) { t0 = performance.now(); postMessage({ frames: i, key }); }
    }
    while (pend.length) await take(pend.length === 1);
    await post;
  } finally { for (const d of decs.values()) d.close(); decs.clear(); }
}
