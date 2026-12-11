// @vitest-environment node
// 表示の仕組みを別ファイルにする (engine: shared): HTML はデータと本文だけ。仕組みは同じフォルダの資料で共有する
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTools } from '../src/tools.mjs';
import { loadCatalog, parseSource, render, engineModeOf, sourceFromHtml } from '../../jhdoc/src/index.js';

const src = (title, text) => `jhdoc: 1
type: document
catalog: 1
meta: { title: ${title} }
body:
  - { id: t1, part: text, text: ${text} }
`;

let dir, catalog;
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-engine-'));
  catalog = await loadCatalog();
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const json = (r) => JSON.parse(r.content[0].text);

describe('engine: shared', () => {
  it('仕組みを参照だけにし、別の文書でも同じファイル名になる', () => {
    const a = render(parseSource(src('A', 'あ')), catalog, { engine: 'shared', sourceText: src('A', 'あ') });
    const b = render(parseSource(src('B', 'い')), catalog, { engine: 'shared' });
    expect(a.html).toMatch(/<script src="jhdoc-engine\/jhdoc-doc-[0-9a-f]+\.js"><\/script>/);
    expect(a.html).not.toContain('window.JhDoc =');
    // CSS とテーマは文書の中身に関係なく同じ名前 (JS は原文を埋めるかどうかで変わる)
    expect(a.engineFiles[0].name).toBe(b.engineFiles[0].name);
    expect(a.engineFiles[1].name).toBe(b.engineFiles[1].name);
    expect(a.html.length).toBeLessThan(40_000);
    expect(sourceFromHtml(a.html).text).toBe(src('A', 'あ'));
    expect(engineModeOf(a.html)).toEqual({ engine: 'shared', engineDir: 'jhdoc-engine', draw: 'server' });
    expect(engineModeOf(render(parseSource(src('A', 'あ')), catalog).html)).toEqual({ engine: 'inline', draw: 'server' });
  });

  it('render_doc で書き、patch_doc で直しても shared のまま (差分はデータと本文だけ)', async () => {
    const tools = createTools({ root: dir });
    fs.writeFileSync(path.join(dir, 'a.jhdoc.yaml'), src('A', 'あ'));
    const r1 = json(await tools.render_doc.handler({ file: 'a.jhdoc.yaml', out: 'a.html', engine: 'shared' }));
    expect(r1.engine).toBe('shared');
    expect(r1.engineWritten.length).toBe(3);
    for (const f of r1.engineFiles) expect(fs.existsSync(path.join(dir, f))).toBe(true);
    const before = fs.readFileSync(path.join(dir, 'a.html'), 'utf8');

    const p = await tools.patch_doc.handler({ file: 'a.html', ops: [{ op: 'set', id: 't1', field: 'text', value: 'かわった' }] });
    expect(p.isError, p.content[0].text).toBeFalsy();
    const after = fs.readFileSync(path.join(dir, 'a.html'), 'utf8');
    expect(engineModeOf(after).engine).toBe('shared');
    expect(after).toContain('かわった');
    // 仕組みの参照は同じ (エンジンの版が同じなら、変わるのはデータと本文だけ)
    const refs = (h) => h.match(/(?:href|src)="jhdoc-engine\/[^"]+"/g);
    expect(refs(after)).toEqual(refs(before));

    // 出力先が shared なら、engine を省いてもそれに合わせる
    const r2 = json(await tools.render_doc.handler({ file: 'a.jhdoc.yaml', out: 'a.html' }));
    expect(r2.engine).toBe('shared');
    expect(r2.engineWritten).toBeUndefined();
  });

  it('draw: client で書き、patch_doc で直してもブラウザで描く HTML のまま', async () => {
    const tools = createTools({ root: dir });
    fs.writeFileSync(path.join(dir, 'c.jhdoc.yaml'), src('C', 'あ'));
    const r1 = json(await tools.render_doc.handler({ file: 'c.jhdoc.yaml', out: 'c.html', draw: 'client', engine: 'shared' }));
    expect(r1.draw).toBe('client');
    const p = await tools.patch_doc.handler({ file: 'c.html', ops: [{ op: 'set', id: 't1', field: 'text', value: 'かわった' }] });
    expect(p.isError, p.content[0].text).toBeFalsy();
    const after = fs.readFileSync(path.join(dir, 'c.html'), 'utf8');
    expect(engineModeOf(after)).toMatchObject({ engine: 'shared', draw: 'client' });
    expect(after).toContain('かわった');
    expect(after).toContain('<div id="jh-client-root"></div>');
    // HTML の中身は原文の YAML と参照だけ (本文も仕組みも、読んだ JSON も入らない)
    expect(after).not.toContain('id="jhdoc-source"');
    expect(after.length).toBeLessThan(6000);
  });
});
