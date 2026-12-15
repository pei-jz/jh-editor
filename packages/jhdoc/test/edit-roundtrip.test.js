// @vitest-environment node
// 書き出した HTML をブラウザだけで直す (runtime/jhdoc-edit.js): 押す → 直す → 保存 → 開き直す、を本物のスクリプトで通す
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { loadCatalog, parseSource, render, sourceFromHtml, applyEditsToDoc } from '../src/index.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });
let doms = [];
afterEach(() => { doms.forEach((d) => d.window.close()); doms = []; });

const SRC = `# 手で書いたコメント
jhdoc: 1
type: document
catalog: 1
meta: { title: 元の題, docNo: E-1 }
body:
  - { id: t1, part: text, text: "本文の **太字** です" }
  - { id: t2, part: text, text: 触らない文 }
  - id: tb
    part: table
    columns: [項目, 値]
    rows: [[件数, 多い]]
`;
const T1 = '[data-jh-id="t1"][data-jh-field="text"]';
const html = (opts = {}) => render(parseSource(SRC), catalog, { sourceText: SRC, ...opts }).html;

/** HTML をブラウザのように開く。saved に保存された中身が入る。picker で保存の動きを差し替える */
function open(text, { picker } = {}) {
  const saved = [];
  const dom = new JSDOM(text, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.test/docs/a.html', virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.showSaveFilePicker = picker || (async () => ({ createWritable: async () => ({ write: async (x) => { saved.push(x); }, close: async () => {} }) }));
      w.scrollTo = () => {};
      w.Element.prototype.scrollIntoView = () => {};
    },
  });
  doms.push(dom);
  const w = dom.window, d = w.document;
  const key = (el, k, extra = {}) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
  const [save, edit] = d.querySelectorAll('#jh-edit-bar button');
  return {
    d, w, saved, key,
    start: () => edit.click(),
    type(sel, value, k = 'Enter') {
      const el = d.querySelector(sel);
      el.click();
      expect(el.hasAttribute('data-jh-editing'), '直し始めていること').toBe(true);
      const shown = el.textContent;
      el.textContent = value;
      if (k) key(el, k, { ctrlKey: k === 'Enter' });
      return shown;
    },
    async save() { save.click(); await new Promise((r) => setTimeout(r, 20)); return saved[saved.length - 1]; },
    unsaved() { const ev = new w.Event('beforeunload', { cancelable: true }); w.dispatchEvent(ev); return ev.defaultPrevented; },
    msg: () => d.querySelector('#jh-edit-bar .msg').textContent,
  };
}
/** 保存した HTML から、エディタや MCP が読む文書 (原文に直した記録を当てたもの) */
const docOf = (text) => { const s = sourceFromHtml(text); return applyEditsToDoc(parseSource(s.text), s.edits); };

describe.each([['server'], ['client']])('ブラウザだけで直して保存する (draw: %s)', (draw) => {
  it('保存して開き直すと、直した文だけが変わり、原文はそのまま残る', async () => {
    const p = open(html({ draw }));
    p.start();
    expect(p.type(T1, '直した **本文**')).toBe('本文の **太字** です');
    p.type('[data-jh-doc="meta.title"]', '新しい題');
    const out = await p.save();

    expect(sourceFromHtml(out).text.trim()).toBe(SRC.trim());
    const doc = docOf(out);
    expect(doc.body[0].text).toBe('直した **本文**');
    expect(doc.meta.title).toBe('新しい題');
    expect(doc.body.slice(1)).toEqual(parseSource(SRC).body.slice(1));

    const again = open(out);
    expect(again.d.querySelector(T1).innerHTML).toContain('<strong>本文</strong>');
    expect(again.d.querySelectorAll('#jh-edit-bar')).toHaveLength(1); // 直すための部品は保存に混ざらない
    expect(again.d.querySelector('[contenteditable],[data-jh-editing]')).toBeNull();
  });

  it('もう一度開いて直しても、前の直しが残り、同じ欄は新しい値だけになる', async () => {
    const one = open(html({ draw }));
    one.start();
    one.type(T1, '一度目');
    one.type('[data-jh-id="tb"][data-jh-field="rows.0.1"]', '少ない');
    const two = open(await one.save());
    two.start();
    expect(two.type(T1, '二度目')).toBe('一度目');
    const out = await two.save();
    expect(sourceFromHtml(out).edits.filter((e) => e.id === 't1')).toEqual([{ op: 'set', id: 't1', field: 'text', value: '二度目' }]);
    expect(docOf(out).body[2].rows[0][1]).toBe('少ない');
  });

  it('HTML の記号を入れても、文字のまま残る', async () => {
    const odd = '</script><img src=x onerror="window.bad=1"> & <!-- "q"';
    const p = open(html({ draw }));
    p.start();
    p.type(T1, odd);
    const out = await p.save();
    expect(docOf(out).body[0].text).toBe(odd);
    const again = open(out);
    expect(again.d.querySelector(T1).textContent).toBe(odd);
    expect(again.d.querySelector('img[src="x"]')).toBeNull();
    expect(again.w.bad).toBeUndefined();
  });
});

describe('直すのをやめる・保存できない', () => {
  it('Esc でやめると元に戻り、保存していない直しにもならない', () => {
    const p = open(html());
    p.start();
    const before = p.d.querySelector(T1).innerHTML;
    p.type(T1, '捨てる', 'Escape');
    expect(p.d.querySelector(T1).innerHTML).toBe(before);
    expect(p.unsaved()).toBe(false);
  });

  it('確定していない欄も、保存に入る', async () => {
    const p = open(html());
    p.start();
    p.type(T1, '打ったまま', null);
    expect(docOf(await p.save()).body[0].text).toBe('打ったまま');
    expect(p.unsaved()).toBe(false);
  });

  it('保存に失敗したら理由を出し、直しは残っていて、もう一度保存できる', async () => {
    let fail = true;
    const got = [];
    const p = open(html(), { picker: async () => ({ createWritable: async () => { if (fail) throw new Error('ディスクがいっぱいです'); return { write: async (x) => { got.push(x); }, close: async () => {} }; } }) });
    p.start();
    p.type(T1, '大事な直し');
    await p.save();
    expect(p.msg()).toContain('ディスクがいっぱいです');
    expect(p.unsaved()).toBe(true);
    fail = false;
    await p.save();
    expect(docOf(got[0]).body[0].text).toBe('大事な直し');
    expect(p.unsaved()).toBe(false);
  });

  it('保存先を選ぶのをやめても、直しは残る', async () => {
    const p = open(html(), { picker: async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; } });
    p.start();
    p.type(T1, '直し');
    await p.save();
    expect(p.unsaved()).toBe(true);
    expect(p.d.querySelector(T1).textContent).toBe('直し');
  });
});
