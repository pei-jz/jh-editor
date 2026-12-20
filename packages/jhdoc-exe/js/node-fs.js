// node:fs のうち、使う分だけ
const host = globalThis.__jhdocHost;

export default {
  existsSync: (p) => host.kind(p) != null,
  /** 0 は標準入力 */
  readFileSync: (p, encoding) => (p === 0 ? host.readStdin() : encoding ? host.readText(p) : Buffer.from(host.readBase64(p), 'base64')),
  statSync: (p) => ({ isDirectory: () => host.kind(p) === 'dir' }),
  writeFileSync: (p, data) => host.write(p, data),
  readdirSync: (p) => host.list(p).sort(),
  /** いつも recursive */
  mkdirSync: (p) => host.makeDir(p),
  mkdtempSync: (prefix) => host.makeTempDir(prefix),
  /** いつも recursive と force */
  rmSync: (p) => host.remove(p),
};
