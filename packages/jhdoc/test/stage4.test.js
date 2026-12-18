// @vitest-environment node
// ひな形・差分と変更点の表示・版を上げる (bump)・final の保護・自作テーマのテスト
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import {
  loadCatalog, validate, render, parseSource, listBlueprints, findBlueprint, docFromBlueprint, checkBlueprint,
  diffDocs, diffSummary, wordDiff, checkCustomTheme, loadPrevious, workspaceDirs,
} from '../src/index.js';
import { tokenize } from '../src/diff.js';
import { patchSource, PatchError, nextVersion } from '../src/patch.js';
import { FIXTURES } from './catalog-deck.js';

let catalog, tmp;
beforeAll(async () => {
  catalog = await loadCatalog();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-stage4-'));
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const doc = (body, extra = {}) => ({ jhdoc: 1, type: 'document', catalog: 1, meta: { title: '文書' }, body, ...extra });
const sec = (id, title, children) => ({ id, part: 'section', title, children });
const text = (id, t) => ({ id, part: 'text', text: t });

describe('ひな形 (仕様 15 章)', () => {
  it('15.2 の種類がそろい、どれから作った文書も検証を通り (未記入は注意だけ)、描画できる', () => {
    const { blueprints, errors } = listBlueprints();
    expect(errors).toEqual([]);
    expect(blueprints.map((b) => b.id)).toEqual(['architecture', 'business-flow', 'checklist', 'design-doc', 'explainer', 'procedure', 'progress-report', 'proposal', 'review']);
    for (const bp of blueprints) {
      expect(bp.use, bp.id).toBeTruthy();
      expect(bp.rules.length, bp.id).toBeGreaterThan(2);
      const r = checkBlueprint(bp, catalog);
      expect(r.errors, bp.id).toEqual([]);
      expect(new Set(r.warnings.map((w) => w.code)), bp.id).toEqual(new Set(['placeholder']));
      const d = docFromBlueprint(bp, { title: '題', date: '2026-12-05' });
      expect(render(d, catalog).html, bp.id).toContain('jh-placeholder');
    }
  });

  it('ひな形の題・担当・初版の改訂履歴が文書に入る。見た目は決めず、テーマに任せる', () => {
    const d = docFromBlueprint(findBlueprint('design-doc'), { title: '基本設計', docNo: 'D-1', owner: '設計課', date: '2026-12-05' });
    expect(d.type).toBe('document');
    expect(d.theme).toEqual({ base: 'default' });
    expect(d.meta).toMatchObject({ title: '基本設計', docNo: 'D-1', owner: '設計課', status: 'draft', version: '0.1' });
    expect(d.meta.revisions[0]).toMatchObject({ version: '0.1', date: '2026-12-05' });
    const slides = docFromBlueprint(findBlueprint('proposal'), { title: '導入の提案' });
    expect(slides.body[0]).toMatchObject({ layout: 'title', title: '導入の提案' });
  });

  it('ワークスペースの blueprints/ を読み、同じ id は同梱より優先する。壊れたひな形は errors に出す', () => {
    const dir = path.join(tmp, 'blueprints');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'proposal.yaml'), 'id: proposal\nlabel: 社内の提案\ntype: slides\nuse: 社内向け\nrules: [短く書く]\nbody:\n  - { id: cover, part: slide, layout: title, title: x }\n');
    fs.writeFileSync(path.join(dir, 'broken.yaml'), 'id: broken\nlabel: x\n');
    const { blueprints, errors } = listBlueprints({ dirs: [dir] });
    expect(blueprints.find((b) => b.id === 'proposal')).toMatchObject({ label: '社内の提案', source: 'workspace' });
    expect(errors.map((e) => path.basename(e.file))).toEqual(['broken.yaml']);
  });
});

describe('差分 (仕様 16.3)', () => {
  const before = () => doc([
    sec('a', '目的', [text('a-t', '署名付きのインストーラーを作る'), text('a-u', '消す段落')]),
    sec('b', '手順', [text('b-t', '手順の本文')]),
    sec('c', '付録', [text('c-t', 'x')]),
  ]);

  it('id で突き合わせ、追加・変更・削除を出す。並べ替え・移動だけは変更にしない', () => {
    const after = before();
    after.body[0].children[0].text = '署名付きの新しいインストーラーを作る';
    after.body[0].children.splice(1, 1);
    after.body[1].children.push(text('b-new', '足した'));
    after.body.reverse(); // 章の並べ替え
    const d = diffDocs(before(), after, catalog);
    expect(d.added.map((x) => x.id)).toEqual(['b-new']);
    expect(d.changed.map((x) => x.id)).toEqual(['a-t']);
    expect(d.removed).toEqual([expect.objectContaining({ id: 'a-u', parent: 'a', before: null })]);
    expect(d.moved).toEqual([]);
    expect(d.changed[0].fields[0].words.filter((w) => w.t !== 'same')).toEqual([{ t: 'ins', v: '新しい' }]);
    expect(diffSummary(d, after, catalog)).toBe('追加: 足した / 変更: 署名付きの新しいインストーラーを作る / 削除: 消す段落');
  });

  it('親ごと追加・削除したブロックは、親にまとめる。ほかの親へ移したものは moved に出す', () => {
    const after = before();
    after.body.splice(2, 1); // 付録ごと削除
    after.body.push(sec('d', '新しい章', [text('d-t', 'y')]));
    const moved = after.body[1].children.pop();
    after.body[0].children.push(moved);
    const d = diffDocs(before(), after, catalog);
    expect(d.added.map((x) => x.id)).toEqual(['d']);
    expect(d.removed.map((x) => x.id)).toEqual(['c']);
    expect(d.moved.map((x) => x.id)).toEqual(['b-t']);
  });

  it('語は文字の種類の切れ目で分ける (ICU に頼らない)', () => {
    expect(tokenize('版の番号はGitHubで2回')).toEqual(['版', 'の', '番号', 'は', 'GitHub', 'で', '2', '回']);
    expect(wordDiff('版を上げる', '版の番号を上げる')).toEqual([{ t: 'same', v: '版' }, { t: 'ins', v: 'の番号' }, { t: 'same', v: 'を上げる' }]);
  });

  it('render の compare: 印・削除の位置・目次の印・切り替えと一覧が入り、2 回描いても同じ', () => {
    const after = before();
    after.body[0].children[0].text = '変えた';
    after.body[0].children.splice(1, 1);
    after.body[1].children.unshift(text('b-new', '足した'));
    const out = render(after, catalog, { compare: before() });
    expect(out.html).toBe(render(after, catalog, { compare: before() }).html);
    const d = new JSDOM(out.html).window.document;
    expect(d.querySelector('[data-jh-id="a-t"]').getAttribute('data-jh-change')).toBe('changed');
    expect(d.querySelector('[data-jh-id="b-new"]').getAttribute('data-jh-change')).toBe('added');
    const ghost = d.querySelector('.jh-removed[data-jh-removed-id="a-u"]');
    expect(ghost.parentElement.getAttribute('data-jh-id')).toBe('a');
    expect(ghost.querySelector('[data-jh-id]')).toBeNull(); // 削除したブロックの中に id の印を残さない
    expect(d.querySelector('.jh-nav-link[data-target="a"]').getAttribute('data-change')).toBe('changed');
    expect(d.querySelector('.jh-change-toggle').textContent).toBe('変更点を表示 (3)');
    expect(d.querySelector('.jh-change-panel').hasAttribute('hidden')).toBe(true);
    expect(d.querySelector('.jh-change-panel ins').textContent).toBe('変えた');
    expect(render(after, catalog).html).not.toContain('jh-change-toggle');
  });

  it('前の版は、ファイルか git の版 (REV:path) から読む', () => {
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'pipe' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    fs.writeFileSync(path.join(repo, 'a.jhdoc.yaml'), 'jhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: 一版目 }\nbody: []\n');
    git('add', '.');
    git('commit', '-q', '-m', 'v1');
    fs.writeFileSync(path.join(repo, 'a.jhdoc.yaml'), 'jhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: 二版目 }\nbody: []\n');
    expect(loadPrevious('HEAD:a.jhdoc.yaml', { cwd: repo }).meta.title).toBe('一版目');
    expect(loadPrevious('a.jhdoc.yaml', { cwd: repo }).meta.title).toBe('二版目');
    expect(() => loadPrevious('HEAD:nope.yaml', { cwd: repo })).toThrow(/git の版を読めません/);
  });
});

describe('版を上げる (bump) と final の保護 (仕様 16.1, 16.2)', () => {
  const FINAL = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 手順書
  status: final
  version: "1.1"
  revisions:
    - { version: "1.1", date: 2026-12-05, summary: 二版 }
    - { version: "1.0", date: 2026-11-20, summary: 初版 }
  approvals:
    - { role: 承認, name: 管理者, date: 2026-12-05, version: "1.1" }
body:
  - id: a
    part: section
    title: 目的
    children:
      - { id: a-t, part: text, text: 本文 }
`;

  it('final の文書の中身は、bump と一緒でなければ変えられない (状態と承認の記録は変えてよい)', () => {
    expect(() => patchSource(FINAL, [{ op: 'set', id: 'a-t', field: 'text', value: '変更' }], catalog)).toThrow(PatchError);
    const ok = patchSource(FINAL, [{ op: 'set-doc', path: 'meta.status', value: 'review' }], catalog);
    expect(ok.doc.meta.status).toBe('review');
  });

  it('bump: 版を進め、draft に戻し、改訂履歴の先頭に差分から作った summary を 1 行足す (ほかの行は変えない)', () => {
    const r = patchSource(FINAL, [{ op: 'bump', author: '開発' }, { op: 'set', id: 'a-t', field: 'text', value: '新しい本文' }], catalog, { today: '2026-12-06' });
    expect(r.doc.meta).toMatchObject({ version: '1.2', status: 'draft' });
    expect(r.doc.meta.revisions[0]).toEqual({ version: '1.2', date: '2026-12-06', author: '開発', summary: '変更: 新しい本文' });
    expect(r.text).toContain('    - { version: "1.2", date: 2026-12-06, author: 開発, summary: "変更: 新しい本文" }\n    - { version: "1.1", date: 2026-12-05, summary: 二版 }');
    expect(r.reformatted).toEqual([]);
  });

  it('bump は 1 つだけ。版の番号は 1.1 → 1.2、1 → 2、無ければ 1.0', () => {
    expect(() => patchSource(FINAL, [{ op: 'bump' }, { op: 'bump' }], catalog)).toThrow(/1 つだけ/);
    expect([nextVersion('1.1'), nextVersion('1'), nextVersion('1.0.9'), nextVersion(undefined)]).toEqual(['1.2', '2', '1.0.10', '1.0']);
    const plain = patchSource('jhdoc: 1\ntype: document\ncatalog: 1\nmeta:\n  title: x\nbody: []\n', [{ op: 'bump', summary: '初版' }], catalog, { today: '2026-12-06' });
    expect(plain.doc.meta).toMatchObject({ version: '1.0', revisions: [{ version: '1.0', date: '2026-12-06', summary: '初版' }] });
  });
});

describe('自作テーマ (仕様 6.2)', () => {
  let themes;
  beforeAll(() => {
    themes = path.join(tmp, 'ws', 'themes');
    fs.mkdirSync(themes, { recursive: true });
    fs.copyFileSync(path.join(FIXTURES, 'sample-screen.png'), path.join(themes, 'logo.png'));
    fs.writeFileSync(path.join(themes, 'acme.theme.yaml'), 'id: acme\nlabel: ACME 社内標準\nbase: corporate\nstyle: { heading: band, radius: small }\ntokens: { accent: "#c2410c" }\nlogo: acme-logo\nassets: { acme-logo: logo.png }\n');
  });

  it('CSS や知らないキー・使えない値・同梱と同じ id・無いロゴを拒否する', () => {
    expect(checkCustomTheme({ id: 'x', base: 'default', css: 'body{}' })[0]).toMatch(/CSS は書けません/);
    expect(checkCustomTheme({ id: 'x', base: 'nope' })[0]).toMatch(/base/);
    expect(checkCustomTheme({ id: 'default', base: 'default' })[0]).toMatch(/同梱テーマ/);
    expect(checkCustomTheme({ id: 'x', base: 'default', tokens: { accent: 'url(x)' } }).join()).toMatch(/使えない文字/);
    expect(checkCustomTheme({ id: 'x', base: 'default', style: { heading: 'fancy' } }).join()).toMatch(/heading/);
    expect(checkCustomTheme({ id: 'x', base: 'default', logo: 'nope' }).join()).toMatch(/logo/);
  });

  it('文書の theme.base から参照でき、テーマの style・tokens に文書の指定が重なる。ロゴは表紙に出る', () => {
    const d = doc([sec('a', '章', [text('a-t', 'x')])], { theme: { base: 'acme', style: { radius: 'none' }, tokens: { 'accent-2': '#0369a1' } } });
    expect(validate(d, catalog).errors.map((e) => e.code)).toEqual(['theme']); // themes/ を渡さなければ見つからない
    const out = render(d, catalog, { themeDirs: [themes] }).html;
    const h = new JSDOM(out).window.document;
    expect(h.documentElement.getAttribute('data-theme')).toBe('acme');
    expect(h.documentElement.getAttribute('data-style-heading')).toBe('band');
    expect(h.documentElement.getAttribute('data-style-radius')).toBe('none'); // 文書の指定が勝つ
    expect(out).toContain('--accent: #c2410c;');
    expect(out).toContain('--accent-2: #0369a1;');
    expect(out).toContain('@layer theme {'); // 土台の corporate の CSS
    expect(h.querySelector('.jh-cover-logo').getAttribute('src').startsWith('data:image/png;base64,')).toBe(true);
  });

  it('ワークスペースの themes/ は、文書のフォルダから上へたどって探す', () => {
    const file = path.join(tmp, 'ws', 'docs', 'a.jhdoc.yaml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    expect(workspaceDirs(file, 'themes')).toContain(themes);
  });

  it('壊れた自作テーマは、文書の検証で理由付きの誤りになる', () => {
    fs.writeFileSync(path.join(themes, 'bad.theme.yaml'), 'id: bad\nbase: default\ncss: "body { color: red }"\n');
    const errs = validate(doc([], { theme: { base: 'bad' } }), catalog, { themeDirs: [themes] }).errors;
    expect(errs.map((e) => e.code)).toEqual(['theme']);
    expect(errs[0].message).toMatch(/CSS は書けません/);
    expect(parseSource('a: 1').a).toBe(1);
  });
});
