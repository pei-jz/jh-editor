// AI に JH Doc を書いてもらう (utils/JhDocAuthor.js)
import { describe, it, expect, beforeAll } from 'vitest';
import { authorPrompt, copyPrompt, docFromReply, writeWithAi, blueprintsOf, blankBlueprint, JHDOC_KINDS } from '../src/modules/utils/JhDocAuthor.js';
import { listBlueprintsFor, newDocText, buildDoc } from '../src/modules/utils/JhDocHost.js';

let all;
beforeAll(async () => { all = await listBlueprintsFor(null); }, 30000);

const GOOD = 'jhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: 手順 }\nbody:\n  - { id: s, part: section, title: 章, children: [{ id: t, part: text, text: 本文 }] }';
const BAD = GOOD.replace('part: text', 'part: txet');
const order = { kind: 'work', request: 'リリースの手順', reader: '初めての人' };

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
    it('空の文書は、どの分類でもそのまま描ける', async () => {
        for (const k of JHDOC_KINDS) expect((await buildDoc(await newDocText(blankBlueprint(k.id, all), { title: '無題' }), null)).errors, k.id).toEqual([]);
    });
});

describe('依頼文', () => {
    it('AI に直接渡す文には、依頼・資料・重点・部品の見本が入る', async () => {
        const p = await authorPrompt({ ...order, blueprints: all, materials: [{ path: 'C:/w/a.md', text: '資料の中身' }] });
        for (const x of ['リリースの手順', '初めての人', '資料の中身', '重点の決め方', '## procedure', 'part: procedure', '作業を、誰がやっても']) expect(p).toContain(x);
        expect(p).not.toContain('## placeholder');
        expect(p).not.toContain('業務の流れを、担当者'); // ほかの分類のひな形は入れない
    });
    it('手本の形は、そのまま使えるテーマを指す', async () => {
        for (const kind of JHDOC_KINDS.map((k) => k.id)) {
            const shape = docFromReply((await authorPrompt({ ...order, kind, blueprints: all })).split('# 形')[1]);
            const r = await buildDoc(shape, null);
            expect(r.errors.filter((e) => e.code === 'theme'), kind).toEqual([]);
        }
    });
    it('コピーする文には、資料と保存先の場所だけを書く', () => {
        const p = copyPrompt({ ...order, materials: [{ path: 'C:/w/a.md' }], folder: 'C:/w' });
        for (const x of ['jhdoc の MCP', 'procedure / checklist', 'リリースの手順', 'C:/w/a.md', '.jhdoc', 'skim_doc']) expect(p).toContain(x);
    });
});

describe('AI の返事', () => {
    it('囲みの中の文書を取り出す。文書でなければ null', () => {
        expect(docFromReply('はい。\n```yaml\n' + GOOD + '\n```\n以上')).toBe(GOOD + '\n');
        expect(docFromReply(GOOD)).toBe(GOOD + '\n');
        expect(docFromReply('できません')).toBeNull();
    });
    it('誤りがあれば、誤りを添えて直してもらう', async () => {
        const asked = [], steps = [];
        const r = await writeWithAi({ ...order, blueprints: all }, async (p) => { asked.push(p); return '```yaml\n' + (asked.length === 1 ? BAD : GOOD) + '\n```'; }, (s) => steps.push(s.tries));
        expect(asked).toHaveLength(2);
        expect(asked[1]).toContain('直すところ');
        expect(asked[1]).toContain('txet');
        expect(steps).toEqual([1, 2]);
        expect(r.errors).toEqual([]);
        expect(r.text).toMatch(/^# JH Doc。AI への依頼から作成[^\n]*\njhdoc: 1/);
    });
    it('似た名前で書いた所は、頼み直さずに直す', async () => {
        let n = 0;
        const loose = GOOD.replace('part: text, text: 本文', 'part: card, title: 題, body: 本文');
        const r = await writeWithAi({ ...order, blueprints: all }, async () => { n++; return loose; });
        expect(n).toBe(1);
        expect(r.errors).toEqual([]);
        expect(r.text).toContain('text: 本文');
    });
    it('直りきらなければ、一番ましなものを誤り付きで返す。文書にならなければ失敗にする', async () => {
        const r = await writeWithAi({ ...order, blueprints: all }, async () => BAD);
        expect(r.errors.length).toBeGreaterThan(0);
        await expect(writeWithAi({ ...order, blueprints: all }, async () => 'できません')).rejects.toThrow('形になりませんでした');
    });
});
