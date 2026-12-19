// PDF の中のリンクに、書き出した人のフォルダの場所を残さない
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCatalog, render } from '../src/index.js';
import { relativeLink, relativizePdfLinks } from '../src/pdf-links.js';
import { findBrowser, pdfHtml } from '../src/browser.js';

const PAGE = 'file:///C:/Users/me/docs/01.html?print';

describe('PDF のリンク', () => {
  it('ページから見た相対の場所にする', () => {
    const at = (u) => relativeLink(u, PAGE);
    expect(at('file:///C:/Users/me/docs/02.html#a')).toBe('02.html#a');
    expect(at('file:///C:/Users/me/docs/sub/x.html')).toBe('sub/x.html');
    expect(at('file:///C:/Users/me/other/x.html')).toBe('../other/x.html');
    expect(at('file:///C:/Users/me/docs/01.html?print#gone')).toBe('#gone');
    expect(at('file:///D:/secret/x.html')).toBe('x.html');
    expect(relativeLink('file:///home/me/b/x.html', 'file:///home/me/a/y.html')).toBe('../b/x.html');
  });

  it('PDF の長さを変えず、ほかのリンクと中身には触らない', () => {
    const before = Buffer.from('%PDF-1.4 \xff\x00 <</URI (file:///C:/Users/me/docs/a\\(1\\).html)>> <</URI (https://example.com/)>> (file:///C:/x)', 'latin1');
    const after = relativizePdfLinks(before, PAGE);
    expect(after.length).toBe(before.length);
    expect(after.toString('latin1').replace(/ +/g, ' ')).toBe('%PDF-1.4 \xff\x00 <</URI (a\\(1\\).html) >> <</URI (https://example.com/)>> (file:///C:/x)');
  });

  it.skipIf(!findBrowser())('書き出した PDF に、手元の場所が残らない (Chrome / Edge があるとき)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-links-'));
    try {
      const body = [
        { id: 'a', part: 'text', text: '[次の資料](02-spec.html) と [外](https://example.com/x)' },
        { id: 'm', part: 'markdown', text: '[中のリンク](03-more.html)' },
      ];
      const html = render({ jhdoc: 1, type: 'document', catalog: 1, meta: { title: 'x' }, theme: { base: 'default' }, body }, await loadCatalog()).html;
      fs.writeFileSync(path.join(dir, 'a.html'), html);
      await pdfHtml(path.join(dir, 'a.html'), path.join(dir, 'out', 'a.pdf'));
      const pdf = fs.readFileSync(path.join(dir, 'out', 'a.pdf')).toString('latin1');
      expect(pdf).toContain('(02-spec.html)');
      expect(pdf).toContain('(https://example.com/x)');
      expect(pdf).not.toMatch(/file:\/\//);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }, 60_000);
});
