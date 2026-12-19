// @vitest-environment node
// 読む人が操作する部品: code (コピー)・vars (文書の変数)・procedure の run / expect / 完了・tabs・table の絞り込み。文書での見せ方
import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import { loadCatalog, parseSource, render } from '../src/index.js';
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
const VARS = { id: 'v', part: 'vars', items: [{ name: 'version', label: '今回の版', default: '0.1.3', warn: [{ values: ['0.1.2'], text: '既にある' }] }] };

describe('code (コマンドとコード)', () => {
  it('コマンドにはシェルの名前・コピー ボタン・出るはずの結果を付け、記法を効かせない', () => {
    const { d } = page({ id: 'c', part: 'code', lang: 'powershell', code: 'echo **a** `b`', expect: 'a b', expectNote: '環境で変わる' });
    const root = d.querySelector('[data-jh-id="c"]');
    expect(root.querySelector('.code-shell').textContent).toBe('PowerShell');
    expect(root.querySelector('.jh-copy-box .jh-copy')).not.toBeNull();
    const code = root.querySelector('.jh-copy-src');
    expect(code.textContent).toBe('echo **a** `b`');
    expect(code.querySelector('strong')).toBeNull();
    expect(root.querySelector('.jh-expect-out').textContent).toBe('a b');
    expect(page({ id: 'c', part: 'code', lang: 'js', code: 'x' }).d.querySelector('.code-shell')).toBeNull();
  });

  it('vars の変数を既定値で書き、読む人が値を入れると置き換わる印を付ける', () => {
    const { d, html } = page(VARS, { id: 'c', part: 'code', lang: 'bash', code: 'git tag v{{version}} {{unknown}}' }, { id: 'j', part: 'code', lang: 'html', code: '{{version}}' });
    const v = d.querySelector('[data-jh-id="c"] .jh-var');
    expect(v.getAttribute('data-var')).toBe('version');
    expect(v.textContent).toBe('0.1.3');
    expect(d.querySelector('[data-jh-id="c"] .jh-copy-src').textContent).toBe('git tag v0.1.3 {{unknown}}');
    expect(d.querySelector('[data-jh-id="c"] .jh-copy-src').classList.contains('hl')).toBe(false); // 印を壊さないよう、色分けをしない
    expect(d.querySelector('[data-jh-id="j"] .jh-var')).toBeNull(); // コマンドでないコードの {{ }} はそのまま
    expect(html).toContain('window.localStorage'); // 共有の実行部品 interact が入る
    expect(d.documentElement.getAttribute('data-jh-store')).toBe('jhdoc:T-9:1.0');
  });

  it('diff: 足した行と消した行を色分けし、変わらない行の頭に空白があってもなくても読む', () => {
    const lines = (code) => {
      const { html } = page({ id: 'c', part: 'code', lang: 'js', diff: true, code });
      const d = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/', beforeParse(w) { w.matchMedia = () => ({ matches: false, addEventListener() {} }); } }).window.document;
      return [...d.querySelectorAll('.code .line')].map((l) => [l.className.replace('line', '').trim(), l.textContent]);
    };
    const want = [['', ' a();'], ['is-del', '-b();'], ['is-add', '+c();']];
    expect(lines('a();\n-b();\n+c();')).toEqual(want);
    expect(lines('-b();\n+c();\n a();')).toEqual([want[1], want[2], want[0]]);
  });
});

describe('vars', () => {
  it('入力欄に既定値と確かめる規則を持たせる', () => {
    const { d } = page(VARS);
    const input = d.querySelector('input[data-var="version"]');
    expect(input.getAttribute('value')).toBe('0.1.3');
    expect(JSON.parse(input.getAttribute('data-warn'))).toEqual([{ values: ['0.1.2'], text: '既にある' }]);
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
    { id: 's2', title: '親', items: [{ id: 's2a', title: '子 1' }, { id: 's2b', title: '子 2', run: [{ code: 'npm ci', lang: 'cmd', title: '依存' }] }] },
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
    expect(d.querySelector('[data-jh-item="s2b"] .jh-cmd-title').getAttribute('data-jh-field')).toBe('items.1.items.1.run.0.title');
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

describe('文書での見せ方', () => {
  it('[済み]{.ok} などは、形の付いた印になる', () => {
    const { d } = page({ id: 't', part: 'table', columns: ['a', 'b', 'c'], rows: [['[済み]{.ok}', '[未達]{.ng}', '[x]{.nope}']] });
    expect([...d.querySelectorAll('.jh-mark')].map((m) => [m.className, m.textContent])).toEqual([['jh-mark is-ok', '済み'], ['jh-mark is-ng', '未達']]);
    expect(d.querySelector('tbody').textContent).toContain('[x]{.nope}');
  });
  it('囲みは、種類を絵と言葉で示す。title で言葉を替えられる', () => {
    const { d } = page({ id: 'a', part: 'callout', variant: 'danger', text: 'x' }, { id: 'b', part: 'callout', title: '期限', text: 'y' });
    expect(d.querySelector('[data-jh-id="a"] .callout-kind').textContent).toBe('危険');
    expect(d.querySelector('[data-jh-id="a"] svg').getAttribute('viewBox')).toBe('0 0 16 16');
    expect(d.querySelector('[data-jh-id="b"] .callout-kind').textContent).toBe('期限');
  });
  it('2 列の表は左の列を見出しにし、columns を省ける', () => {
    const { d } = page({ id: 't', part: 'table', rows: [['OS', 'Windows'], ['版', 3]] });
    expect(d.querySelector('[data-jh-id="t"] thead')).toBeNull();
    expect([...d.querySelectorAll('[data-jh-id="t"] tbody th[scope="row"]')].map((c) => c.textContent)).toEqual(['OS', '版']);
    expect(d.querySelector('[data-jh-field="rows.1.0"]').textContent).toBe('版');
  });
  it('年表は縦、前と後は左右に並べる。重ねて比べるのは頼んだとき (と画像どうし) だけ', () => {
    const text = (id) => [{ id, part: 'text', text: id }];
    const { d } = page({ id: 'l', part: 'timeline', items: [{ when: '4 月', label: '設計', status: 'done' }, { label: '実装', status: 'now' }] }, { id: 'c', part: 'compare', before: text('x'), after: text('y') }, { id: 'd', part: 'compare', view: 'slider', before: text('z'), after: text('w') });
    expect(d.querySelector('.timeline').classList.contains('is-col')).toBe(true);
    expect([...d.querySelectorAll('.timeline > li')].map((l) => l.className)).toEqual(['is-done', 'is-now']);
    expect([...d.querySelectorAll('[data-jh-id="c"] .jh-compare-label')].map((l) => l.textContent)).toEqual(['変える前', '変えた後']);
    expect(d.querySelector('[data-jh-id="d"] .compare')).not.toBeNull();
  });
  it('年表は view: row で横に並べる。スライドではいつも横', () => {
    const items = [{ when: '4 月', label: '設計' }, { when: '5 月', label: '実装' }];
    const { d } = page({ id: 'l', part: 'timeline', view: 'row', items });
    expect(d.querySelector('.timeline').className).toContain('is-wide');
    expect(d.querySelector('[data-jh-field="items.1.label"]').textContent).toBe('実装');
  });
  it('題の下に、状態・担当・期限を 1 行で出す', () => {
    const src = { ...doc({ id: 't', part: 'text', text: 'x' }), meta: { title: 'T', status: 'review', owner: '企画', due: '4/30' } };
    const d = new JSDOM(render(src, catalog).html).window.document;
    expect(d.querySelector('.jh-cover-now').textContent).toBe('レビュー中担当企画期限4/30');
  });
});
