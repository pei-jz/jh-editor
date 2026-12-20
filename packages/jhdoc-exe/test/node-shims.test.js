// @vitest-environment node
// exe の中で Node の代わりをする小さな実装が、Node と同じ結果を返すか
import { describe, it, expect } from 'vitest';
import nodePath from 'node:path';
import { fileURLToPath as nodeFile, pathToFileURL as nodeUrl } from 'node:url';
import shim from '../js/node-path.js';
import { fileURLToPath, pathToFileURL } from '../js/node-misc.js';

const win = nodePath.win32;
const onWindows = process.platform === 'win32';
const PATHS = [
  'C:\\a\\b.txt', 'C:/a//b/../c.tar.gz', 'C:\\', 'C:/', 'c:\\A\\B\\', 'D:\\x', 'a', 'a/b/', './a', '../a', '../../a/..', '.', '..', '/a/b', '\\',
  '\\\\server\\share\\a\\b', '\\\\server\\share', '.gitignore', 'a/.x', 'a.', 'a..b', '..a', '資料/報告 1.jhdoc', 'C:\\a b\\#1?.html',
];

describe('path', () => {
  it.each(PATHS)('%s', (p) => {
    for (const fn of ['isAbsolute', 'dirname', 'basename', 'extname', 'normalize']) expect(shim[fn](p), fn).toBe(win[fn](p));
    expect(shim.basename(p, '.txt')).toBe(win.basename(p, '.txt'));
  });

  it.runIf(onWindows)('join・resolve・relative を、2 つずつの組で', () => {
    for (const a of PATHS) {
      expect(shim.resolve(a), a).toBe(win.resolve(a));
      for (const b of PATHS) {
        const at = `${a} | ${b}`;
        // 絶対の場所を後ろにつなぐことはしないので、そこは合わせていない
        if (!win.isAbsolute(b)) expect(shim.join(a, b), at).toBe(win.join(a, b));
        expect(shim.resolve(a, b), at).toBe(win.resolve(a, b));
        expect(shim.relative(a, b), at).toBe(win.relative(a, b));
      }
    }
    expect(shim.join()).toBe('.');
    expect(shim.resolve('', 'a')).toBe(win.resolve('', 'a'));
  });

  it('exe に埋めたファイルの場所 (jhdoc:) を、ドライブのように扱う', () => {
    expect(shim.join('jhdoc:\\pkg', 'catalog', 'parts/card')).toBe('jhdoc:\\pkg\\catalog\\parts\\card');
    expect(shim.dirname(fileURLToPath('file:///jhdoc:/mcp/server.mjs'))).toBe('jhdoc:\\mcp');
  });
});

describe.runIf(onWindows)('file: の URL', () => {
  it.each(['C:\\a b\\#1?.html', 'C:\\資料\\100%.html', '\\\\server\\share\\a.html', "C:\\a'(1)[2]~.html"])('%s', (p) => {
    const { href } = pathToFileURL(p);
    expect(nodeFile(href)).toBe(p);
    expect(fileURLToPath(nodeUrl(p).href)).toBe(p);
  });

  it('file: でなければ誤り', () => {
    expect(() => fileURLToPath('https://example.com/a')).toThrow('file:');
  });
});
