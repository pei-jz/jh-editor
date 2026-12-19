// @vitest-environment node
// 元データの部分的な書き換え (patch) のテスト: 該当範囲だけを差し替え、ほかの行を変えないこと
import { describe, it, expect, beforeAll } from 'vitest';
import { loadCatalog, parseSource } from '../src/index.js';
import { patchSource, PatchError } from '../src/patch.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

// コメント・空行・流れの書き方 ([a, b] / { }) を混ぜた原文
const SRC = `# 見本 (コメントは残る)
jhdoc: 1
type: slides
catalog: 1
meta:
  title: 題   # 題のコメント
theme: { base: default }

body:
  - id: cover
    part: slide
    layout: title
    title: 表紙

  - id: s1
    part: slide
    title: 一枚目
    notes: |
      話すこと
      二行目
    children:
      - id: flow
        part: flow
        items: [入力, 検証, 保存]
      - { id: card-a, part: card, title: A, text: 本文 }

  - id: s2
    part: slide
    title: 二枚目
`;

const patch = (ops, src = SRC) => patchSource(src, ops, catalog);

/** 変わった行 (先頭と末尾から一致する行を除いた範囲) */
function changed(before, after) {
  const a = before.split('\n'), b = after.split('\n');
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { removed: a.slice(s, a.length - e), added: b.slice(s, b.length - e) };
}

describe('値の書き換え (set)', () => {
  it('1 行の値は、その行だけが変わる (コメントや流れの書き方はそのまま)', () => {
    const r = patch([{ op: 'set', id: 's1', field: 'title', value: '題を: 変えた' }]);
    expect(changed(SRC, r.text)).toEqual({ removed: ['    title: 一枚目'], added: ['    title: "題を: 変えた"'] });
    expect(r.reformatted).toEqual([]);
    expect(r.text).toContain('# 見本 (コメントは残る)');
    expect(r.text).toContain('title: 題   # 題のコメント');
  });

  it('流れの書き方の中の値も、その中だけを書き換える', () => {
    const r = patch([{ op: 'set', id: 'flow', field: 'items.1', value: '検証, 確認' }]);
    expect(changed(SRC, r.text).added).toEqual(['        items: [入力, "検証, 確認", 保存]']);
    const r2 = patch([{ op: 'set', id: 'card-a', field: 'text', value: '新しい本文' }]);
    expect(changed(SRC, r2.text).added).toEqual(['      - { id: card-a, part: card, title: A, text: 新しい本文 }']);
  });

  it('複数行の文字は | のブロックで書き、読み直すと同じ値になる', () => {
    const r = patch([{ op: 'set', id: 's1', field: 'notes', value: '一行目\n**二行目**\n' }]);
    expect(parseSource(r.text).body[1].notes).toBe('一行目\n**二行目**\n');
    expect(changed(SRC, r.text).removed).toEqual(['      話すこと', '      二行目']);
  });

  it('無いキーは足し、null でキーを消す', () => {
    const added = patch([{ op: 'set', id: 's2', field: 'notes', value: 'メモ' }]);
    expect(changed(SRC, added.text).added).toEqual(['    notes: メモ']);
    const removed = patch([{ op: 'set', id: 's1', field: 'notes', value: null }]);
    expect(parseSource(removed.text).body[1].notes).toBeUndefined();
    expect(changed(SRC, removed.text).added).toEqual([]);
  });

  it('set-doc で meta・theme を書き換える', () => {
    const r = patch([{ op: 'set-doc', path: 'theme.style', value: { heading: 'band' } }, { op: 'set-doc', path: 'meta.subtitle', value: '副題' }]);
    const d = parseSource(r.text);
    expect(d.theme).toEqual({ base: 'default', style: { heading: 'band' } });
    expect(d.meta.subtitle).toBe('副題');
  });
});

describe('ブロックの操作', () => {
  it('insert: 足したブロックだけが増え、空行の区切りに合わせる', () => {
    const r = patch([{ op: 'insert', after: 's1', block: { id: 'new', part: 'slide', title: '新' } }]);
    expect(changed(SRC, r.text).added).toEqual(['  - id: new', '    part: slide', '    title: 新', '']);
    expect(parseSource(r.text).body.map((b) => b.id)).toEqual(['cover', 's1', 'new', 's2']);
  });

  it('insert: children の無いブロックには children を足す', () => {
    const r = patch([{ op: 'insert', parent: 's2', block: { id: 'x', part: 'text', text: 'x' } }]);
    expect(parseSource(r.text).body[2].children.map((b) => b.id)).toEqual(['x']);
    expect(r.reformatted).toEqual([]);
  });

  it('move: 元の書き方 ({ } の 1 行) のまま移し、字下げだけを合わせる', () => {
    const r = patch([{ op: 'move', id: 'card-a', parent: 's2' }]);
    expect(r.text).toContain('    children:\n      - { id: card-a, part: card, title: A, text: 本文 }\n');
    expect(parseSource(r.text).body[1].children.map((b) => b.id)).toEqual(['flow']);
  });

  it('replace と delete', () => {
    const r = patch([{ op: 'replace', id: 'flow', block: { id: 'flow', part: 'text', text: '置き換え' } }, { op: 'delete', id: 'cover' }]);
    const d = parseSource(r.text);
    expect(d.body[0].children[0]).toEqual({ id: 'flow', part: 'text', text: '置き換え' });
    expect(d.body.map((b) => b.id)).toEqual(['s1', 's2']);
    expect(r.reformatted).toEqual([]);
  });

  it('CRLF の原文は CRLF のまま返す', () => {
    const r = patch([{ op: 'set', id: 's2', field: 'title', value: 'x' }], SRC.replace(/\n/g, '\r\n'));
    expect(r.text.includes('\r\n')).toBe(true);
    expect(r.text.replace(/\r\n/g, '').includes('\n')).toBe(false);
  });
});

describe('誤りは書き込まない', () => {
  const err = (ops) => { try { patch(ops); } catch (e) { return e; } return null; };

  it('検証の誤り (知らない部品・余計なキー・id の重複) は PatchError で返す', () => {
    expect(err([{ op: 'insert', parent: 's2', block: { id: 'u', part: 'nope' } }]).errors.map((e) => e.code)).toEqual(['unknown-part']);
    expect(err([{ op: 'set', id: 's1', field: 'titel', value: 'x' }]).errors.map((e) => e.code)).toEqual(['part-data']);
    expect(err([{ op: 'insert', parent: 's2', block: { id: 'flow', part: 'text', text: 'x' } }]).errors.map((e) => e.code)).toEqual(['duplicate-id']);
  });

  it('操作の誤り (ない id、id の書き換え) はどの操作かを返す', () => {
    const e1 = err([{ op: 'set', id: 's1', field: 'title', value: 'ok' }, { op: 'delete', id: 'ghost' }]);
    expect(e1).toBeInstanceOf(PatchError);
    expect(e1.index).toBe(1);
    expect(err([{ op: 'set', id: 's1', field: 'id', value: 'z' }]).message).toMatch(/replace/);
    expect(err([{ op: 'replace', id: 's1', block: { id: 'other', part: 'slide' } }]).message).toMatch(/同じ id/);
  });
});

// AI (と人) への頼み (requests): 描画には出ない。足す・済みにする・消すは、ほかの行を変えない
describe('頼み (requests)', () => {
  const DOC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 題
body:
  # 本文
  - id: s1
    part: section
    title: 章
    children:
      - { id: t1, part: text, text: 本文 }
`;

  it('足すと末尾に requests ができ、id は req-N になる', () => {
    let { text } = patchSource(DOC, [{ op: 'request', target: 't1', field: 'text', text: '短くして' }], catalog);
    expect(text.startsWith(DOC)).toBe(true);
    ({ text } = patchSource(text, [{ op: 'request', target: 's1', text: '題を変えて' }], catalog));
    const doc = parseSource(text);
    expect(doc.requests).toEqual([
      { id: 'req-1', target: 't1', field: 'text', text: '短くして', status: 'open' },
      { id: 'req-2', target: 's1', text: '題を変えて', status: 'open' },
    ]);
    expect(text).toContain('- { id: t1, part: text, text: 本文 }');
  });

  it('対象のブロックがない・文が空なら拒否する', () => {
    expect(() => patchSource(DOC, [{ op: 'request', target: 'nope', text: 'x' }], catalog)).toThrow(PatchError);
    expect(() => patchSource(DOC, [{ op: 'request', target: 't1', text: '  ' }], catalog)).toThrow(/text/);
  });

  it('済みにする (reply を添える)・消すは、その行だけを変える', () => {
    let { text } = patchSource(DOC, [
      { op: 'request', target: 't1', text: 'a' },
      { op: 'request', target: 's1', text: 'b' },
    ], catalog);
    let r = patchSource(text, [{ op: 'resolve-request', id: 'req-1', reply: '直した' }], catalog);
    expect(r.reformatted).toEqual([]);
    expect(parseSource(r.text).requests[0]).toMatchObject({ status: 'done', reply: '直した' });
    r = patchSource(r.text, [{ op: 'delete-request', id: 'req-1' }], catalog);
    expect(r.reformatted).toEqual([]);
    expect(parseSource(r.text).requests.map((q) => q.id)).toEqual(['req-2']);
    r = patchSource(r.text, [{ op: 'delete-request', id: 'req-2' }], catalog);
    expect(r.reformatted).toEqual([]);
    expect(r.text).toBe(DOC);
    expect(() => patchSource(DOC, [{ op: 'resolve-request', id: 'req-9' }], catalog)).toThrow(/頼みがありません/);
  });

  it('final の文書でも、頼みだけは版を上げずに足せる', () => {
    const final = DOC.replace('  title: 題\n', '  title: 題\n  status: final\n  version: "1.0"\n  revisions:\n    - { version: "1.0", date: 2026-12-07, summary: 初版 }\n  approvals:\n    - { role: 承認, name: A, date: 2026-12-07, version: "1.0" }\n');
    const { text } = patchSource(final, [{ op: 'request', target: 't1', text: '短くして' }], catalog);
    expect(parseSource(text).requests).toHaveLength(1);
    expect(() => patchSource(final, [{ op: 'set', id: 't1', field: 'text', value: 'x' }], catalog)).toThrow(/bump/);
  });

  it('残っている頼みは検証の注意に出て、出力の元データには入らない', async () => {
    const { validate, render } = await import('../src/index.js');
    const { text } = patchSource(DOC, [{ op: 'request', target: 't1', text: '短くして' }], catalog);
    const doc = parseSource(text);
    const w = validate(doc, catalog).warnings.filter((x) => x.code === 'request');
    expect(w).toEqual([expect.objectContaining({ id: 't1', request: 'req-1' })]);
    const html = render(doc, catalog).html;
    expect(html).not.toContain('短くして');
    expect(html).not.toContain('"requests"');
  });
});

// 配列を丸ごと書く set (表の行・列を足す・消す): 変わった所だけを書き換え、ほかの行の書き方を変えない
describe('配列を丸ごと書く set', () => {
  const DOC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 題
body:
  - { id: a, part: text, text: 前 }   # 行末のコメント
  - id: t
    part: table
    columns: [名前, 数, 備考]
    rows:
      - [a, 12, "x"]
      - [b, null, y]
  - { id: z, part: text, text: 後 }
`;

  it('行を 1 行足すと、その行だけが増える', () => {
    const r = patchSource(DOC, [{ op: 'set', id: 't', field: 'rows', value: [['a', 12, 'x'], ['', '', ''], ['b', null, 'y']] }], catalog);
    expect(r.reformatted).toEqual([]);
    expect(r.text).toBe(DOC.replace('      - [b, null, y]\n', '      - ["", "", ""]\n      - [b, null, y]\n'));
  });

  it('行を消すと、その行だけが消える', () => {
    const r = patchSource(DOC, [{ op: 'set', id: 't', field: 'rows', value: [['b', null, 'y']] }], catalog);
    expect(r.text).toBe(DOC.replace('      - [a, 12, "x"]\n', ''));
  });

  it('列を足すと、見出しと各行の流れの書き方の中だけが変わる', () => {
    const r = patchSource(DOC, [
      { op: 'set', id: 't', field: 'columns', value: ['名前', '数', '新しい列', '備考'] },
      { op: 'set', id: 't', field: 'rows', value: [['a', 12, '', 'x'], ['b', null, '', 'y']] },
    ], catalog);
    expect(r.reformatted).toEqual([]);
    expect(r.text).toContain('  - { id: a, part: text, text: 前 }   # 行末のコメント');
    expect(r.text).toContain('    columns: [名前, 数, 新しい列, 備考]');
    expect(r.text).toContain('      - [b, null, "", y]');
  });
});

it('空の並び (body: [] / children: []) に足すと、行ごとの書き方になる', () => {
  const head = 'jhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: 題 }\n';
  const a = patchSource(`${head}body: []\nrequests: []\n`, [
    { op: 'insert', block: { id: 's', part: 'section', title: '章', children: [] } }, { op: 'insert', block: { id: 't', part: 'text', text: '文' }, parent: 's' },
  ].map((x) => JSON.parse(JSON.stringify(x))), catalog);
  expect(a.text).toBe(`${head}body:\n  - id: s\n    part: section\n    title: 章\n    children:\n      - id: t\n        part: text\n        text: 文\nrequests: []\n`);
});
