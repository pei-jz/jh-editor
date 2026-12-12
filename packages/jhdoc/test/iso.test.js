// @vitest-environment node
// 立体の図 (runtime/iso.js): layers の view: 3d・system-map の view: 3d・screen-layers・stack3d。描画は jsdom で動かして確かめる
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { loadCatalog, parseSource, render, validate } from '../src/index.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

const doc = (block) => parseSource(`jhdoc: 1
type: document
catalog: 1
meta: { title: 図 }
body:
  - ${JSON.stringify(block)}
`);
const errors = (block) => validate(doc(block), catalog).errors.map((e) => e.message).join('\n');
function run(block) {
  const { html } = render(doc(block), catalog, { source: false });
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/', beforeParse(w) {
    w.CSS = w.CSS || { escape: (s) => s };
    w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener() {} }));
    w.HTMLCanvasElement.prototype.getContext = () => null;
  } });
  const el = dom.window.document.querySelector(`[data-jh-id="${block.id}"]`);
  expect(el.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  return { el, w: dom.window, press: (text) => [...el.querySelectorAll('button')].find((b) => b.textContent === text).click() };
}
const enter = ({ el, w }, id) => el.querySelector(`.iso-svg [data-id="${id}"]`).dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
const words = (el, sel = '') => [...el.querySelectorAll(`.iso-text text${sel}`)].map((t) => t.textContent);

const stack = (extra = {}) => ({
  id: 'l', part: 'layers', view: '3d',
  layers: [{ label: '画面', items: ['一覧', '設定', '予備'] }, { label: '処理', sub: '中心', items: ['検査'], detail: '`check` を通す' }, { label: '保存先', items: ['DB', '設定ファイル'] }],
  flows: [{ label: '保存', path: ['一覧', '検査', 'DB'], note: '検査を飛ばさない' }, { label: '読む', path: ['設定ファイル', '設定'] }], ...extra,
});

describe('layers の view: 3d', () => {
  it('通る物だけを目立たせ、番号を付ける。流れを選び直せる', () => {
    const p = run(stack());
    expect(words(p.el, '.is-strong')).toEqual(expect.arrayContaining(['一覧', '検査', 'DB']));
    expect(p.el.querySelectorAll('.iso-no')).toHaveLength(2);
    expect(p.el.querySelector('.iso-say').textContent).toBe('一覧 → 検査 → DB。検査を飛ばさない');
    p.press('読む'); // 層を 1 つ飛び越す・下から上へ
    expect(words(p.el, '.is-strong').sort()).toEqual(['設定', '設定ファイル']);
    expect(p.el.querySelectorAll('.iso-no')).toHaveLength(1);
  });
  it('層を押すと、役割と補足が記法のまま出る', () => {
    const p = run(stack());
    enter(p, 1);
    expect(p.el.querySelector('.iso-say').textContent).toBe('処理: 中心。check を通す');
    expect(p.el.querySelector('.iso-say code').textContent).toBe('check');
    enter(p, 1);
    expect(p.el.querySelector('.iso-say').textContent).toContain('→');
  });
  it('平らな帯を中に残し、文字を直せる印も付く', () => {
    const { el } = run(stack());
    expect(el.querySelectorAll('.iso-flat .jh-layer')).toHaveLength(3);
    expect(el.querySelector('[data-jh-field="layers.0.items.2"]').textContent).toBe('予備');
    expect(el.querySelector('[data-jh-field="layers.0.items.1"]')).toBeNull(); // 流れが名前で指す物は、片方だけ直せないように
    expect(el.querySelector('[data-jh-field="flows.0.note"]').textContent).toBe('検査を飛ばさない');
  });
  it('文字はエスケープする', () => {
    const { el } = run({ id: 'l', part: 'layers', view: '3d', layers: [{ label: '<img src=x>', items: ['a"<b>'] }, { label: 'b' }] });
    expect(el.querySelector('.iso-svg img, .iso-svg b')).toBeNull();
    expect(words(el)).toContain('<img src=x>');
  });
  it('ない名前・あいまいな名前・平らな図の流れを誤りにする', () => {
    expect(errors(stack({ flows: [{ label: 'x', path: ['一覧', 'ない'] }] }))).toContain('ありません: ない');
    expect(errors(stack({ view: 'flat' }))).toContain('view: 3d のとき');
    expect(errors(stack({ layers: [{ label: 'a', items: ['同じ'] }, { label: 'b', items: ['同じ', '別'] }], flows: [{ label: 'x', path: ['同じ', '別'] }] }))).toContain('2 個あり');
  });
});

describe('system-map の view: 3d', () => {
  const map = {
    id: 'm', part: 'system-map', view: '3d',
    data: {
      groups: [{ id: 'pc', label: 'PC' }],
      nodes: [{ id: 'app', label: 'アプリ', main: true, at: [0, 0], group: 'pc', detail: '主役' }, { id: 'db', label: 'DB', type: 'store', at: [1, 0], group: 'pc' }, { id: 'web', label: '外', type: 'external', at: [2.5, 1] }],
      edges: [{ from: 'app', to: 'db', label: '保存', both: true }, { from: 'app', to: 'web', label: '確認', style: 'dashed' }],
      scenarios: [{ label: '確かめる', path: ['app', 'web'], notes: ['起動のとき'] }],
    },
  };
  it('箱を押すと、平らな図と同じ説明が出て、つながる線が強調される', () => {
    const p = run(map);
    expect(p.el.querySelector('.smap-svg')).toBeNull();
    expect(words(p.el)).toEqual(expect.arrayContaining(['アプリ', 'DB', '外', 'PC', '保存', '確認']));
    expect(p.el.querySelectorAll('.iso-line.is-on')).toHaveLength(0);
    enter(p, 'db');
    expect(p.el.querySelector('.smap-card h4').textContent).toBe('DB');
    expect(p.el.querySelectorAll('.iso-line.is-on').length).toBeGreaterThan(0);
    expect(words(p.el, '.is-dim')).toContain('外');
    p.press('解除');
    expect(p.el.querySelectorAll('.iso-line.is-on')).toHaveLength(0);
  });
  it('流れを再生できる', () => {
    const p = run(map);
    p.press('確かめる');
    expect(p.el.querySelector('.smap-note').textContent).toBe('1. 起動のとき');
    expect(words(p.el, '.is-dim')).toContain('DB');
  });
});

describe('screen-layers・stack3d', () => {
  const screen = (extra = {}) => ({ id: 's', part: 'screen-layers', size: [1200, 750], layers: [{ label: '本体' }, { label: '窓', at: [300, 200, 400, 300], note: '消す前に出る', ...extra }] });
  it('奥からの順と、押した層の決まりが読める', () => {
    const p = run(screen());
    expect(words(p.el).sort()).toEqual(['1 本体', '2 窓']);
    expect(p.el.querySelector('.iso-say').textContent).toBe('奥から 本体 → 窓');
    enter(p, 1);
    expect(p.el.querySelector('.iso-say').textContent).toBe('窓: 消す前に出る');
  });
  it('画像は assets の名前で置く。画面からはみ出す層は誤りにする', () => {
    expect(errors(screen({ asset: 'shot' }))).toContain('assets にない名前');
    expect(errors(screen({ at: [900, 0, 400, 100] }))).toContain('はみ出しています');
    const d = doc(screen({ asset: 'shot' }));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-iso-'));
    fs.writeFileSync(path.join(dir, 'shot.png'), Buffer.from('iVBORw0KGgo=', 'base64'));
    d.assets = { shot: 'shot.png' };
    const { html } = render(d, catalog, { source: false, baseDir: dir });
    fs.rmSync(dir, { recursive: true, force: true });
    const dom = new JSDOM(html, { runScripts: 'dangerously', beforeParse(w) { w.matchMedia = () => ({ matches: false, addEventListener() {} }); w.HTMLCanvasElement.prototype.getContext = () => null; } });
    const img = dom.window.document.querySelector('img[data-layer="1"]');
    img.dispatchEvent(new dom.window.Event('load')); // 画像は図より後に入るので、入ったら描き直す
    expect(dom.window.document.querySelector('.iso-svg image').getAttribute('href')).toMatch(/^data:image\/png/);
  });
  it('前からある stack3d も同じ描き方で出る', () => {
    const p = run({ id: 'o', part: 'stack3d', layers: [{ label: 'A', detail: '説明' }, { label: 'B' }] });
    expect(words(p.el).sort()).toEqual(['A', 'B']);
    enter(p, 0);
    expect(p.el.querySelector('.iso-say').textContent).toBe('A: 説明');
  });
});
