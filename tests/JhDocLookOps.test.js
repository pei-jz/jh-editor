import { describe, it, expect } from 'vitest';
import { applyOps, buildDoc, themeChoices } from '../src/modules/utils/JhDocHost.js';

/*
   見た目の枠からの書き換え (set-doc の theme.*) が、変えていない行の書き方を変えないこと。
   { id: a } (内側に空白) と [a, b] (空白なし) が混ざった原文で、表の行が [ a, b ] に書き直されていた。
   値を消して空になった style: {} や parts: { columns: {} } も残っていた。
*/
const DOC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 題
theme:
  base: corporate
  style:
    heading: numbered-box
    width: wide
body:
  - id: l1
    part: list
    items:
      - { text: 一つ目 }
      - { text: 二つ目 }
  - id: t1
    part: table
    columns: [対象, 扱い]
    rows:
      - [描画エンジン, 本文で扱う]
      - [MCP サーバー, 本文で扱う]
`;

async function run(src, ops) {
    const r = await applyOps(src, ops, null);
    expect(r.error).toBeUndefined();
    return r.text;
}

describe('changing the look of a document', () => {
    it('keeps the rows written as [a, b] when a theme value is removed', async () => {
        const text = await run(DOC, [{ op: 'set-doc', path: 'theme.style.heading', value: null }]);
        expect(text).toContain('columns: [対象, 扱い]');
        expect(text).toContain('      - [描画エンジン, 本文で扱う]');
        expect(text).toContain('      - { text: 一つ目 }');
        expect(text).not.toContain('heading:');
    }, 30000); // エンジンを初めて読み込むテスト。ほかのテストと並ぶと 5 秒を超える

    it('removes the containers left empty', async () => {
        let text = await run(DOC, [{ op: 'set-doc', path: 'theme.style.heading', value: null }]);
        text = await run(text, [{ op: 'set-doc', path: 'theme.style.width', value: null }]);
        text = await run(text, [{ op: 'set-doc', path: 'theme.parts.columns.ratio', value: '1-2' }]);
        text = await run(text, [{ op: 'set-doc', path: 'theme.parts.columns.ratio', value: null }]);
        expect(text).not.toMatch(/style:|parts:/);
        // 見た目のほかの行は、元のまま
        expect(text).toBe(DOC.replace('  style:\n    heading: numbered-box\n    width: wide\n', ''));
    });
});

describe('the themes offered in the look panel', () => {
    it('leaves out the overlapping ones, which documents can still use', async () => {
        const { selectable, builtin } = await themeChoices(null);
        expect(selectable).toEqual(['default', 'jh-light', 'jh-dark', 'jh-paper', 'jh-old-paper', 'jh-washi', 'jh-kakejiku', 'corporate', 'pop']);
        for (const id of ['dark', 'mono']) {
            expect(builtin).toContain(id);
            const r = await buildDoc(DOC.replace('base: corporate', `base: ${id}`), null);
            expect(r.errors).toEqual([]);
        }
    }, 30000);
});
