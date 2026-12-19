import { describe, it, expect, beforeAll } from 'vitest';
import { loadEngine, applyOps, buildDoc } from '../src/modules/utils/JhDocHost.js';
import { sceneEdit, sceneOps, sceneTable, namesOf, GONE } from '../src/modules/utils/JhDocScene.js';
import { itemShapes } from '../src/modules/utils/JhDocData.js';
import { framesOf } from '../packages/jhdoc/src/scene.js';

/*
   動く場面のデータを、id を書かずに表から直す。どの操作のあとも、文書として正しいままになる。
*/
const SRC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 題
body:
  - id: s
    part: scene
    places:
      - { id: screen, label: 画面 }
      - { id: api, label: サーバー }
      - { id: db, label: 注文表 }
    items:
      - { id: first, label: 注文 7 }
      - { id: again, label: 注文 7 }
    scenes:
      - { text: 押す, put: { first: screen } }
      - { text: 届く, put: { first: api } }
      - { text: 保存, put: { first: db }, set: { db: { state: 1 件, tone: done } } }
      - { text: また押す, put: { again: screen } }
      - { text: 断る, put: { again: api, first: null }, say: { api: 保存済み } }
`;
let block;
beforeAll(async () => { await loadEngine(); block = (await buildDoc(SRC, null)).doc.body[0]; });
const errors = (d) => framesOf(d).errors;
/** 場面ごとの、物のいる場所 */
const look = (d) => framesOf(d).frames.map((f) => f.places.flatMap((p) => p.items.map((x) => `${x.id}@${p.id}`)).sort().join(' '));

describe('scene data edits', () => {
    it('shows where each thing is in each scene', () => {
        const t = sceneTable(block);
        expect(t[0].cells[0]).toEqual({ item: 'first', before: null, value: 'screen', only: false });
        expect(t[3].cells.map((c) => [c.before, c.value])).toEqual([['db', ''], [null, 'screen']]);
        expect(t[4].cells[0].value).toBe(GONE);
        expect(namesOf(block.items).map((x) => x.name)).toEqual(['注文 7 (1)', '注文 7 (2)']);
    });

    it('puts an added thing on stage at once, so the document stays valid', async () => {
        const r = await applyOps(SRC, sceneOps(block, { type: 'add', list: 'items' }, '新しい項目'), null);
        expect(r.error).toBeUndefined();
        expect(r.text).toContain('      - { id: item-3, label: 新しい項目 }\n');
        expect(r.text).toContain('- { text: 押す, put: { first: screen, item-3: screen } }');
        // ほかの行は変えない
        const was = new Set(SRC.split('\n'));
        expect(r.text.split('\n').filter((l) => !was.has(l))).toHaveLength(2);
    });

    it('drops or follows references when rows go away, move or are renamed', () => {
        const noItem = sceneEdit(block, { type: 'del', list: 'items', index: 1 });
        expect(noItem.scenes[3]).toEqual({ text: 'また押す' });
        const noPlace = sceneEdit(block, { type: 'del', list: 'places', index: 2 });
        expect(noPlace.scenes[2]).toEqual({ text: '保存' });
        const renamed = sceneEdit(block, { type: 'id', list: 'places', index: 1, value: 'srv' });
        expect(renamed.scenes[4]).toEqual({ text: '断る', put: { again: 'srv', first: null }, say: { srv: '保存済み' } });
        expect(sceneOps(block, { type: 'id', list: 'places', index: 1, value: 'first' })).toEqual([]);
    });

    it('keeps the later scenes as they were when a scene is deleted', () => {
        for (let i = 0; i < 4; i++) expect(look(sceneEdit(block, { type: 'del', list: 'scenes', index: i }))).toEqual(look(block).filter((_, k) => k !== i));
    });

    it('stays valid after any row operation, one after another', () => {
        let seed = 7;
        const pick = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
        let d = block;
        for (let k = 0; k < 600; k++) {
            const list = ['places', 'items', 'scenes'][pick(3)];
            const type = ['add', 'del', 'up', 'down', 'where', 'state', 'say'][pick(7)];
            if (type === 'del' && d[list].length <= (list === 'scenes' ? 2 : 1)) continue;
            if (type === 'add' && d[list].length >= 5) continue;
            const scene = pick(d.scenes.length);
            let a = { type, list, index: pick(d[list].length) };
            if (type === 'where') {
                const c = sceneTable(d)[scene].cells[pick(d.items.length)];
                if (c.only) continue;
                a = { type, scene, item: c.item, value: ['', GONE, d.places[pick(d.places.length)].id][pick(3)] };
            } else if (type === 'state') a = { type, scene, id: d.items[pick(d.items.length)].id, tone: ['', 'done'][pick(2)] };
            else if (type === 'say') a = { type, scene, id: d.places[pick(d.places.length)].id, text: ['', 'やあ'][pick(2)] };
            d = sceneEdit(d, a, 'X');
            expect(errors(d), JSON.stringify(a)).toEqual([]);
        }
    });

    it('moves, clears and retargets states and bubbles', () => {
        expect(sceneOps(block, { type: 'where', scene: 1, item: 'first', value: '' })).toEqual([{ op: 'set', id: 's', field: 'scenes.1.put', value: null }]);
        expect(sceneEdit(block, { type: 'state', scene: 2, id: 'db', to: 'first' }).scenes[2].set).toEqual({ first: { state: '1 件', tone: 'done' } });
        expect(sceneEdit(block, { type: 'state', scene: 2, id: 'db', state: '', tone: '' }).scenes[2].set).toBeUndefined();
        expect(sceneEdit(block, { type: 'say', scene: 4, id: 'api', to: 'db' }).scenes[4].say).toEqual({ db: '保存済み' });
        expect(sceneOps(block, { type: 'say', scene: 4, id: 'api', text: '' })).toEqual([{ op: 'set', id: 's', field: 'scenes.4.say', value: null }]);
    });

    it('draws a picture for the kind, and the timeline keeps its item handles', async () => {
        const r = await buildDoc(SRC.replace('label: サーバー', 'label: サーバー, kind: server').replace('{ id: first,', '{ id: first, kind: file,'), null);
        expect(r.html).toMatch(/jh-scene-label"><svg class="jh-scene-icon"/);
        expect(r.html).toMatch(/data-item="first"><svg/);
        expect(itemShapes((await loadEngine()).catalog.parts.get('timeline'))).toEqual({ items: [] });
    });
});
