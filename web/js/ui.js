// Small interface helpers
import { icon } from './icons.js';
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const root = () => document.getElementById('modal');
export function closeModal() { const m = root(); m.classList.remove('show'); m.innerHTML = ''; }
export function modal(title, body, cls = '') {
  const m = root(); m.innerHTML = `<div class="mbox ${cls}" role="dialog" aria-modal="true"><div class="mhead"><h2>${title}</h2><button class="iconb" data-x title="Close (Esc)">${icon('x')}</button></div><div class="mbody">${body}</div></div>`;
  m.classList.add('show'); m.onclick = e => { if (e.target === m || e.target.closest('[data-x]')) closeModal(); }; return m;
}
export const ask = (title, text, val = '', ok = 'OK') => new Promise(res => {
  const m = modal(esc(title), `${text ? `<p>${esc(text)}</p>` : ''}${val === null ? '' : `<input type="text" class="inp" value="${esc(val)}">`}<div class="mfoot"><button class="btn" data-no>Cancel</button><button class="btn primary" data-ok>${esc(ok)}</button></div>`, 'small'), i = m.querySelector('.inp'), fin = v => { closeModal(); res(v); };
  m.onclick = e => { if (e.target === m || e.target.closest('[data-x],[data-no]')) fin(null); if (e.target.closest('[data-ok]')) fin(i ? i.value : true); }; if (i) { i.focus(); i.select(); i.onkeydown = e => { if (e.key === 'Enter') fin(i.value); }; } else m.querySelector('[data-ok]').focus();
});
let menuEl = null;
export function closeMenu() { menuEl?.remove(); menuEl = null; }
export function menu(x, y, items) { // [{ic,label,key,fn,off,sep}]
  closeMenu(); menuEl = document.createElement('div'); menuEl.className = 'ctxmenu'; menuEl.innerHTML = items.map((it, i) => it.sep ? '<hr>' : `<button data-i="${i}" ${it.off ? 'disabled' : ''}>${icon(it.ic || 'dot', 16)}<span>${esc(it.label)}</span>${it.key ? `<kbd>${it.key}</kbd>` : ''}</button>`).join(''); document.body.append(menuEl);
  menuEl.style.left = Math.min(x, innerWidth - menuEl.offsetWidth - 8) + 'px'; menuEl.style.top = Math.max(8, Math.min(y, innerHeight - menuEl.offsetHeight - 8)) + 'px';
  menuEl.onclick = e => { const b = e.target.closest('[data-i]'); if (b) { const f = items[+b.dataset.i].fn; closeMenu(); f(); } };
}
addEventListener('pointerdown', e => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
export async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch (e) { const a = document.createElement('textarea'); a.value = t; document.body.append(a); a.select(); const r = document.execCommand('copy'); a.remove(); return r; } }
