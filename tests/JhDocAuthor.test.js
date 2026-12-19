// 新しい JH Doc の始め方と、AI への依頼文 (utils/JhDocAuthor.js)
import { describe, it, expect, beforeAll } from 'vitest';
import { blueprintsOf, blankDocText, fileNameFor, writeRequest, JHDOC_KINDS } from '../src/modules/utils/JhDocAuthor.js';
import { listBlueprintsFor, newDocText, buildDoc } from '../src/modules/utils/JhDocHost.js';

let all;
beforeAll(async () => { all = await listBlueprintsFor(null); }, 30000);

describe('分類とひな形', () => {
    it('同梱のひな形は、どれもちょうど 1 つの分類に入る', () => {
        const listed = JHDOC_KINDS.flatMap((k) => k.blueprints);
        expect(listed.slice().sort()).toEqual(all.map((b) => b.id).sort());
        for (const k of JHDOC_KINDS) for (const b of blueprintsOf(k.id, all)) expect(b.type).toBe(k.type);
    });
    it('ワークスペースのひな形は、型の合う分類に 1 回だけ出る', () => {
        const mine = { id: 'mine', label: 'x', type: 'document' };
        expect(JHDOC_KINDS.filter((k) => blueprintsOf(k.id, [...all, mine]).includes(mine)).map((k) => k.id)).toEqual(['document']);
    });
    it('どのひな形も、そのまま描ける', async () => {
        for (const b of all) expect((await buildDoc(await newDocText(b, { title: '無題' }), null)).errors, b.id).toEqual([]);
    }, 30000);
});

describe('白紙と依頼文', () => {
    it('白紙は誤りなく描け、題に YAML の記号があっても壊れない', async () => {
        const r = await buildDoc(blankDocText('a: "b" # c'), null);
        expect(r.errors).toEqual([]);
        expect(r.doc.meta.title).toBe('a: "b" # c');
    });
    it('依頼文は、書く先のファイルと頼みを渡し、白紙かどうかで進め方を変える', () => {
        const p = writeRequest({ path: 'C:/w/手順.jhdoc', request: ' リリースの手順 ', blank: true });
        expect(p).toContain('ファイル: C:/w/手順.jhdoc');
        expect(p).toContain('# 頼みたいこと\nリリースの手順');
        expect(p).toContain('list_blueprints');
        expect(writeRequest({ path: 'C:/a.jhdoc', request: 'x' })).toContain('今ある文は');
    });
    it('題を、ファイル名に使える形にする', () => {
        expect(fileNameFor(' A/B: 案? ')).toBe('AB 案.jhdoc');
        expect(fileNameFor('..')).toBe('');
    });
});
