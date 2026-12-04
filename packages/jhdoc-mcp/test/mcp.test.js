// @vitest-environment node
// JH Doc の MCP サーバーのテスト: クライアントから道具を呼び、作る → 直す → 検証 → 描画 → 監査 の流れを通す
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../server.mjs';
import { findBrowser, closeBrowser } from '../../jhdoc/src/browser.js';

let dir, client;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-mcp-test-'));
  const server = createServer({ root: dir });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(b);
});

afterAll(async () => {
  await client?.close();
  await closeBrowser();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function call(name, args) {
  const r = await client.callTool({ name, arguments: args });
  const json = JSON.parse(r.content[0].text);
  return { ...r, json };
}

describe('jhdoc MCP', () => {
  it('仕様 12 章の道具を出す', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['audit_doc', 'create_doc', 'get_guide', 'patch_doc', 'read_doc', 'render_doc', 'screenshot_doc', 'validate_doc']);
  });

  it('get_guide: 規則と部品カタログ、指定した部品のスキーマと見本', async () => {
    const { json } = await call('get_guide', { type: 'slides', parts: ['card'] });
    expect(json.rules.length).toBeGreaterThan(3);
    expect(json.parts.card.use).toBeTruthy();
    expect(json.parts.section).toBeUndefined(); // slides では使えない部品は出さない
    expect(json.details.card.schema.additionalProperties).toBe(false);
    expect(json.details.card.sample).toContain('part: card');
  });

  it('create_doc → patch_doc → validate_doc → read_doc → render_doc', async () => {
    const created = await call('create_doc', { file: 'docs/plan.jhdoc.yaml', type: 'document', title: '計画', docNo: 'P-1' });
    expect(created.isError).toBeFalsy();
    expect(created.json.outline.map((n) => n.id)).toEqual(['toc', 'intro']);

    const patched = await call('patch_doc', {
      file: 'docs/plan.jhdoc.yaml',
      ops: [
        { op: 'replace', id: 'intro-body', block: { id: 'intro-body', part: 'text', text: '**目的** を書いた' } },
        { op: 'insert', after: 'intro', block: { id: 'steps', part: 'section', title: '手順', children: [{ id: 'proc', part: 'procedure', items: [{ id: 'p1', title: '始める' }] }] } },
      ],
    });
    expect(patched.isError).toBeFalsy();
    expect(patched.json.written).toBe(true);
    const src = fs.readFileSync(path.join(dir, 'docs/plan.jhdoc.yaml'), 'utf8');
    expect(src.startsWith('# JH Doc (document)')).toBe(true); // 先頭のコメントは残る

    const v = await call('validate_doc', { file: 'docs/plan.jhdoc.yaml' });
    expect(v.json.ok).toBe(true);

    const one = await call('read_doc', { file: 'docs/plan.jhdoc.yaml', id: 'proc' });
    expect(one.json.block).toContain('part: procedure');

    const r = await call('render_doc', { file: 'docs/plan.jhdoc.yaml' });
    expect(r.json.html).toBe('docs/plan.html');
    expect(fs.readFileSync(path.join(dir, 'docs/plan.html'), 'utf8')).toContain('data-type="document"');
  });

  it('誤りのある書き換えは書き込まず、誤りをブロック id 付きで返す', async () => {
    await call('create_doc', { file: 'bad.jhdoc.yaml', type: 'slides', title: 'x' });
    const before = fs.readFileSync(path.join(dir, 'bad.jhdoc.yaml'), 'utf8');
    const r = await call('patch_doc', { file: 'bad.jhdoc.yaml', ops: [{ op: 'insert', parent: 'cover', block: { id: 'oops', part: 'slider' } }] });
    expect(r.isError).toBe(true);
    expect(r.json.errors).toEqual([expect.objectContaining({ code: 'unknown-part', id: 'oops' })]);
    expect(fs.readFileSync(path.join(dir, 'bad.jhdoc.yaml'), 'utf8')).toBe(before);
  });

  it('作業フォルダの外と、.jhdoc.yaml 以外のファイルは扱わない', async () => {
    const outside = await call('read_doc', { file: '../escape.jhdoc.yaml' });
    expect(outside.isError).toBe(true);
    expect(outside.json.error).toMatch(/作業フォルダ/);
    const notDoc = await call('create_doc', { file: 'x.yaml', type: 'slides', title: 'x' });
    expect(notDoc.isError).toBe(true);
    const exists = await call('create_doc', { file: 'bad.jhdoc.yaml', type: 'slides', title: 'x' });
    expect(exists.json.error).toMatch(/既にあります/);
  });

  it.skipIf(!findBrowser())('audit_doc と screenshot_doc (Chrome / Edge があるとき)', async () => {
    const a = await call('audit_doc', { file: 'docs/plan.jhdoc.yaml' });
    expect(a.isError).toBeFalsy();
    expect(a.json.type).toBe('document');
    expect(a.json.errors).toEqual([]);
    const s = await client.callTool({ name: 'screenshot_doc', arguments: { file: 'docs/plan.jhdoc.yaml', pages: [1] } });
    expect(s.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
    expect(s.content[1].data.length).toBeGreaterThan(1000);
  }, 60_000);
});
