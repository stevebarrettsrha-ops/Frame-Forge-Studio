// Bundled fonts (open licences), fonts already on the computer, and fonts the user adds.
const B = (name, file, w = [400], extra = '') => ({ name, file, w, extra });
export const BUNDLED = [B('Poppins', 'poppins', [400, 700]), B('Montserrat', 'montserrat', [400, 700]), B('Anton', 'anton'), B('Bebas Neue', 'bebas-neue'), B('Archivo Black', 'archivo-black'), B('Oswald', 'oswald', [400, 700]),
  B('Playfair Display', 'playfair-display', [400, 700]), B('Abril Fatface', 'abril-fatface'), B('Cinzel', 'cinzel', [400, 700]), B('Lobster', 'lobster'), B('Pacifico', 'pacifico'), B('Caveat', 'caveat', [400, 700]), B('Permanent Marker', 'permanent-marker'),
  B('Bangers', 'bangers'), B('Righteous', 'righteous'), B('Orbitron', 'orbitron', [400, 700]), B('Press Start 2P', 'press-start-2p'), B('Special Elite', 'special-elite'), B('Frank Ruhl Libre', 'frank-ruhl-libre', [400, 700], 'hebrew')];
export const SYSTEM = ['Arial', 'Arial Black', 'Segoe UI', 'Bahnschrift', 'Ink Free', 'Segoe Script', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Impact', 'Georgia', 'Times New Roman', 'Garamond', 'Courier New', 'Comic Sans MS', 'Brush Script MT', 'Consolas', 'Ubuntu', 'DejaVu Sans', 'Liberation Sans'];
export function faces(user = []) {
  const out = [];
  for (const b of BUNDLED) for (const w of b.w) { out.push([b.name, `/fonts/${b.file}-${w}.woff2`, { weight: b.w.length === 1 ? '400 700' : String(w) }]); if (b.extra) out.push([b.name, `/fonts/${b.file}-${w}-${b.extra}.woff2`, { weight: String(w), unicodeRange: 'U+0590-05FF,U+FB1D-FB4F' }]); }
  out.push(['Noto Sans Phoenician', '/fonts/noto-sans-phoenician-400-phoenician.woff2', {}]);
  for (const f of user) out.push([f.replace(/\.[^.]+$/, ''), '/userfonts/' + encodeURIComponent(f), {}]);
  return out;
}
export function installFonts(set, user) { for (const [n, u, d] of faces(user)) set.add(new FontFace(n, `url(${u})`, { display: 'swap', ...d })); }
export async function loadUsed(set, project) {
  const jobs = [set.load('40px "Noto Sans Phoenician"', '\u{10900}').catch(() => { }), set.load('700 40px Poppins').catch(() => { })];
  for (const c of project.clips) if (c.type === 'text') jobs.push(set.load(`${c.bold ? 700 : 400} 40px "${c.font}"`, (c.text || 'A') + 'Aא').catch(() => { }));
  await Promise.all(jobs);
}
