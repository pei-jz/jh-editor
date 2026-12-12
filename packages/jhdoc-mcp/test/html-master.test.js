// @vitest-environment node
// HTML を正にした JH Doc: 書き出した HTML に原文の YAML をそのまま埋め、MCP からもその HTML を読み書きする
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../server.mjs';
import {
  loadCatalog, parseSource, render, loadFile, readDocText,
  sourceFromHtml, isJhDocHtml, editsFromHtml, replaceSourceInHtml, encodeScriptText, decodeScriptText,
} from '../../jhdoc/src/index.js';

const SRC = `# 手で書いたコメントも残る
jhdoc: 1
type: document
catalog: 1
meta:
  title: 入れ物の確認
  docNo: T-1
theme:
  base: jh-paper
body:
  - id: t1
    part: text
    text: "**太字** と </script> と <!-- と <\\\\/x の文字"
  - id: tb
    part: table
    columns: [項目, 値]
    rows:
      - [a, 1]
requests:
  - { id: req-1, target: t1, text: 直して, status: open }
`;

/** ブラウザで直したあとの HTML (jhdoc-edit.js が書くのと同じ形) */
function withEdits(html, edits) {
  const log = `<script type="application/json" id="jhdoc-edits">${JSON.stringify(edits).replace(/</g, '\\u003c')}</script>\n`;
  return html.replace('<script type="application/jhdoc+json"', `${log}<script type="application/jhdoc+json"`);
}

let dir, client, catalog;

beforeAll(async () => {
  catalog = await loadCatalog();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-html-master-'));
  const server = createServer({ root: dir });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(b);
});

afterAll(async () => {
  await client?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function call(name, args) {
  const r = await client.callTool({ name, arguments: args });
  return { ...r, json: JSON.parse(r.content[0].text) };
}

describe('the source inside the HTML', () => {
  it('writes text into a script and reads the same text back', () => {
    for (const s of ['</script>', '<!-- x', '<\\/a', '<\\\\', 'a < b', '<\\!x']) {
      const enc = encodeScriptText(s);
      expect(enc).not.toMatch(/<\//);
      expect(enc).not.toMatch(/<!/);
      expect(decodeScriptText(enc)).toBe(s);
    }
  });

  it('embeds the YAML as written, with comments and requests, and reads it back unchanged', () => {
    const r = render(parseSource(SRC), catalog, { sourceText: SRC });
    expect(isJhDocHtml(r.html)).toBe(true);
    const s = sourceFromHtml(r.html);
    expect(s.format).toBe('yaml');
    expect(s.text).toBe(SRC);
    expect(s.edits).toEqual([]);
    // 本文の </script> で入れ物が途中で切れない
    expect(r.html.match(/<script type="text\/x-jhdoc-yaml"/g)).toHaveLength(1);
    // ブラウザで直すためのスクリプトも入る
    expect(r.html).toContain('JhDocEdit');
  });

  it('falls back to the data for HTML written before the source was embedded', () => {
    const r = render(parseSource(SRC), catalog, {});
    const s = sourceFromHtml(r.html);
    expect(s.format).toBe('json');
    expect(JSON.parse(s.text).meta.title).toBe('入れ物の確認');
  });

  it('reads edits made in the browser, and ignores anything that is not a text edit', () => {
    const html = withEdits('<script type="application/jhdoc+json" id="jhdoc-source">{}</script>', [
      { op: 'set', id: 't1', field: 'text', value: '新しい文' },
      { op: 'set-doc', path: 'meta.title', value: '新しい題' },
      { op: 'delete', id: 't1' },
      { op: 'set', id: 't1', field: 'text', value: { x: 1 } },
    ]);
    expect(editsFromHtml(html)).toEqual([
      { op: 'set', id: 't1', field: 'text', value: '新しい文' },
      { op: 'set-doc', path: 'meta.title', value: '新しい題' },
    ]);
  });

  it('applies the browser edits when the file is read, keeping the rest of the source', () => {
    const file = path.join(dir, 'read.html');
    const html = render(parseSource(SRC), catalog, { sourceText: SRC }).html;
    fs.writeFileSync(file, withEdits(html, [{ op: 'set', id: 't1', field: 'text', value: '直した文' }]));
    expect(loadFile(file).body[0].text).toBe('直した文');
    const text = readDocText(file, catalog);
    expect(text).toContain('# 手で書いたコメントも残る');
    expect(text).toContain('直した文');
    expect(parseSource(text).requests).toHaveLength(1);
  });

  it('swaps only the source when the document cannot be drawn', () => {
    const html = withEdits(render(parseSource(SRC), catalog, { sourceText: SRC }).html, [{ op: 'set-doc', path: 'meta.title', value: 'x' }]);
    const out = replaceSourceInHtml(html, 'broken: [');
    expect(sourceFromHtml(out).text).toBe('broken: [');
    expect(editsFromHtml(out)).toEqual([]);
  });
});

describe('MCP tools on an HTML document', () => {
  it('creates an HTML document that holds its own source', async () => {
    const { json, isError } = await call('create_doc', { file: 'made.html', type: 'document', title: 'HTML で作る', points: ['要点を言い切る'] });
    expect(isError).toBeFalsy();
    const html = fs.readFileSync(path.join(dir, json.file), 'utf8');
    expect(sourceFromHtml(html).format).toBe('yaml');
    expect(html).toContain('<title>HTML で作る</title>');
  });

  it('patches the HTML: browser edits are kept, the page is drawn again, the source stays a diff-able YAML', async () => {
    const file = path.join(dir, 'patch.html');
    const html = render(parseSource(SRC), catalog, { sourceText: SRC }).html;
    fs.writeFileSync(file, withEdits(html, [{ op: 'set-doc', path: 'meta.title', value: 'ブラウザで直した題' }]));

    const read = await call('read_doc', { file: 'patch.html' });
    expect(read.json.requests).toHaveLength(1);
    expect(read.json.source).toContain('ブラウザで直した題');

    const p = await call('patch_doc', { file: 'patch.html', ops: [{ op: 'set', id: 't1', field: 'text', value: 'AI が直した文' }] });
    expect(p.isError).toBeFalsy();
    const out = fs.readFileSync(file, 'utf8');
    const s = sourceFromHtml(out);
    expect(s.edits).toEqual([]); // 原文に入ったので記録は消える
    expect(s.text).toContain('# 手で書いたコメントも残る');
    expect(s.text).toContain('title: ブラウザで直した題');
    expect(s.text).toContain('AI が直した文');
    expect(s.text).toContain('columns: [項目, 値]');
    expect(out).toContain('<title>ブラウザで直した題</title>');
    expect(out).toContain('AI が直した文');

    const v = await call('validate_doc', { file: 'patch.html' });
    expect(v.json.ok).toBe(true);
  });

  it('refuses to overwrite an HTML document with a copy that has no source', async () => {
    await call('create_doc', { file: 'keep.html', type: 'document', title: '残す', points: ['要点を言い切る'] });
    const r = await call('render_doc', { file: 'keep.html', no_source: true });
    expect(r.isError).toBe(true);
    expect(sourceFromHtml(fs.readFileSync(path.join(dir, 'keep.html'), 'utf8'))).not.toBeNull();
  });

  it('says so for an HTML file that is not a JH Doc', async () => {
    fs.writeFileSync(path.join(dir, 'plain.html'), '<html><body>x</body></html>');
    const r = await call('read_doc', { file: 'plain.html' });
    expect(r.isError).toBe(true);
  });
});
