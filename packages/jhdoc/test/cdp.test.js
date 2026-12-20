// @vitest-environment node
// ブラウザを動かす層 (cdp.js): ページの誤りと外部への通信を拾い、ブラウザが落ちても次は開き直す
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Browser } from '../src/cdp.js';
import { auditHtml, closeBrowser, findBrowser, screenshotHtml } from '../src/browser.js';

const exe = findBrowser();
let dir;
const page = (name, body) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, `<!DOCTYPE html><html class="jh-ready" data-type="document"><body>${body}<script>window.JhDoc = { audit: () => window.found || [] };</script></body></html>`);
  return f;
};
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-cdp-')); });
afterAll(async () => { await closeBrowser(); fs.rmSync(dir, { recursive: true, force: true }); });

describe.skipIf(!exe)('ブラウザ', { timeout: 60_000 }, () => {
  it('監査: 指摘に近いブロックの id が付き、JS の誤り・警告・外部への通信も拾う', async () => {
    const r = await auditHtml(page('bad.html', `<div data-jh-id="b1"><i></i></div><script>
      window.found = [{ type: 'overflow', element: document.querySelector('i'), overflowPx: 3 }];
      console.error('e', 1); console.warn('[jhdoc] w'); console.warn('関係ない警告');
      fetch('https://example.com/x').catch(() => {});
      setTimeout(() => { throw new TypeError('こわれた'); });
      document.documentElement.classList.remove('jh-ready');
      setTimeout(() => document.documentElement.classList.add('jh-ready'), 200);
    </script>`));
    expect(r).toMatchObject({ ok: false, issues: [{ type: 'overflow', id: 'b1', overflowPx: 3 }], warnings: ['[jhdoc] w'], externalRequests: ['https://example.com/x'] });
    expect(r.errors).toEqual(expect.arrayContaining(['e 1', 'こわれた']));
  });

  it('問題のないページは ok。画像は頼んだ画面だけ', async () => {
    const f = page('ok.html', '<p style="height: 2000px">本文</p>');
    expect(await auditHtml(f)).toMatchObject({ ok: true, issues: [], errors: [] });
    const r = await screenshotHtml(f, { pages: [2, 9] });
    expect(r.images.map((i) => i.label)).toEqual([`2 / ${r.total} 画面目`]);
  });

  it('JH Doc の出力でないファイルは開かない', async () => {
    const f = path.join(dir, 'other.html');
    fs.writeFileSync(f, '<html></html>');
    await expect(auditHtml(f)).rejects.toThrow('JH Doc の出力ではありません');
  });

  it('途中で落ちたら待っている呼び出しを誤りにし、そのあとの呼び出しも待たせない', async () => {
    const b = await Browser.launch(exe);
    const p = await b.newPage({ viewport: { width: 100, height: 100 } });
    const waiting = p.evaluate(() => new Promise(() => {}));
    await Promise.all([expect(waiting).rejects.toThrow('ブラウザが終了しました'), b.close()]);
    expect(b.connected).toBe(false);
    await expect(b.send('Browser.getVersion')).rejects.toThrow('ブラウザが終了しました');
    await b.close();
  });

  it('ページの中の誤りと、開けないページを誤りにする', async () => {
    const b = await Browser.launch(exe);
    const p = await b.newPage({ viewport: { width: 100, height: 100 } });
    await expect(p.evaluate(() => { throw new Error('中の誤り'); })).rejects.toThrow('中の誤り');
    await expect(p.waitFor(() => false, 50)).rejects.toThrow('準備が終わりません');
    await expect(p.goto('file:///C:/none/none.html')).rejects.toThrow('ページを開けません');
    await b.close();
  });
});

it('ブラウザでない exe は、待ち続けずに誤りにする', async () => {
  await expect(Browser.launch(process.execPath)).rejects.toThrow('ブラウザが終了しました');
  await expect(Browser.launch(path.join(dir, 'none.exe'))).rejects.toThrow('ブラウザが終了しました');
});
