// @vitest-environment node
// JH Doc の文書型・番号・版と承認・スタイルの選択肢・図の中の参照のテスト
import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import { loadCatalog, validate, render } from '../src/index.js';
import { computeNumbers } from '../src/numbers.js';
import { resolveStyle, THEME_STYLE_DEFAULTS } from '../src/style.js';
import { figureText } from '../src/render.js';
import { FIXTURES } from './catalog-deck.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

function doc(body, extra = {}) {
  return { jhdoc: 1, type: 'document', catalog: 1, meta: { title: '文書' }, body, ...extra };
}
function deck(children, extra = {}) {
  return { jhdoc: 1, type: 'slides', catalog: 1, meta: { title: 'デッキ' }, body: [{ id: 's1', part: 'slide', title: '題', children }], ...extra };
}
const sec = (id, title, children = [{ id: `${id}-t`, part: 'text', text: '本文' }], extra = {}) => ({ id, part: 'section', title, children, ...extra });
const errorsOf = (d) => validate(d, catalog, { baseDir: FIXTURES }).errors;
const warningsOf = (d) => validate(d, catalog, { baseDir: FIXTURES }).warnings;
const html = (d) => render(d, catalog, { baseDir: FIXTURES }).html;
const dom = (d) => new JSDOM(html(d)).window.document;

describe('番号と相互参照 (仕様 5.7)', () => {
  const body = () => [
    sec('intro', 'はじめに', undefined, { numbered: false }),
    sec('a', '目的', [
      { id: 'a-t', part: 'text', text: '[](#b2) と [](#fig) と [](#tbl) と [](#p2) と [](#p2-1) と [](#intro)' },
      sec('a1', '範囲'),
      sec('a2', '対象外'),
    ]),
    sec('b', '方式', [
      { id: 'fig', part: 'diagram', caption: '構成', nodes: [{ id: 'x' }] },
      { id: 'tbl', part: 'table', caption: '項目', columns: ['a'], rows: [['1']] },
      { id: 'proc', part: 'procedure', items: [{ id: 'p1', title: '1 つ目' }, { id: 'p2', title: '2 つ目', items: [{ id: 'p2-1', title: '下位' }] }] },
      sec('b1', '詳細'),
      sec('b2', '例外'),
    ]),
  ];

  it('章は 1 / 1.1 と数え、numbered: false の章は数えない', () => {
    const { map, sections } = computeNumbers(doc(body()), catalog);
    expect(map.get('intro').label).toBe('');
    expect(map.get('a').label).toBe('1');
    expect(map.get('a2').label).toBe('1.2');
    expect(map.get('b2').label).toBe('2.2');
    expect(sections.map((s) => s.title)).toEqual(['はじめに', '目的', '方式']);
    expect(sections[1].children.map((s) => s.label)).toEqual(['1.1', '1.2']);
  });

  it('[](#id) は 節・図・表・手順の番号に置き換わる (番号のない章は題)', () => {
    const d = dom(doc(body()));
    const refs = [...d.querySelector('[data-jh-id="a-t"]').querySelectorAll('a.jh-ref')].map((a) => a.textContent);
    expect(refs).toEqual(['2.2 節', '図 1', '表 1', '手順 2', '手順 2-1', '「はじめに」']);
  });

  it('numbering: chapter では最上位の章が「第 n 章」になる', () => {
    const d = doc(body(), { theme: { style: { numbering: 'chapter' } } });
    const out = dom(d);
    expect(out.querySelector('[data-jh-id="b"] .jh-section-no').textContent).toBe('第 2 章');
    expect(out.querySelector('[data-jh-id="b2"] .jh-section-no').textContent).toBe('2.2');
  });

  it('手順の id への参照も検査し、重複も見つける', () => {
    expect(errorsOf(doc(body()))).toEqual([]);
    const dup = body();
    dup[1].children.push({ id: 'p2', part: 'text', text: 'x' });
    expect(errorsOf(dup.length ? doc(dup) : null).map((e) => e.code)).toEqual(['duplicate-id']);
  });
});

describe('版と承認 (仕様 16.1, 16.2)', () => {
  const meta = (m) => ({ title: '文書', ...m });
  const rev = (v) => ({ version: v, date: '2026-12-05', summary: '変更' });

  it('meta.version と revisions の先頭が一致しなければ誤り', () => {
    const d = doc([sec('a', '章')], { meta: meta({ version: '1.1', revisions: [rev('1.0')] }) });
    expect(errorsOf(d).map((e) => e.code)).toEqual(['formal']);
    expect(errorsOf(doc([sec('a', '章')], { meta: meta({ version: '1.0', revisions: [rev('1.0')] }) }))).toEqual([]);
    expect(errorsOf(doc([sec('a', '章')], { meta: meta({ revisions: [rev('1.0')] }) })).map((e) => e.code)).toEqual(['formal']);
  });

  it('final には今の版の承認が必要', () => {
    const base = { version: '1.1', revisions: [rev('1.1')], status: 'final' };
    expect(errorsOf(doc([sec('a', '章')], { meta: meta(base) })).map((e) => e.code)).toEqual(['formal']);
    const old = { ...base, approvals: [{ role: '承認', name: 'A', date: '2026-12-01', version: '1.0' }] };
    expect(errorsOf(doc([sec('a', '章')], { meta: meta(old) })).map((e) => e.code)).toEqual(['formal']);
    const ok = { ...base, approvals: [{ role: '承認', name: 'A', date: '2026-12-05', version: '1.1' }] };
    expect(errorsOf(doc([sec('a', '章')], { meta: meta(ok) }))).toEqual([]);
  });

  it('未記入の場所: final では誤り、それ以外は注意', () => {
    const body = [sec('a', '章', [{ id: 'ph', part: 'placeholder', intent: '図を入れる' }])];
    const final = { version: '1.0', revisions: [rev('1.0')], status: 'final', approvals: [{ role: '承認', name: 'A', date: '2026-12-05', version: '1.0' }] };
    expect(errorsOf(doc(body, { meta: meta(final) })).map((e) => [e.code, e.id])).toEqual([['placeholder', 'ph']]);
    expect(errorsOf(doc(body))).toEqual([]);
    expect(warningsOf(doc(body)).map((w) => w.code)).toContain('placeholder');
  });
});

describe('図の中の参照 (check.js)', () => {
  const codesOf = (d) => errorsOf(d).map((e) => e.code);

  it('diagram: 線の両端・steps の on・囲み', () => {
    const data = {
      nodes: [{ id: 'a' }, { id: 'b', children: { nodes: [{ id: 'b.x' }] } }],
      edges: [{ from: 'a', to: 'b.x' }, { from: 'a', to: 'nope' }],
      groups: [{ label: 'g', nodes: ['a', 'b.x'] }],
      steps: [{ on: ['a', 'zzz'], text: 'x' }, { on: 'b.x->a', text: 'x' }, { on: 'a->b.x', text: 'よい' }, { text: 'どこも指さない' }],
    };
    const errs = errorsOf(deck([{ id: 'd', part: 'diagram', ...data }]));
    expect(errs.every((e) => e.code === 'data' && e.id === 'd')).toBe(true);
    const text = errs.map((e) => e.message).join('\n');
    for (const word of ['edges[1].to の箱がありません: nope', 'steps[0].on の箱がありません: zzz', '線は逆向き', '同じ階層にありません: b.x']) expect(text).toContain(word);
    expect(errs).toHaveLength(4);
    const two = { nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] };
    expect(errorsOf(deck([{ id: 'd', part: 'diagram', ...two, steps: [{ text: 'x' }], flows: [{ label: 'f', steps: [{ text: 'x' }] }] }]))[0].message).toContain('steps と flows は両方書けません');
  });

  it('diagram: text だけで label のない箱を、図ごとに 1 つの誤りにする', () => {
    const errs = errorsOf(deck([{ id: 'd', part: 'diagram', nodes: [{ id: 'root', text: '指摘 8 件' }, { id: 'fix', text: '直す' }, { id: 's', kind: 'start', text: '始まり' }], edges: [] }]));
    expect(errs).toHaveLength(1);
    expect(errs[0].message).toContain('label がない箱があります: root, fix。');
  });

  it('diagram: 位置 (at) は全部の箱に書き、囲みが重ならないようにする', () => {
    const at = (nodes, groups = []) => errorsOf(deck([{ id: 'd', part: 'diagram', nodes, groups }])).map((e) => e.message).join('\n');
    expect(at([{ id: 'a', at: [0, 0] }, { id: 'b' }])).toContain('ない箱: b');
    expect(at([{ id: 'a', at: [0, 0] }, { id: 'b', at: [0, 0] }])).toContain('同じ位置');
    const row = [{ id: 'a', at: [0, 0] }, { id: 'b', at: [1, 0] }, { id: 'c', at: [2, 0] }];
    expect(at(row, [{ label: '中', nodes: ['a', 'c'] }, { label: '外', nodes: ['b'] }])).toContain('囲み「中」と「外」が重なります');
    expect(at(row, [{ label: '中', nodes: ['a', 'c'] }])).toContain('箱「b」が、入っていない囲み「中」の中');
    expect(at(row, [{ label: '中', nodes: ['a', 'b'] }])).toBe('');
  });

  it('er-diagram: 関連の列、seq-diagram: participants、chart: values の数、swimlane: レーンと矢印', () => {
    expect(codesOf(deck([{ id: 'e', part: 'er-diagram', tables: [{ name: 'u', columns: ['id PK'] }], relations: [{ from: 'u.nope', to: 'u.id' }] }]))).toEqual(['data']);
    expect(codesOf(deck([{ id: 'q', part: 'seq-diagram', participants: ['A', 'B'], messages: [{ from: 'A', to: 'C' }] }]))).toEqual(['data']);
    expect(codesOf(deck([{ id: 'c', part: 'chart', labels: ['a', 'b'], series: [{ values: [1] }] }]))).toEqual(['data']);
    const sw = { lanes: [{ id: 'l1' }], nodes: [{ id: 'n1', lane: 'l1' }, { id: 'n2', lane: 'l9' }], edges: [{ from: 'n1', to: 'n3' }], steps: [{ on: 'n4', text: 'x' }] };
    expect(errorsOf(doc([{ id: 'sw', part: 'swimlane', ...sw }])).map((e) => e.message)).toHaveLength(3);
  });
});

describe('文書型の出力 (仕様 14 章)', () => {
  const sample = () => doc([
    { id: 'toc', part: 'toc', depth: 2 },
    { id: 'hist', part: 'revision-history' },
    sec('a', '目的', [sec('a1', '範囲'), sec('a2', '対象外')]),
    sec('b', '手順', [
      { id: 'proc', part: 'procedure', items: [{ id: 'p1', title: '始める', image: 'shot' }] },
      { id: 'chk', part: 'checklist', interactive: true, items: [{ id: 'c1', label: '確認した', required: true }] },
      { id: 'sw', part: 'swimlane', caption: '流れ', lanes: [{ id: 'l' }], nodes: [{ id: 'n', lane: 'l', label: '受注を登録' }] },
    ], { pageBreak: true }),
    sec('c', '用語', [{ id: 'g', part: 'glossary', items: [{ label: '版', reading: 'はん' }, { label: '改訂', reading: 'かいてい' }, { label: 'API' }] }]),
  ], {
    meta: {
      title: '手順書 "A" </style><script>x</script>', docNo: 'OPS-1', status: 'draft', version: '1.0',
      revisions: [{ version: '1.0', date: '2026-12-05', summary: '初版' }],
    },
    assets: { shot: 'sample-screen.png' },
  });

  it('文書の頭・追従する目次・本文・下書きの透かしが出る', () => {
    const d = dom(sample());
    expect(d.documentElement.getAttribute('data-type')).toBe('document');
    expect(d.querySelector('.jh-doc-bar .jh-doc-bar-no').textContent).toBe('OPS-1');
    expect(d.querySelector('.jh-doc-bar .jh-status').textContent).toBe('下書き');
    expect(d.querySelector('.jh-cover-title').textContent).toContain('手順書');
    expect([...d.querySelectorAll('.jh-doc-nav .jh-nav-link')].map((a) => a.textContent)).toEqual(['1目的', '1.1範囲', '1.2対象外', '2手順', '3用語']);
    expect(d.querySelector('.jh-watermark').textContent).toBe('下書き');
    expect(d.querySelector('.deck')).toBeNull();
    expect(d.querySelector('[data-jh-id="b"]').classList.contains('jh-page-break')).toBe(true);
    // 改訂履歴は meta.revisions から作る
    expect(d.querySelector('.jh-revisions tbody td').textContent).toBe('1.0');
  });

  it('印刷の頭と足に題・版・文書番号を出し、題の文字で <style> から抜け出せない', () => {
    const out = html(sample());
    expect(out).toContain('size: A4 portrait');
    expect(out).toContain('counter(page) " / " counter(pages)');
    expect(out).toContain('content: "版 1.0"');
    expect(out).toContain('content: "OPS-1"');
    const d = new JSDOM(out).window.document;
    // 元データ・assets・実行部品の 3 つと、業務フローのデータ 1 つ、頭の Markdown 版だけ
    expect(d.querySelectorAll('body > script').length).toBe(3);
    expect(d.querySelectorAll('script').length).toBe(5);
    expect(d.title).toContain('</style><script>');
    expect(out).not.toMatch(/content: "[^"]*<\/style>/);
  });

  it('チェックリストの保存キーは 文書番号 + 版 + 項目 id、手順の画像は data-asset', () => {
    const d = dom(sample());
    expect(d.querySelector('.jh-checklist').getAttribute('data-store-key')).toBe('jhdoc:OPS-1:1.0:');
    expect(d.querySelector('.jh-check-input').getAttribute('data-item')).toBe('c1');
    expect(d.querySelector('.jh-proc-step').getAttribute('data-jh-item')).toBe('p1');
    expect(d.querySelector('.jh-proc-image').getAttribute('data-asset')).toBe('shot');
    expect(Object.keys(JSON.parse(d.getElementById('jh-assets').textContent))).toEqual(['shot']);
  });

  it('用語集は読みの順に並ぶ', () => {
    const d = dom(sample());
    expect([...d.querySelectorAll('.jh-gloss dt > span:first-child')].map((e) => e.textContent)).toEqual(['API', '改訂', '版']);
  });

  it('図の文字を見えない一覧として出す (検索・読み上げ用)', () => {
    const d = dom(sample());
    expect([...d.querySelectorAll('[data-jh-id="sw"] .jh-sr-only li')].map((e) => e.textContent).join('\n')).toContain('受注を登録');
    expect(figureText({ nodes: [{ id: 'a', label: 'A', sub: 'B', children: { nodes: [{ label: 'C' }] } }], labels: ['4月'], tables: [{ name: 'users', columns: ['id PK bigint'] }] }))
      .toEqual(['A', 'B', 'C', '4月', 'users', 'id']);
  });

  it('使った部品の実行部品だけを入れる (業務フロー・チェックリスト)、スライドのエンジンは入れない', () => {
    const out = html(sample());
    expect(out).toContain('[swimlane]');
    expect(out).toContain('jh-check-copy');
    expect(out).not.toContain('JH Deck Engine');
    const plain = html(doc([sec('a', '章')]));
    expect(plain).not.toContain('[swimlane]');
    expect(plain).not.toContain('jh-check-copy'); // チェックリストの実行部品は入らない
  });

  it('同じ入力からは同じ HTML', () => {
    expect(html(sample())).toBe(html(sample()));
  });
});

describe('目次の幅 (境目をつまんで変える)', () => {
  const open = () => {
    const w = new JSDOM(html(doc([sec('a', '目的'), sec('b', '手順')])), { runScripts: 'dangerously', url: 'http://localhost/' }).window;
    const nav = w.document.getElementById('jh-doc-nav');
    // jsdom は大きさを測らないので、目次の幅は今の --nav-width (なければ既定の 270px) とする
    nav.getBoundingClientRect = () => { const v = parseInt(w.document.documentElement.style.getPropertyValue('--nav-width'), 10) || 270; return { left: 0, width: v, top: 0, height: 0, right: v, bottom: 0 }; };
    return { w, d: w.document, handle: w.document.querySelector('.jh-doc-layout > .jh-nav-resizer') };
  };
  const key = (w, el, k) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true }));

  it('目次と本文の境目に取っ手を置き、キーでも幅を変えられて、決めた幅を覚える', () => {
    const { w, d, handle } = open();
    expect(handle.getAttribute('role')).toBe('separator');
    expect(handle.getAttribute('aria-controls')).toBe('jh-doc-nav');
    key(w, handle, 'ArrowRight');
    expect(d.documentElement.style.getPropertyValue('--nav-width')).toBe('286px');
    expect(w.localStorage.getItem('jhdoc:nav-width')).toBe('286');
  });

  it('狭すぎ・広すぎにはならず、ダブルクリックで元の幅に戻る', () => {
    const { w, d, handle } = open();
    for (let i = 0; i < 40; i++) key(w, handle, 'ArrowLeft');
    expect(d.documentElement.style.getPropertyValue('--nav-width')).toBe('160px');
    for (let i = 0; i < 40; i++) key(w, handle, 'ArrowRight');
    expect(d.documentElement.style.getPropertyValue('--nav-width')).toBe(`${Math.min(640, w.innerWidth / 2)}px`); // 画面の半分まで
    handle.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
    expect(d.documentElement.style.getPropertyValue('--nav-width')).toBe('');
    expect(w.localStorage.getItem('jhdoc:nav-width')).toBeNull();
  });

  it('コピーのボタンは、エディタの中ではエディタに文字を渡す (閉じた枠はクリップボードに触れないため)', async () => {
    const w = new JSDOM(html(doc([sec('a', '手順', [{ id: 'c', part: 'code', lang: 'powershell', code: 'npm run build' }])])), { runScripts: 'dangerously', url: 'http://localhost/' }).window;
    Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; } }); // jsdom には innerText がない
    const got = [];
    w.JhDocHostCopy = (text) => { got.push(text); return Promise.resolve(); };
    const btn = w.document.querySelector('.jh-copy');
    btn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(got).toEqual(['npm run build']);
    expect(btn.textContent).toBe('コピーしました');
  });

  it('印刷と狭い画面では取っ手を出さない', () => {
    const css = html(doc([sec('a', '目的')]));
    expect(css).toMatch(/max-width: 999px\)[\s\S]*\.jh-nav-resizer \{ display: none; \}/);
    expect(css).toMatch(/@media print[\s\S]*\.jh-nav-resizer/);
  });

  it('小さい文字は本文に対する比で決める (スライドの --fs-small のままだと本文より大きくなる)', () => {
    const css = html(doc([sec('a', '目的', [{ id: 'a-t', part: 'text', size: 'small', text: '補足' }])]));
    expect(css).toMatch(/\.jh-doc \.small \{ font-size: \.88em; \}/);
  });
});

describe('スタイルの選択肢 (仕様 6.1)', () => {
  it('テーマの既定に文書の指定を重ね、<html> の data-style-* に出す', () => {
    expect(resolveStyle({ theme: { base: 'corporate' } })).toMatchObject(THEME_STYLE_DEFAULTS.corporate);
    const d = dom(doc([sec('a', '章')], { theme: { base: 'corporate', style: { heading: 'band', density: 'compact' } } }));
    const h = d.documentElement;
    expect(h.getAttribute('data-style-heading')).toBe('band');
    expect(h.getAttribute('data-style-density')).toBe('compact');
    expect(h.getAttribute('data-style-radius')).toBe('none'); // corporate の既定
  });

  it('slides 型にも効く', () => {
    const h = dom(deck([], { theme: { base: 'default', style: { card: 'shadow', cover: 'split' } } })).documentElement;
    expect(h.getAttribute('data-style-card')).toBe('shadow');
    expect(h.getAttribute('data-style-cover')).toBe('split');
    expect(h.getAttribute('data-style-heading')).toBe('underline');
  });

  it('決まった選択肢以外は検証で拒否し、cover: image には assets の coverImage が要る', () => {
    expect(errorsOf(doc([], { theme: { style: { heading: 'fancy' } } })).map((e) => e.code)).toEqual(['schema']);
    expect(errorsOf(doc([], { theme: { style: { cover: 'image' } } })).map((e) => e.code)).toEqual(['theme']);
    expect(errorsOf(doc([], { theme: { style: { cover: 'image', coverImage: 'nope' } } })).map((e) => e.code)).toEqual(['asset']);
    const ok = doc([], { theme: { style: { cover: 'image', coverImage: 'bg' } }, assets: { bg: 'sample-screen.png' } });
    expect(errorsOf(ok)).toEqual([]);
    expect(dom(ok).querySelector('.jh-cover').getAttribute('data-asset')).toBe('bg');
  });
});

describe('章の組み立ての注意 (仕様 14.4 の structure / long)', () => {
  it('節が 1 つだけの階層・本文のない章・長すぎる文を注意する', () => {
    const w = warningsOf(doc([
      sec('a', '章', [sec('a1', '節')]),
      sec('b', '空', []),
      sec('c', '長い', [{ id: 'long', part: 'text', text: 'あ'.repeat(320) }]),
    ])).map((x) => `${x.code}:${x.id}`);
    expect(w).toEqual(expect.arrayContaining(['structure:a', 'structure:b', 'long:long']));
  });
});

describe('幅 (theme.style.width)', () => {
  const body = () => [sec('a', '章', [
    { id: 't', part: 'text', text: '本文' },
    { id: 'tbl', part: 'table', columns: ['a'], rows: [['1']] },
  ])];

  it('どのテーマも既定は wide で、選んだ値が <html> に付く', () => {
    expect(dom(doc(body())).documentElement.getAttribute('data-style-width')).toBe('wide');
    expect(dom(doc(body(), { theme: { style: { width: 'normal' } } })).documentElement.getAttribute('data-style-width')).toBe('normal');
    for (const base of Object.keys(THEME_STYLE_DEFAULTS)) expect(resolveStyle(doc(body(), { theme: { base } })).width, base).toBe('wide');
  });

  it('決まった値のほかは誤りにする', () => {
    expect(errorsOf(doc(body(), { theme: { style: { width: 'full' } } })).map((e) => e.code)).toEqual(['schema']);
  });

  it('文章は読みやすい幅に留め、表・図は欄の幅を使う CSS が入る', () => {
    const out = html(doc(body()));
    expect(out).toContain('--wide-width: 64em');
    expect(out).toMatch(/\[data-jh-part="table"\][^{]*\{ max-width: none; \}/s);
    expect(out).toContain('[data-style-width="narrow"] { --wide-width: var(--doc-width); }');
  });
});

describe('型の見直し (読む資料)', () => {
  it('architecture と explainer のひな形は文書型で、そのまま検証を通る', async () => {
    const { listBlueprints, docFromBlueprint } = await import('../src/blueprints.js');
    const all = listBlueprints().blueprints;
    for (const id of ['architecture', 'explainer']) {
      const bp = all.find((b) => b.id === id);
      expect(bp.type).toBe('document');
      const d = docFromBlueprint(bp, { title: '題' });
      expect(errorsOf(d)).toEqual([]);
      expect(d.body.some((b) => b.part === 'slide')).toBe(false);
    }
    expect(all.filter((b) => b.type === 'slides').map((b) => b.id)).toEqual(['progress-report', 'proposal']);
  });

  it('スライドには題の目次 (T・?toc) が入る', () => {
    const out = html(deck([{ id: 't', part: 'text', text: '本文' }]));
    expect(out).toContain('function toggleOutline');
    expect(out).toContain('<td>T</td><td>目次 (スライドの題の一覧)</td>');
    expect(out).toContain('.deck-outline {');
  });
});

describe('形式の誤りの文', () => {
  it('正規表現ではなく書き方の例で伝える', () => {
    const msgs = errorsOf(doc([{ id: 'c', part: 'code', code: 'x', mark: '1..3' }], { meta: { title: '文書', date: '2026/4/1', version: 'v1' } })).map((e) => e.message);
    expect(msgs).toContain('/meta/date: 形式が違います。年-月-日 で書いてください (例: 2026-04-01)');
    expect(msgs.some((m) => m.includes('/meta/version') && m.includes('1.2.3'))).toBe(true);
    expect(msgs.some((m) => m.includes('/body/0/mark') && m.includes('2-4'))).toBe(true);
    expect(msgs.join('\n')).not.toContain(String.fromCharCode(92) + 'd');
  });
});
