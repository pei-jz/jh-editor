// @vitest-environment node
// 作業フォルダ: クライアントの roots のすべてと --root で足したフォルダに書ける。それ以外には書けない
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTools } from '../src/tools.mjs';
import { argRoots } from '../server.mjs';

let base, a, b, c;
beforeAll(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-roots-'));
  [a, b, c] = ['a', 'b', 'c'].map((n) => { const d = path.join(base, n); fs.mkdirSync(d); return d; });
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

const text = (r) => r.content.map((x) => x.text || '').join('\n');

describe('作業フォルダ', () => {
  it('--root で足したフォルダには絶対パスで書け、相対パスは最初のフォルダから数える', async () => {
    const tools = createTools({ root: a, roots: [b] });
    const inB = path.join(b, 'out.jhdoc.yaml');
    const r1 = await tools.create_doc.handler({ file: inB, type: 'document', title: '作業フォルダの確認', points: ['要点を言い切る'] });
    expect(r1.isError, text(r1)).toBeFalsy();
    expect(fs.existsSync(inB)).toBe(true);
    const r2 = await tools.create_doc.handler({ file: 'rel.jhdoc.yaml', type: 'document', title: '作業フォルダの確認', points: ['要点を言い切る'] });
    expect(r2.isError, text(r2)).toBeFalsy();
    expect(fs.existsSync(path.join(a, 'rel.jhdoc.yaml'))).toBe(true);
  });

  it('どの作業フォルダにも入らない場所には書けない (使えるフォルダを示す)', async () => {
    const tools = createTools({ root: a, roots: [b] });
    const r = await tools.create_doc.handler({ file: path.join(c, 'x.jhdoc.yaml'), type: 'document', title: '作業フォルダの確認', points: ['要点を言い切る'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('使えるフォルダ');
    expect(fs.existsSync(path.join(c, 'x.jhdoc.yaml'))).toBe(false);
  });

  it('クライアントの roots があっても、--root のフォルダはいつも使える', async () => {
    const tools = createTools({ root: a, getRoots: async () => [c] });
    const r1 = await tools.create_doc.handler({ file: 'in-c.jhdoc.yaml', type: 'document', title: '作業フォルダの確認', points: ['要点を言い切る'] });
    expect(r1.isError, text(r1)).toBeFalsy();
    expect(fs.existsSync(path.join(c, 'in-c.jhdoc.yaml'))).toBe(true);
    const r2 = await tools.create_doc.handler({ file: path.join(a, 'in-a.jhdoc.yaml'), type: 'document', title: '作業フォルダの確認', points: ['要点を言い切る'] });
    expect(r2.isError, text(r2)).toBeFalsy();
  });

  it('--root は何度でも書け、JHDOC_ROOTS でも足せる', () => {
    const got = argRoots(['--root', a, '--root', b], { JHDOC_ROOTS: [c, ''].join(path.delimiter) });
    expect(got).toEqual([path.resolve(a), path.resolve(b), path.resolve(c)]);
    expect(argRoots([], { JHDOC_ROOT: a })).toEqual([path.resolve(a)]);
  });
});
