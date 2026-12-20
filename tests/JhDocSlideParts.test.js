import { describe, it, expect } from 'vitest';
import { addPartOp, fitsInside, isSlideField, previewDoc } from '../src/modules/utils/JhDocSlideParts.js';
import { applyOps, partChoices, newBlockFor, findBlock, loadEngine } from '../src/modules/utils/JhDocHost.js';

/* スライドの中に部品を足す・未記入の所を部品に替える (JhDocSlideParts.js) */
const DECK = `jhdoc: 1
type: slides
catalog: 1
meta: { title: 試し }
body:
  - id: cover
    part: slide
    layout: title
    title: 表紙
  - id: empty
    part: slide
    title: 課題
  - id: plan
    part: slide
    title: 進め方
    children:
      - id: plan-body
        part: placeholder
        intent: 予定
`;
const read = async (src) => (await loadEngine()).engine.parseSource(src);

describe('入れる場所', () => {
    const top = { parent: null, slot: 'body' }, inside = { parent: { id: 'g' }, slot: 'children' }, block = { id: 'n', part: 'text', text: 'あ' };
    it('後ろ・スライドの中・入れ替え', () => {
        expect(addPartOp(block, { id: 'a', place: top })).toEqual({ op: 'insert', block, after: 'a' });
        expect(addPartOp(block, { id: 'a', place: inside })).toEqual({ op: 'insert', block, parent: 'g', slot: 'children', after: 'a' });
        expect(addPartOp(block, { id: 's', place: top, into: true })).toEqual({ op: 'insert', block, parent: 's', slot: 'children' });
        expect(addPartOp(block, { id: 'p', place: inside, fill: true })).toEqual({ op: 'replace', id: 'p', block: { ...block, id: 'p' } });
    });
    it('最上位だけの部品と、親を選ぶ部品は中に入らない', () => {
        expect(fitsInside({ topOnly: true }, { part: 'slide' })).toBe(false);
        expect(fitsInside({ parents: ['tabs'] }, { part: 'slide' })).toBe(false);
        expect(fitsInside({ parents: ['slide'] }, { part: 'slide' })).toBe(true);
        expect(fitsInside({}, { part: 'slide' })).toBe(true);
    });
});

describe('スライドに書き足せる欄', () => {
    it('レイアウトにある欄だけ', () => {
        expect(isSlideField({ part: 'slide', layout: 'title' }, 'meta')).toBe(true);
        expect(isSlideField({ part: 'slide', layout: 'section' }, 'meta')).toBe(false);
        expect(isSlideField({ part: 'slide' }, 'title')).toBe(true);
        expect(isSlideField({ part: 'slide' }, 'notes')).toBe(false);
        expect(isSlideField({ part: 'slide', layout: 'まだない' }, 'title')).toBe(false);
        expect(isSlideField({ part: 'card' }, 'title')).toBe(false);
        expect(isSlideField(null, 'title')).toBe(false);
    });
});

describe('見本の文書', () => {
    it('slide はスライド型、ほかは文書型。テーマと画像は今の文書のもの', () => {
        expect(previewDoc({ part: 'slide' }, {}, '見本')).toMatchObject({ type: 'slides', theme: { base: 'default' }, meta: { title: '見本' } });
        const d = previewDoc({ part: 'card' }, { theme: { base: 'dark' }, assets: { a: 'a.png' } }, '見本');
        expect(d).toMatchObject({ type: 'document', theme: { base: 'dark' }, assets: { a: 'a.png' }, body: [{ part: 'card' }] });
    });
});

describe('本物のエンジンで', () => {
    it('中身のないスライドに並ぶ部品は、どれも誤りなく入る', async () => {
        const doc = await read(DECK), { parts, place } = await partChoices(doc, 'empty');
        const tried = parts.filter((p) => p.into && !['image', 'tour', 'attachment'].includes(p.name)); // ファイルの要る部品は、選んでから足す
        expect(tried.length).toBeGreaterThan(20);
        const failed = [];
        for (const p of tried) {
            const r = await applyOps(DECK, [addPartOp(await newBlockFor(p.name, doc), { id: 'empty', place, into: true })], null);
            if (r.error) failed.push(`${p.name}: ${r.error}`);
            else expect(findBlock(await read(r.text), 'empty').children).toHaveLength(1);
        }
        expect(failed).toEqual([]);
    }, 20000);
    it('未記入の所は、id を保って部品に替わる', async () => {
        const doc = await read(DECK), { place } = await partChoices(doc, 'plan-body');
        const r = await applyOps(DECK, [addPartOp(await newBlockFor('timeline', doc), { id: 'plan-body', place, fill: true })], null);
        expect(r.error).toBeUndefined();
        expect(findBlock(await read(r.text), 'plan-body').part).toBe('timeline');
    });
});
