// node:os・node:url・node:module・node:child_process・node:process のうち、使う分だけ
import { resolve } from './node-path.js';

const host = globalThis.__jhdocHost;

export const tmpdir = () => host.tempDir().replace(/(.)\\$/, '$1');

export function pathToFileURL(file) {
  const p = encodeURI(resolve(file).replace(/\\/g, '/')).replace(/[?#]/g, encodeURIComponent);
  return { href: p.startsWith('//') ? `file:${p}` : `file:///${p}` };
}

export function fileURLToPath(url) {
  const m = /^file:\/\/([^/]*)(\/[^?#]*)/i.exec(url);
  if (!m) throw new Error(`file: の URL ではありません: ${url}`);
  const p = decodeURIComponent(m[2]).replace(/\//g, '\\');
  return m[1] && m[1] !== 'localhost' ? `\\\\${m[1]}${p}` : p.slice(1);
}

/** 外のモジュールは読めない。esbuild は無いものとして扱われ、ビルドのときに作った dist/ を使う (env-node.js) */
export const createRequire = () => (name) => { throw new Error(`exe の中では読めません: ${name}`); };

export function execFileSync(program, args, { cwd }) {
  const [code, stdout, stderr] = host.exec(program, args, cwd);
  if (code !== '0') throw Object.assign(new Error(`${program} が失敗しました (${code})`), { stderr });
  return stdout;
}

export default { tmpdir, ...globalThis.process };
