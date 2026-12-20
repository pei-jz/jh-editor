// node:path の win32 版のうち、使う分だけ。結果が Node と同じことは test/node-shims.test.js で確かめる
export const sep = '\\';
export const delimiter = ';';

/** device: C: か \\server\share (なければ空)。abs: 根から始まるか。rest: device の後ろ */
function split(p) {
  const unc = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)(?=[\\/]|$)/.exec(p);
  if (unc) return { device: `\\\\${unc[1]}\\${unc[2]}`, abs: true, rest: p.slice(unc[0].length) };
  // jhdoc: は exe に埋めたファイル (src/host.rs)
  const drive = /^(?:[a-zA-Z]|jhdoc):/.exec(p);
  const rest = drive ? p.slice(drive[0].length) : p;
  return { device: drive ? drive[0] : '', abs: /^[\\/]/.test(rest), rest };
}

function segments(rest, abs) {
  const out = [];
  for (const s of rest.split(/[\\/]+/)) {
    if (!s || s === '.') continue;
    if (s !== '..') out.push(s);
    else if (out.length && out.at(-1) !== '..') out.pop();
    else if (!abs) out.push(s);
  }
  return out;
}

export function normalize(p) {
  const { device, abs, rest } = split(p);
  const tail = segments(rest, abs).join('\\');
  if (!tail) return device + (abs ? '\\' : '.');
  return device + (abs ? '\\' : '') + tail + (/[\\/]$/.test(rest) ? '\\' : '');
}

export const isAbsolute = (p) => split(p).abs;

export function join(...parts) {
  const all = parts.filter(Boolean);
  if (!all.length) return '.';
  const joined = all.join('\\');
  // \ に続けて足したときの \\a を、\\server と取り違えない
  return normalize(/^[\\/]{2}[^\\/]/.test(all[0]) ? joined : joined.replace(/^[\\/]+/, '\\'));
}

export function resolve(...parts) {
  let device = '';
  let rest = '';
  let abs = false;
  for (const p of [globalThis.process.cwd(), ...parts].reverse()) {
    if (!p) continue;
    const x = split(p);
    if (x.device && device && x.device.toLowerCase() !== device.toLowerCase()) continue;
    device ||= x.device;
    if (!abs) { rest = `${x.rest}\\${rest}`; abs = x.abs; }
  }
  return `${device}\\${segments(rest, true).join('\\')}`;
}

export function dirname(p) {
  const { device, abs, rest } = split(p);
  const m = /^(.*[^\\/])[\\/]+[^\\/]+[\\/]*$/.exec(rest);
  if (m) return device + m[1];
  return abs ? device + (rest[0] || '') : device || '.';
}

export function basename(p, ext = '') {
  const name = /([^\\/]*)[\\/]*$/.exec(p.replace(/^[a-zA-Z]:/, ''))[1];
  return ext && name !== ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name;
}

export function extname(p) {
  return /^(?!\.\.$).+(\.[^.]*)$/.exec(basename(p))?.[1] || '';
}

export function relative(from, to) {
  const [a, b] = [resolve(from), resolve(to)];
  const [x, y] = [a, b].map((p) => { const s = split(p); return [s.device, ...segments(s.rest, true)]; });
  let i = 0;
  while (i < x.length && i < y.length && x[i].toLowerCase() === y[i].toLowerCase()) i++;
  return i ? [...x.slice(i).map(() => '..'), ...y.slice(i)].join('\\') : b;
}

export default { sep, delimiter, normalize, isAbsolute, join, resolve, dirname, basename, extname, relative };
