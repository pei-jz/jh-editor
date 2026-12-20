// つながったセル・注・取り消し線・数式と、場面・試算などの部品
import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import { loadCatalog, render, validate, inlineToHtml } from '../src/index.js';
import { spansOf, addRow, removeRow, addColumn, removeColumn, joinCells, splitCells } from '../src/cells.js';
import { mathError, mathToHtml } from '../src/math.js';
import { compile, run } from '../src/formula.js';
import { framesOf } from '../src/scene.js';
import { toMarkdown } from '../src/markdown.js';
import { FIXTURES, readSamples } from './catalog-deck.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });
const doc = (body, more = {}) => ({ jhdoc: 1, type: 'document', catalog: 1, meta: { title: 'x' }, theme: { base: 'default' }, body, ...more });
const dom = (body, more) => new JSDOM(render(doc(body, more), catalog, { baseDir: FIXTURES }).html).window.document;
const errors = (body) => validate(doc(body), catalog).errors.map((e) => e.message);
const table = (rows, more = {}) => ({ id: 't', part: 'table', rows, ...more });

describe('つながったセル', () => {
  const rows = [['a', '<', 'b'], ['^', '<', 'c'], ['d', 'e', 'f']];
  it('rowspan・colspan になり、印の所にセルを出さない', () => {
    const d = dom([table(rows, { columns: ['x', '<', 'y'] })]);
    const a = d.querySelector('tbody td');
    expect([a.textContent, a.rowSpan, a.colSpan]).toEqual(['a', 2, 2]);
    expect([...d.querySelectorAll('tbody tr')].map((r) => r.cells.length)).toEqual([2, 1, 3]);
    expect([...d.querySelectorAll('thead th')].map((h) => [h.textContent, h.colSpan])).toEqual([['x', 2], ['y', 1]]);
    // 欄の名前は、データの行と列のまま
    expect(d.querySelectorAll('tbody tr')[1].cells[0].getAttribute('data-jh-field')).toBe('rows.1.2');
  });
  it('四角にならないつながりと、端の印は誤りにする', () => {
    expect(errors([table([['a', 'b'], ['^', 'c'], ['d', '^']])])).toEqual([]);
    expect(errors([table([['a', '<'], ['^', 'c']])])[0]).toContain('四角');
    expect(errors([table([['<', 'b']])])[0]).toContain('左にセルがありません');
    expect(errors([table([['^', 'b']])])[0]).toContain('上にセルがありません');
  });
  it('行を絞り込める表では、縦のつながりの代わりに中身をくり返す', () => {
    const d = dom([table([['a', '1'], ['^', '2']], { columns: ['x', 'y'], filter: true })]);
    expect([...d.querySelectorAll('tbody tr')].map((r) => r.textContent)).toEqual(['a1', 'a2']);
  });
  it('Markdown 版では、つながったセルの中身をくり返す', () => {
    expect(toMarkdown(doc([table(rows, { columns: ['x', '<', 'y'] })]), catalog)).toContain('| a | a | c |');
  });
  it('行と列を足し引きしても、つながりが保たれる', () => {
    const ok = (r, w) => { expect(spansOf(r, w).errors).toEqual([]); return r; };
    expect(ok(addRow(rows, 1, 3), 3)[1]).toEqual(['^', '^', '']);
    expect(ok(removeRow(rows, 0, 3), 3)).toEqual([['a', '<', 'c'], ['d', 'e', 'f']]);
    expect(ok(addColumn(rows, 1, 3), 4)[0]).toEqual(['a', '<', '<', 'b']);
    expect(ok(removeColumn(rows, 0, 3), 2)).toEqual([['a', 'b'], ['^', 'c'], ['e', 'f']]);
    expect(addRow(rows, 3, 3)[3]).toEqual(['', '', '']);
  });
  it('つなげる・分ける。四角にならないときは断る', () => {
    const plain = [['a', 'b'], ['c', 'd']];
    expect(joinCells(plain, 0, 1, '<', 2)).toEqual([['a\nb', '<'], ['c', 'd']]);
    expect(joinCells(plain, 1, 0, '^', 2)).toEqual([['a\nc', 'b'], ['^', 'd']]);
    expect(joinCells([['a', '<'], ['c', 'd']], 1, 0, '^', 2)).toBeNull();
    expect(joinCells(plain, 0, 0, '<', 2)).toBeNull();
    expect(splitCells(rows, 1, 1, 3)).toEqual([['a', '', 'b'], ['', '', 'c'], ['d', 'e', 'f']]);
    expect(splitCells(plain, 0, 0, 2)).toBeNull();
  });
});

describe('注・取り消し線', () => {
  const t = (id, text) => ({ id, part: 'text', text });
  it('注は出てくる順に番号を付け、終わりに並べる。同じ文は同じ番号', () => {
    const d = dom([t('a', '一^[出典 A] 二^[[B](https://b.example/)]'), table([['三^[出典 A]', '四^[C]']])]);
    expect([...d.querySelectorAll('.jh-fn')].map((x) => x.textContent)).toEqual(['1', '2', '1', '3']);
    expect([...d.querySelectorAll('.jh-doc-main > .jh-notes > li')].map((x) => x.textContent)).toEqual(['出典 A', 'B', 'C']);
    expect(d.querySelector('.jh-notes a').href).toBe('https://b.example/');
    for (const a of d.querySelectorAll('.jh-fn a')) expect(d.querySelector(a.getAttribute('href'))).not.toBeNull();
    expect(d.querySelectorAll('#jh-noteref-1')).toHaveLength(1);
  });
  it('部品が中の文を先に描いても、番号は見た目の順になる', () => {
    const d = dom([{ id: 's', part: 'section', title: '章', lead: '先^[A]', children: [{ id: 'm', part: 'more', title: '細かい話', children: [t('x', '後^[B]')] }] }]);
    expect([...d.querySelectorAll('.jh-fn')].map((x) => x.textContent)).toEqual(['1', '2']);
    expect([...d.querySelectorAll('.jh-notes li')].map((x) => x.textContent)).toEqual(['A', 'B']);
  });
  it('スライドでは 1 枚ごとに並べ、番号は続ける', () => {
    const slide = (id, text) => ({ id, part: 'slide', title: id, children: [t(`${id}-t`, text)] });
    const d = new JSDOM(render({ ...doc([slide('p1', 'x^[A]'), slide('p2', 'y^[B]'), slide('p3', 'z')]), type: 'slides' }, catalog).html).window.document;
    expect([...d.querySelectorAll('section.slide')].map((s) => s.querySelector('.jh-notes')?.textContent ?? null)).toEqual(['A', 'B', null]);
    expect([...d.querySelectorAll('.jh-fn')].map((x) => x.textContent)).toEqual(['1', '2']);
  });
  it('注のない文書には、注の枠を出さない', () => { expect(dom([t('a', 'x')]).querySelector('.jh-notes')).toBeNull(); });
  it('書きかけの記号は、ただの文字', () => {
    expect(inlineToHtml('a^[b ~~c x^2 ~5~')).toBe('a^[b ~~c x^2 ~5~');
    expect(inlineToHtml('~~古い~~ \\~~x~~ \\<')).toBe('<s>古い</s> ~~x~~ &lt;');
    expect(inlineToHtml('a^[<b>x</b>]')).not.toContain('<b>');
    // 太字と斜体を重ねる・太字の終わりに斜体を置く
    expect(inlineToHtml('***a*** b')).toBe('<strong><em>a</em></strong> b');
    expect(inlineToHtml('**a*b***')).toBe('<strong>a<em>b</em></strong>');
    expect(inlineToHtml('**a***b*')).toBe('<strong>a</strong><em>b</em>');
    expect(inlineToHtml('*a***b**')).toBe('<em>a</em><strong>b</strong>');
    expect(inlineToHtml('*a **b***')).toBe('<em>a <strong>b</strong></em>');
  });
  it('Markdown 版では脚注の書き方になる', () => {
    expect(toMarkdown(doc([t('a', 'x^[A] ~~y~~ z^[A]')]), catalog)).toContain('x[^1] ~~y~~ z[^1]\n\n[^1]: A');
  });
});

describe('数式', () => {
  const tags = (s) => mathToHtml(s, { block: true }).html;
  it('分数・根号・範囲つきの記号・場合分けを MathML にする', () => {
    expect(tags('\\frac{a}{b}')).toContain('<mfrac><mrow><mi>a</mi></mrow><mrow><mi>b</mi></mrow></mfrac>');
    expect(tags('\\sqrt[3]{x}')).toContain('<mroot>');
    expect(tags('\\sum_{i=1}^n i')).toContain('<munderover>');
    expect(mathToHtml('\\sum_{i=1}^n i').html).toContain('<msubsup>');
    expect(tags('\\begin{cases} 1 & x>0 \\\\ 0 & \\text{ほか} \\end{cases}').match(/<mtr>/g)).toHaveLength(2);
  });
  it('知らない命令と書きかけは、理由を添えて誤りにする', () => {
    expect(mathError('\\foo')).toContain('\\foo');
    for (const s of ['{', 'a^', '\\left( a', '\\begin{cases} a', 'x^2^3', '}', '']) expect(mathError(s), s).toBeTruthy();
    expect(errors([{ id: 'm', part: 'math', tex: '\\foo' }])[0]).toContain('使えない命令');
    expect(errors([{ id: 'a', part: 'text', text: '[\\foo]{.math}' }])[0]).toContain('使えない命令');
  });
  it('式に HTML を書いても、文字のまま出る', () => {
    expect(tags('\\text{<img src=x onerror=alert(1)>}')).toContain('&lt;img');
    expect(tags('<b>')).not.toContain('<b>');
  });
  it('深い入れ子や長い式で止まらない', () => {
    expect(mathError('{'.repeat(500) + 'x' + '}'.repeat(500))).toBeTruthy();
    expect(mathError('x'.repeat(3000))).toContain('長すぎます');
  });
});

describe('試算', () => {
  const env = { a: 3, b: 4 };
  const CASES = [['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['-a ^ 2', -9], ['2 ^ 3 ^ 2', 512], ['10 - 2 - 3', 5], ['a / 0', Infinity], ['7 % 4', 3], ['2 ^ -1', 0.5],
    ['if(a > b, 1, if(a == 3, 2, 3))', 2], ['round(2.345, 2)', 2.35], ['round(2.5)', 3], ['max(a, b, 10)', 10], ['sqrt(b) + abs(-1)', 3], ['a <= 3', 1]];
  it('式を計算する。ブラウザの実行部品も同じ結果になる', () => {
    const w = new JSDOM('', { runScripts: 'outside-only' }).window;
    w.eval(fs.readFileSync('packages/jhdoc/runtime/calc.js', 'utf8'));
    for (const [src, want] of CASES) {
      expect(run(compile(src), env), src).toBeCloseTo(want, 9);
      expect(w.JhCalc.run(compile(src), env), src).toBeCloseTo(want, 9);
    }
  });
  it('使えない書き方は誤りにする', () => {
    for (const s of ['', '1 +', '(1', '1 2', 'alert(1)', 'a.b', 'if(1, 2)', '"x"', 'constructor(1)']) expect(() => compile(s), s).toThrow();
  });
  const calc = (more) => ({ id: 'c', part: 'calc', inputs: [{ id: 'n', label: '数', value: 5, min: 0, max: 10 }], outputs: [{ id: 'y', label: '計', formula: 'n * 2' }], ...more });
  it('知らない名前・範囲の外の値・グラフの指し先を調べる', () => {
    expect(errors([calc()])).toEqual([]);
    expect(errors([calc({ outputs: [{ id: 'y', label: '計', formula: 'm * 2' }] })])[0]).toContain('知らない名前');
    expect(errors([calc({ inputs: [{ id: 'n', label: '数', value: 50, min: 0, max: 10 }] })])[0]).toContain('外です');
    expect(errors([calc({ plot: { x: 'y', y: ['n'] } })])).toHaveLength(2);
  });
  it('初めの値での結果が、JS がなくても出ている', () => {
    expect(dom([calc()]).querySelector('.jh-calc-result b').textContent).toBe('10');
    expect(toMarkdown(doc([calc()]), catalog)).toContain('計 (y): 10 (式: n * 2)');
  });
});

describe('動く場面', () => {
  const base = { places: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], items: [{ id: 'x', label: 'X' }] };
  it('置いた場所と状態は次の場面にも残り、吹き出しは残らない', () => {
    const { frames, errors: e } = framesOf({ ...base, scenes: [{ text: '1', put: { x: 'a' }, say: { a: 'やあ' } }, { text: '2', set: { b: { tone: 'done' } } }, { text: '3', put: { x: 'b' } }, { text: '4', put: { x: null } }] });
    expect(e).toEqual([]);
    expect(frames.map((f) => f.places.map((p) => p.items.length))).toEqual([[1, 0], [1, 0], [0, 1], [0, 0]]);
    expect(frames.map((f) => f.places[1].tone)).toEqual([undefined, 'done', 'done', 'done']);
    expect(frames.map((f) => Object.keys(f.say).length)).toEqual([1, 0, 0, 0]);
  });
  it('ない場所・ない物・一度も出ない物は誤りにする', () => {
    const s = (scenes) => errors([{ id: 's', part: 'scene', ...base, scenes }]).join('\n');
    expect(s([{ text: '1', put: { x: 'zz' } }, { text: '2' }])).toContain('places にない場所');
    expect(s([{ text: '1', put: { q: 'a', x: 'a' } }, { text: '2' }])).toContain('items にない物');
    expect(s([{ text: '1' }, { text: '2' }])).toContain('どの場面にも出てこない');
  });
  it('どの場面も HTML に入っていて、AI 用の Markdown にも流れが出る', () => {
    const [b] = readSamples(['scene']).scene;
    const d = dom([b]);
    expect(d.querySelectorAll('.jh-frame')).toHaveLength(5);
    expect(d.querySelectorAll('.jh-frame')[4].querySelector('.jh-scene-say').textContent).toBe('保存済みです');
    expect(toMarkdown(doc([b]), catalog)).toContain('場面 3. 注文表に保存する [画面: なし / サーバー: なし / 注文表 (1 件・完了): 注文 7]');
  });
});

describe('そのほかの部品', () => {
  it('添付はファイルの中身を HTML に入れる。ブラウザで動く形式は入れない', () => {
    const b = { id: 'f', part: 'attachment', items: [{ asset: 'src', label: '元の画像' }] };
    const html = render(doc([b], { assets: { src: 'sample-screen.png' } }), catalog, { baseDir: FIXTURES }).html;
    expect(html).toContain('download="sample-screen.png"');
    expect(JSON.parse(new JSDOM(html).window.document.getElementById('jh-assets').textContent).src).toMatch(/^data:image\/png;base64,/);
    expect(() => render(doc([b], { assets: { src: 'page.html' } }), catalog, { baseDir: FIXTURES })).toThrow();
  });
  it('図と場面を一緒に使っても、再生バーの仕組みは 1 つだけ入る', () => {
    const s = readSamples(['scene', 'diagram']);
    const html = render(doc([...s.scene, ...s.diagram]), catalog).html;
    expect(html.split('function Player(container, run, opt)')).toHaveLength(2);
  });
  it('使っていない部品の仕組みは入れない', () => {
    expect(render(doc([{ id: 'a', part: 'text', text: 'x' }]), catalog).html).not.toMatch(/JhPlay|JhCalc/);
  });
  it('文書の中のスライドは、スライド型では使えない', () => {
    const [p] = readSamples(['pages']).pages;
    expect(validate({ ...doc([{ id: 's', part: 'slide', title: 't', children: [p] }]), type: 'slides' }, catalog).errors[0].code).toBe('placement');
  });
});
