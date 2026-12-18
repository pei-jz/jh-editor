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
}, 30_000);

async function call(name, args) {
  const r = await client.callTool({ name, arguments: args });
  const json = JSON.parse(r.content[0].text);
  return { ...r, json };
}

describe('jhdoc MCP', () => {
  it('仕様 12 章の道具を出す', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['audit_doc', 'create_doc', 'create_part', 'create_theme', 'diff_doc', 'get_guide', 'list_blueprints', 'patch_doc', 'preview_themes', 'read_doc', 'render_doc', 'screenshot_doc', 'skim_doc', 'validate_doc']);
  });

  it('get_guide: 規則と部品カタログ、指定した部品のスキーマと見本', async () => {
    const { json } = await call('get_guide', { type: 'slides', parts: ['card'] });
    expect(json.rules.length).toBeGreaterThan(3);
    expect(json.parts.card.use).toBeTruthy();
    expect(json.parts.section).toBeUndefined(); // slides では使えない部品は出さない
    expect(json.details.card.schema.additionalProperties).toBe(false);
    expect(json.details.card.sample).toContain('part: card');
  });

  it('頼み (requests): 人が残した頼みを read_doc で読み、直したら resolve-request で済みにする', async () => {
    await call('create_doc', { file: 'req.jhdoc.yaml', type: 'document', title: '頼み', points: ['要点を言い切る'] });
    const added = await call('patch_doc', { file: 'req.jhdoc.yaml', ops: [{ op: 'request', target: 'intro', text: '題をもっと具体的に' }] });
    expect(added.isError).toBeFalsy();
    const whole = await call('read_doc', { file: 'req.jhdoc.yaml' });
    expect(whole.json.requests).toEqual([{ id: 'req-1', target: 'intro', text: '題をもっと具体的に', status: 'open' }]);
    const one = await call('read_doc', { file: 'req.jhdoc.yaml', id: 'intro' });
    expect(one.json.requests).toHaveLength(1);
    const done = await call('patch_doc', { file: 'req.jhdoc.yaml', ops: [
      { op: 'set', id: 'intro', field: 'title', value: '導入の目的' },
      { op: 'resolve-request', id: 'req-1', reply: '題を「導入の目的」にした' },
    ] });
    expect(done.isError).toBeFalsy();
    expect((await call('read_doc', { file: 'req.jhdoc.yaml' })).json.requests).toBeUndefined();
  });

  it('create_part → get_guide の customParts → 文書で x- を使う', async () => {
    const made = await call('create_part', {
      name: 'risk', label: 'リスク', use: 'リスクと対策を対で示す',
      params: { risk: { label: 'リスク', required: true }, action: { label: '対策' } },
      template: [{ id: 'box', part: 'callout', variant: 'warn', text: '{{risk}}' }, { id: 'act', part: 'text', text: '対策: {{action}}' }],
    });
    expect(made.isError).toBeFalsy();
    expect(made.json.part).toBe('x-risk');
    const bad = await call('create_part', { name: 'bad', template: [{ id: 'a', part: 'slide' }] });
    expect(bad.isError).toBe(true);
    const g = await call('get_guide', { type: 'document', parts: ['x-risk'] });
    expect(g.json.customParts['x-risk'].params.risk).toEqual({ label: 'リスク', required: true });
    expect(g.json.partDefaults.card.variant).toEqual(['accent', 'dim']);
    expect(g.json.details['x-risk'].template).toHaveLength(2);
    await call('create_doc', { file: 'risk.jhdoc.yaml', type: 'document', title: 'リスク', points: ['要点を言い切る'] });
    const p = await call('patch_doc', { file: 'risk.jhdoc.yaml', ops: [{ op: 'insert', parent: 'intro', block: { id: 'r1', part: 'x-risk', risk: '人が足りない', action: '外部に頼む' } }] });
    expect(p.isError).toBeFalsy();
    const r = await call('render_doc', { file: 'risk.jhdoc.yaml' });
    expect(r.isError).toBeFalsy();
  });

  it('要点を決めないと作れない。skim_doc は拾い読みで目に入る所だけを返す', async () => {
    const no = await call('create_doc', { file: 'nopoint.jhdoc', type: 'document', title: '要点なし' });
    expect(no.isError).toBe(true);
    expect(fs.existsSync(path.join(dir, 'nopoint.jhdoc'))).toBe(false);
    const made = await call('create_doc', { file: 'point.jhdoc', type: 'slides', title: '要点あり', goal: '公開を承認する', points: ['公開してよい', '残りは 1 件'] });
    expect(made.isError).toBeFalsy();
    expect(made.json.outline.some((n) => n.id === 'keypoints-slide')).toBe(true);
    const s = await call('skim_doc', { file: 'point.jhdoc' });
    expect(s.json.skim).toContain('[要点] 公開してよい');
    expect(s.json.check[0]).toContain('公開を承認する');
    expect(s.json.issues.some((x) => x.code === 'no-proof')).toBe(true);
  });

  it('テーマは、言われなければ同じフォルダの資料にそろえる。担当と期限は題の下に出る', async () => {
    await call('create_doc', { file: 'team/a.jhdoc', type: 'document', title: 'A', points: ['言い切る'], theme: 'washi' });
    await call('create_doc', { file: 'team/b.jhdoc', type: 'document', title: 'B', points: ['言い切る'], owner: '企画', due: '4/30' });
    const text = fs.readFileSync(path.join(dir, 'team/b.jhdoc'), 'utf8');
    expect(text).toContain('base: washi');
    expect(text).toMatch(/owner: 企画\n\s+due: 4\/30/);
  });

  it('patch_doc は、名前の言い換えや data の包みを決まった形に直して書き、何を直したかを返す', async () => {
    await call('create_doc', { file: 'tidy.jhdoc', type: 'document', title: 'T', points: ['言い切る'] });
    const r = await call('patch_doc', { file: 'tidy.jhdoc', ops: [
      { op: 'insert', parent: 'intro', block: { id: 'c1', part: 'chart', data: { labels: ['a', 'b'], series: [{ name: 'X', data: [1, 2] }] } } },
      { op: 'insert', parent: 'intro', block: { id: 'k1', part: 'card', title: '題', body: '説明' } },
    ] });
    expect(r.isError).toBeFalsy();
    expect(r.json.tidied).toEqual(expect.arrayContaining(['c1: series.0.data → values', 'k1: body → text']));
    const again = await call('patch_doc', { file: 'tidy.jhdoc', ops: [{ op: 'set', id: 'c1', field: 'series', value: [{ name: 'Y', values: [3, 4] }] }] });
    expect(again.json.tidied).toEqual(['c1: series.0.name → label']);
    expect((await call('read_doc', { file: 'tidy.jhdoc', id: 'c1' })).json.block).toContain('label: Y');
  });

  it('create_doc → patch_doc → validate_doc → read_doc → render_doc', async () => {
    const created = await call('create_doc', { file: 'docs/plan.jhdoc.yaml', type: 'document', title: '計画', points: ['要点を言い切る'], docNo: 'P-1' });
    expect(created.isError).toBeFalsy();
    expect(created.json.outline.map((n) => n.id)).toEqual(['keypoints', 'toc', 'intro']);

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

  it('get_guide を読まなくても、create_doc の返事と誤りの手がかりだけで書ける', async () => {
    const made = await call('create_doc', { file: 'hint.jhdoc', type: 'document', title: '手がかり', points: ['言い切る'] });
    expect(made.json.guide.parts.diagram).toContain('label');
    expect(made.json.guide.parts.slide).toBeUndefined();
    expect(JSON.stringify(made.json.guide).length).toBeLessThan(9000); // 全部のガイドより、ずっと短く
    const put = (block) => call('patch_doc', { file: 'hint.jhdoc', dry_run: true, ops: [{ op: 'insert', parent: 'intro', block }] });
    const unknown = await put({ id: 'p', part: 'paragraph', text: 'x' });
    expect(unknown.json.availableParts).toEqual(expect.arrayContaining(['text', 'diagram', 'stats', 'more']));
    const broken = await put({ id: 'd', part: 'diagram', text: 'a -> b' });
    expect(broken.json.availableParts).toBeUndefined();
    expect(broken.json.howToWrite.diagram.sample).toContain('label:');
  });

  it('誤りのある書き換えは書き込まず、誤りをブロック id 付きで返す', async () => {
    await call('create_doc', { file: 'bad.jhdoc.yaml', type: 'slides', title: 'x', points: ['要点を言い切る'] });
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
    const notDoc = await call('create_doc', { file: 'x.yaml', type: 'slides', title: 'x', points: ['要点を言い切る'] });
    expect(notDoc.isError).toBe(true);
    const exists = await call('create_doc', { file: 'bad.jhdoc.yaml', type: 'slides', title: 'x', points: ['要点を言い切る'] });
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

describe('jhdoc MCP (第 4 段階: ひな形・版・差分・自作テーマ・roots)', () => {
  it('list_blueprints と get_guide の blueprint', async () => {
    const { json } = await call('list_blueprints', { type: 'document' });
    expect(json.blueprints.map((b) => b.id)).toEqual(['architecture', 'business-flow', 'checklist', 'design-doc', 'explainer', 'procedure', 'review']);
    expect(json.blueprints.find((b) => b.id === 'design-doc').outline.map((n) => n.id)).toContain('open-issues');
    const g = await call('get_guide', { blueprint: 'procedure' });
    expect(g.json.blueprint.rules[0]).toMatch(/1 つの操作/);
    expect(g.json.blueprints.length).toBe(9);
  });

  it('ひな形から作り、中身を入れ、bump して前の版と比べる (diff_doc と render_doc の compare)', async () => {
    const c = await call('create_doc', { file: 'proc.jhdoc.yaml', blueprint: 'procedure', title: 'リリース手順', points: ['要点を言い切る'], docNo: 'OPS-9' });
    expect(c.isError).toBeFalsy();
    expect(c.json.rules.length).toBeGreaterThan(2);
    fs.copyFileSync(path.join(dir, 'proc.jhdoc.yaml'), path.join(dir, 'proc-v0.1.jhdoc.yaml'));
    const p = await call('patch_doc', {
      file: 'proc.jhdoc.yaml',
      ops: [
        { op: 'replace', id: 'purpose-body', block: { id: 'purpose-body', part: 'text', text: 'インストーラーを公開する' } },
        { op: 'delete', id: 'troubleshoot' },
        { op: 'bump', summary: '目的を書いた' },
      ],
    });
    expect(p.isError).toBeFalsy();
    expect(p.json.version).toBe('0.2');
    expect(p.json.revision.summary).toBe('目的を書いた');
    const d = await call('diff_doc', { file: 'proc.jhdoc.yaml', against: 'proc-v0.1.jhdoc.yaml' });
    expect(d.json.changed.find((x) => x.id === 'purpose-body').fields).toEqual([{ field: 'part', before: 'placeholder', after: 'text' }]); // 同じ id で部品が変わったものは「変更 (part)」
    expect(d.json.removed.map((x) => x.id)).toEqual(['troubleshoot']);
    expect(d.json.meta.map((m) => m.path)).toContain('meta.version');
    const r = await call('render_doc', { file: 'proc.jhdoc.yaml', compare: 'proc-v0.1.jhdoc.yaml' });
    expect(r.json.changes).toMatch(/削除: 困ったとき/);
    expect(fs.readFileSync(path.join(dir, 'proc.html'), 'utf8')).toContain('jh-change-toggle');
  });

  it('create_theme で自作テーマを作り、文書から使える。CSS などは拒否する', async () => {
    const bad = await call('create_theme', { id: 'evil', base: 'default', tokens: { accent: 'red; } body { display: none' } });
    expect(bad.isError).toBe(true);
    const t = await call('create_theme', { id: 'acme', label: 'ACME', base: 'corporate', style: { heading: 'band' }, tokens: { accent: '#c2410c' } });
    expect(t.json.file).toBe('themes/acme.theme.yaml');
    const p = await call('patch_doc', { file: 'proc.jhdoc.yaml', ops: [{ op: 'set-doc', path: 'theme.base', value: 'acme' }] });
    expect(p.isError).toBeFalsy();
    const g = await call('get_guide', {});
    expect(g.json.themes.custom).toEqual(['acme']);
  });

  it('作業フォルダは MCP の roots に追従する', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-mcp-roots-'));
    const { ListRootsRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
    const { pathToFileURL } = await import('node:url');
    const server = createServer({ root: dir });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c2 = new Client({ name: 'roots', version: '0' }, { capabilities: { roots: { listChanged: false } } });
    c2.setRequestHandler(ListRootsRequestSchema, async () => ({ roots: [{ uri: pathToFileURL(other).href, name: 'other' }] }));
    await c2.connect(b);
    const r = await c2.callTool({ name: 'create_doc', arguments: { file: 'r.jhdoc.yaml', type: 'slides', title: 'roots', points: ['要点を言い切る'] } });
    expect(r.isError).toBeFalsy();
    expect(fs.existsSync(path.join(other, 'r.jhdoc.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'r.jhdoc.yaml'))).toBe(false);
    await c2.close();
    fs.rmSync(other, { recursive: true, force: true });
  });

  it.skipIf(!findBrowser())('preview_themes: 複数のテーマで描いて 1 枚に並べる (Chrome / Edge があるとき)', async () => {
    const r = await client.callTool({ name: 'preview_themes', arguments: { file: 'proc.jhdoc.yaml', themes: ['default', 'acme'] } });
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(r.content[0].text).themes).toEqual(['default', 'acme']);
    expect(r.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' });
  }, 60_000);
});
