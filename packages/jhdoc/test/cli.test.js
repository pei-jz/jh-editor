// @vitest-environment node
// CLI の create と patch。処理は MCP の create_doc / patch_doc と同じもの (src/author.js)
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { runCli } from '../src/cli.js';

let dir, file;
const out = [];
const err = [];
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-cli-')); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  out.length = err.length = 0;
  file = path.join(dir, 'a.jhdoc');
  vi.spyOn(console, 'log').mockImplementation((m) => { out.push(m); });
  vi.spyOn(console, 'error').mockImplementation((m) => { err.push(m); });
  vi.spyOn(process.stdout, 'write').mockImplementation((m) => { out.push(m); return true; });
});
afterEach(() => vi.restoreAllMocks());

const read = () => parse(fs.readFileSync(file, 'utf8'));
const make = (...more) => runCli(['create', file, '--title', '題', '--point', '1 つ目を言い切る', '--point', '2 つ目を言い切る', ...more]);
const patch = (ops, ...more) => {
  const f = path.join(dir, 'ops.json');
  fs.writeFileSync(f, typeof ops === 'string' ? ops : JSON.stringify(ops));
  return runCli(['patch', file, '--ops', f, ...more]);
};

describe('create', () => {
  it('型から作る。カレントの外でも、書いた場所に作れる', async () => {
    expect(await make('--type', 'document', '--reader', '部長', '--doc-no', 'D-1', '--due', '4/30')).toBe(0);
    const doc = read();
    expect(doc.meta).toMatchObject({ title: '題', docNo: 'D-1', due: '4/30', focus: { reader: '部長', points: [{ text: '1 つ目を言い切る' }, { text: '2 つ目を言い切る' }] } });
    expect(out[0]).toContain('作りました');
  });

  it('既にあれば、--overwrite のときだけ作り直す', async () => {
    const before = fs.readFileSync(file, 'utf8');
    expect(await make('--type', 'slides')).toBe(2);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    expect(await make('--type', 'slides', '--overwrite')).toBe(0);
    expect(read().type).toBe('slides');
  });

  it('ひな形から作る。文書の近くの blueprints/ も使える', async () => {
    expect(await make('--blueprint', 'proposal', '--overwrite')).toBe(0);
    expect(await make('--blueprint', 'none', '--overwrite')).toBe(1);
    expect(err[0]).toContain('ひな形がありません');
  });

  it('足りない・間違ったオプションは使い方の誤り、中身の誤りは検証の誤り', async () => {
    expect(await runCli(['create', path.join(dir, 'n.jhdoc'), '--title', '題'])).toBe(2);
    expect(await runCli(['create', path.join(dir, 'n.jhdoc'), '--title', '題', '--point', 'x', '--type', 'book'])).toBe(2);
    expect(await make('--type', 'document', '--overwrite', '--point', '3', '--point', '4')).toBe(1);
    expect(err.at(-1)).toContain('誤り');
    expect(await runCli(['create', path.join(dir, 'n.txt'), '--title', '題', '--point', 'x', '--type', 'document'])).toBe(1);
  });
});

describe('patch', () => {
  beforeEach(() => make('--type', 'document', '--overwrite'));

  it('id を指定して書き換える', async () => {
    expect(await patch([{ op: 'set', id: 'intro', field: 'title', value: '導入' }])).toBe(0);
    expect(read().body.find((b) => b.id === 'intro').title).toBe('導入');
    expect(out.at(-1)).toContain('書き換えました');
  });

  it('--dry-run は書かずに、書き換えた原文だけを標準出力に出す', async () => {
    const before = fs.readFileSync(file, 'utf8');
    out.length = 0;
    expect(await patch([{ op: 'set', id: 'intro', field: 'title', value: '導入' }], '--dry-run')).toBe(0);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('導入');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  it('誤りがあれば書かず、1 を返す', async () => {
    const before = fs.readFileSync(file, 'utf8');
    expect(await patch([{ op: 'set', id: 'none', field: 'title', value: 'x' }])).toBe(1);
    expect(await patch([{ op: 'insert', block: { id: 'x', part: 'nothing' } }])).toBe(1);
    expect(err.join('\n')).toContain('nothing');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  it('操作を読めなければ使い方の誤り', async () => {
    expect(await runCli(['patch', file])).toBe(2);
    expect(await runCli(['patch', file, '--ops', path.join(dir, 'none.json')])).toBe(2);
    expect(await patch('{ "op": "set" }')).toBe(2);
    expect(await patch('[null]')).toBe(2);
    expect(await patch('[ "a')).toBe(2);
  });
});

it('コマンドの中の思わぬ誤りも、文にして 2 を返す', async () => {
  await make('--type', 'document', '--overwrite');
  expect(await runCli(['render', file, '--compare', path.join(dir, 'none')])).toBe(2);
  expect(err.at(-1)).toContain('読めません');
});
