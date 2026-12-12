// @vitest-environment node
// 読む人が操作する部品: command (コピー)・vars (文書の変数)・procedure の run / expect / 完了・tabs・table の絞り込み・system-map
import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import { loadCatalog, parseSource, render, validate } from '../src/index.js';
import { inlineToHtml, isDocLink } from '../src/inline.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

const doc = (...blocks) => parseSource(`jhdoc: 1
type: document
catalog: 1
meta: { title: 操作する部品, docNo: T-9, version: "1.0" }
body:
${blocks.map((b) => '  - ' + JSON.stringify(b)).join('\n')}
`);
function page(...blocks) {
  const d = doc(...blocks);
  const { html } = render(d, catalog);
  return { html, d: new JSDOM(html).window.document };
}
const VARS = { id: 'v', part: 'vars', items: [{ name: 'version', label: '今回の版', default: '0.1.3', warn: [{ values: ['0.1.2'], message: '既にある' }] }] };

describe('command', () => {
  it('シェルの名前・コピー ボタン・実行予測結果を出し、コードには記法を効かせない', () => {
    const { d } = page({ id: 'c', part: 'command', code: 'echo **a** `b`', expect: 'a b', expectNote: '環境で変わる' });
    const root = d.querySelector('[data-jh-id="c"]');
    expect(root.querySelector('.jh-cmd-shell').textContent).toBe('PowerShell');
    expect(root.querySelector('.jh-copy-box .jh-copy')).not.toBeNull();
    const code = root.querySelector('.jh-copy-src');
    expect(code.textContent).toBe('echo **a** `b`');
    expect(code.querySelector('strong')).toBeNull();
    expect(root.querySelector('details.jh-expect').hasAttribute('open')).toBe(true);
    expect(root.querySelector('.jh-expect-out').textContent).toBe('a b');
  });

  it('vars の変数を既定値で書き、読む人が値を入れると置き換わる印を付ける', () => {
    const { d, html } = page(VARS, { id: 'c', part: 'command', shell: 'bash', code: 'git tag v{{version}} {{unknown}}' });
    const v = d.querySelector('[data-jh-id="c"] .jh-var');
    expect(v.getAttribute('data-var')).toBe('version');
    expect(v.textContent).toBe('0.1.3');
    expect(d.querySelector('[data-jh-id="c"] .jh-copy-src').textContent).toBe('git tag v0.1.3 {{unknown}}');
    expect(d.querySelector('[data-jh-id="c"] .jh-cmd-shell').textContent).toBe('bash');
    expect(html).toContain('window.localStorage'); // 共有の実行部品 interact が入る
    expect(d.documentElement.getAttribute('data-jh-store')).toBe('jhdoc:T-9:1.0');
  });
});

describe('vars', () => {
  it('入力欄に既定値と確かめる規則を持たせる', () => {
    const { d } = page(VARS);
    const input = d.querySelector('input[data-var="version"]');
    expect(input.getAttribute('value')).toBe('0.1.3');
    expect(JSON.parse(input.getAttribute('data-warn'))).toEqual([{ values: ['0.1.2'], message: '既にある' }]);
  });
  it('本文の {{name}} も置き換わる', () => {
    const { d } = page(VARS, { id: 't', part: 'text', text: '今回は v{{version}} を出す' });
    expect(d.querySelector('[data-jh-id="t"] .jh-var').textContent).toBe('0.1.3');
  });
});

describe('inline の追加', () => {
  it('別の資料へのリンクは相対パスの .html だけを許す', () => {
    expect(isDocLink('02-system.html')).toBe(true);
    expect(isDocLink('../b/c.htm#x')).toBe(true);
    expect(isDocLink('javascript:alert(1).html')).toBe(false);
    expect(isDocLink('/abs.html')).toBe(false);
    expect(isDocLink('a.html?x=1')).toBe(false);
    expect(inlineToHtml('[図](02-system.html)')).toBe('<a href="02-system.html" class="jh-doclink">図</a>');
    expect(inlineToHtml('[x](javascript:alert(1))')).toBe('[x](javascript:alert(1))');
  });
});

describe('procedure の run / expect / 完了', () => {
  const proc = { id: 'p', part: 'procedure', interactive: true, items: [
    { id: 's1', title: '確かめる', run: [{ code: 'gh auth status' }], expect: 'Logged in', expectNote: '版で変わる' },
    { id: 's2', title: '親', items: [{ id: 's2a', title: '子 1' }, { id: 's2b', title: '子 2', run: [{ code: 'npm ci', shell: 'cmd', label: '依存' }] }] },
  ] };
  it('手順の中にコマンドと実行予測結果を置き、末端の手順にだけ「完了」を付ける', () => {
    const { d } = page(proc);
    const s1 = d.querySelector('[data-jh-item="s1"]');
    expect(s1.querySelector('.jh-copy-src').textContent).toBe('gh auth status');
    expect(s1.querySelector('.jh-expect-out').textContent).toBe('Logged in');
    expect(s1.querySelector('input.jh-proc-check')).not.toBeNull(); // 左の丸が「完了」
    expect(s1.querySelector('.jh-cmd-shell')).toBeNull(); // いつもの PowerShell なら名前を出さない
    expect(s1.getAttribute('data-step-key')).toBe('s1');
    const parent = d.querySelector('[data-jh-item="s2"]');
    expect(parent.hasAttribute('data-step-key')).toBe(false);
    expect(parent.querySelector(':scope > .jh-proc-check')).toBeNull();
    expect(d.querySelector('.jh-proc-count').textContent).toBe('0 / 3');
    expect(d.querySelector('[data-jh-item="s2b"] .jh-cmd-shell').textContent).toBe('コマンドプロンプト');
    expect(d.querySelector('[data-jh-item="s2b"] .jh-cmd-title').getAttribute('data-jh-field')).toBe('items.1.items.1.run.0.label');
  });
  it('長い実行予測結果だけを折りたたむ', () => {
    const { d } = page({ id: 'p', part: 'procedure', items: [{ id: 'a', title: 'A', expect: '1\n2' }, { id: 'b', title: 'B', expect: '1\n2\n3\n4\n5' }] });
    expect(d.querySelector('[data-jh-item="a"] details')).toBeNull();
    expect(d.querySelector('[data-jh-item="b"] details summary').textContent).toBe('予測 (5 行)');
  });
  it('interactive でなければ、完了の丸も進み具合もない', () => {
    const { d } = page({ id: 'p', part: 'procedure', items: [{ id: 'a', title: 'A' }] });
    expect(d.querySelector('.jh-proc-bar')).toBeNull();
    expect(d.querySelector('.jh-proc-check')).toBeNull();
    expect(d.querySelector('[data-jh-item="a"] .jh-proc-title').textContent).toBe('A');
  });
});

describe('tabs と table の絞り込み', () => {
  it('children の 1 つが 1 つのタブになる', () => {
    const { d } = page({ id: 'tb', part: 'tabs', group: 'publish', labels: ['A', 'B'], children: [
      { id: 'ta', part: 'text', text: 'あ' }, { id: 'tc', part: 'text', text: 'い' }] });
    const root = d.querySelector('[data-jh-id="tb"]');
    expect(root.getAttribute('data-group')).toBe('publish');
    expect([...root.querySelectorAll('.jh-tab')].map((t) => t.textContent)).toEqual(['A', 'B']);
    expect([...root.querySelectorAll('.jh-tab-panel')].map((p) => p.textContent.trim())).toEqual(['あ', 'い']);
  });
  it('filter: true で絞り込みの欄を出す', () => {
    const { d } = page({ id: 'e', part: 'table', filter: true, columns: ['a'], rows: [['x']] });
    expect(d.querySelector('[data-jh-id="e"] input.jh-table-filter')).not.toBeNull();
  });
});

describe('system-map', () => {
  const map = (data) => ({ id: 'm', part: 'system-map', caption: '関連図', data });
  const base = {
    nodes: [{ id: 'a', label: 'A', at: [0, 0] }, { id: 'b', label: 'B', at: [1, 0] }, { id: 'c', label: 'C', at: [2, 0] }],
    edges: [{ from: 'a', to: 'b', label: '呼ぶ' }],
  };
  it('データと JS なしで読める一覧を出す', () => {
    const { d } = page(map(base));
    const root = d.querySelector('[data-jh-id="m"]');
    expect(root.querySelector('.system-map > script[type="application/json"]')).not.toBeNull();
    expect(root.querySelector('.smap-fallback li').textContent).toBe('A → B : 呼ぶ');
    expect(root.querySelector('figcaption').textContent).toContain('図 1');
  });
  it('つながっていない流れ・ない箱・同じ位置の箱を誤りにする', () => {
    const v = validate(doc(map({
      ...base,
      nodes: [...base.nodes, { id: 'd', label: 'D', at: [0, 0] }],
      edges: [...base.edges, { from: 'a', to: 'zz' }],
      scenarios: [{ label: '流れ', path: ['a', 'b', 'c'] }],
    })), catalog);
    const msgs = v.errors.map((e) => e.message).join('\n');
    expect(msgs).toContain('同じ位置');
    expect(msgs).toContain('edges[1].to が nodes にありません: zz');
    expect(msgs).toContain('b → c をつなぐ線');
  });
  it('囲みどうしが重なる置き方を誤りにする', () => {
    const v = validate(doc(map({
      groups: [{ id: 'g1', label: '中' }, { id: 'g2', label: '外' }],
      nodes: [{ id: 'a', label: 'A', at: [0, 0], group: 'g1' }, { id: 'b', label: 'B', at: [1, 0], group: 'g2' }, { id: 'c', label: 'C', at: [2, 0], group: 'g1' }],
    })), catalog);
    expect(v.errors.map((e) => e.message).join('\n')).toContain('囲み「中」と「外」が重なります');
  });
});
