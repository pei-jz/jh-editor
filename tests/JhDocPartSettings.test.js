import { describe, it, expect, vi, beforeAll } from 'vitest';
import { settingKeys, settableParts, partSettings, settingOp, formatShapes, formatList } from '../src/modules/utils/JhDocPartSettings.js';
import { settingRows, frameLabels } from '../src/modules/utils/JhDocFrameLabels.js';
import { JhDocSettingsHost } from '../src/modules/utils/JhDocSettingsHost.js';
import { loadEngine, partDefaultChoices } from '../src/modules/utils/JhDocHost.js';

let catalog;
beforeAll(async () => {
    const own = (name, params, template) => ({ name, custom: true, params, template, variants: [], schema: { type: 'object', properties: Object.fromEntries(Object.keys(params).map((k) => [k, { type: 'string', 'x-jh-format': 'inline-markup' }])), required: ['level'] } });
    const base = (await loadEngine()).catalog;
    catalog = { ...base, parts: new Map([...base.parts,
        ['x-risk', own('x-risk', { level: { label: '重さ', required: true }, text: {} }, [
            { id: 'a', part: 'group', children: [{ id: 'b', part: 'callout', variant: '{{level}}', text: '{{text}}' }] },
            { id: 'c', part: 'checklist', interactive: '{{level}}', items: [] },
        ])],
        ['x-plain', own('x-plain', { text: {} }, [{ id: 'a', part: 'text', text: '{{text}}' }])],
        ['x-both', own('x-both', { k: {} }, [{ id: 'a', part: 'text', size: '{{k}}', text: 'a' }, { id: 'b', part: 'code', size: '{{k}}', code: 'a' }])],
    ]) };
});

describe('部品の設定はスキーマから作る', () => {
    it('variants と、最上位の選択肢・真偽を集める', () => {
        expect(settingKeys(catalog.parts.get('callout'))).toEqual({ variant: ['info', 'warn', 'danger', 'success'] });
        expect(settingKeys(catalog.parts.get('image'))).toEqual({ fit: ['contain', 'cover'], frame: 'boolean' });
        expect(Object.keys(settingKeys(catalog.parts.get('columns')))).toEqual(['ratio', 'align']);
        expect(settingKeys(null)).toEqual({});
        expect(partDefaultChoices(catalog).columns).toEqual(settingKeys(catalog.parts.get('columns')));
    });

    it('設定のない部品は入れない。自作部品は、選択肢の欄に差し込む値だけを選べる', () => {
        const names = settableParts(catalog);
        expect(names).toEqual(expect.arrayContaining(['callout', 'card', 'diagram', 'x-risk', 'x-both']));
        for (const n of ['flow', 'x-plain']) expect(names).not.toContain(n);
        expect(settableParts(null)).toEqual([]);
        expect(partSettings({ id: 'r', part: 'x-risk', level: 'warn' }, catalog)).toEqual([{ key: 'level', values: ['info', 'warn', 'danger', 'success'], value: 'warn', fallback: null, required: true }]);
        expect(partSettings({ id: 'r', part: 'x-both' }, catalog)[0].values).toEqual(['normal', 'small']); // 両方の欄に書ける値
    });

    it('今の値と、部品ごとの既定を返す', () => {
        const [fit, frame] = partSettings({ id: 'i', part: 'image', frame: false }, catalog, { image: { fit: 'cover' } });
        expect(fit).toMatchObject({ value: null, fallback: 'cover' });
        expect(frame).toMatchObject({ value: false, values: [true, false] });
        expect(partSettings({ id: 'i', part: 'ない' }, catalog)).toEqual([]);
        expect(partSettings(null, catalog)).toEqual([]);
    });

    it('選べる値だけを書き、null で消す', () => {
        const b = { id: 'c', part: 'card', variant: 'accent' };
        expect(settingOp(b, catalog, 'variant', 'dim')).toEqual({ op: 'set', id: 'c', field: 'variant', value: 'dim' });
        expect(settingOp(b, catalog, 'variant', null)).toEqual({ op: 'set', id: 'c', field: 'variant', value: null });
        expect(settingOp(b, catalog, 'variant', 'accent')).toBeNull();
        expect(settingOp(b, catalog, 'variant', 'x')).toBeNull();
        expect(settingOp(b, catalog, 'title', 'x')).toBeNull();
        expect(settingOp({ id: 'r', part: 'x-risk', level: 'warn' }, catalog, 'level', null)).toBeNull(); // 必ず書く値
    });

    it('画面の行: 今の値に印、既定はテーマの値も示す', () => {
        const [row] = settingRows({ id: 'c', part: 'callout', variant: 'danger' }, catalog, { callout: { variant: 'warn' } });
        expect(row.name).toBe('Kind');
        expect(row.items[0]).toEqual({ value: null, name: '(default: Caution)', on: false });
        expect(row.items.filter((i) => i.on).map((i) => i.value)).toEqual(['danger']);
        const plain = settingRows({ id: 'c', part: 'code' }, catalog, null);
        expect(plain.find((r) => r.key === 'numbered').name).toBe('Line numbers');
        expect(plain.find((r) => r.key === 'numbered').items.map((i) => i.name)).toEqual(['(default)', 'On', 'Off']);
        expect(plain.find((r) => r.key === 'lang').items.map((i) => i.name)).toContain('yaml');
        const own = settingRows({ id: 'r', part: 'x-risk', level: 'info' }, catalog, null)[0];
        expect(own.name).toBe('重さ');
        expect(own.items.map((i) => i.value)).not.toContain(null);
    });

    it('同梱の部品の設定には、どれも名前が付いている', () => {
        for (const name of settableParts(catalog).filter((n) => !n.startsWith('x-'))) {
            for (const r of settingRows({ id: 'a', part: name }, catalog, null)) {
                expect(r.name, `${name}.${r.key}`).not.toBe(r.key);
                if (!['lang', 'ratio'].includes(r.key)) for (const i of r.items) expect(i.name, `${name}.${r.key}`).not.toBe(i.value);
            }
        }
    });
});

describe('記法が効く欄', () => {
    it('スキーマの印から集め、コード・題・番号のない図は入れない', () => {
        expect(formatShapes(catalog.parts.get('callout'))).toEqual(['text']);
        expect(formatShapes(catalog.parts.get('table'))).toEqual(expect.arrayContaining(['rows', 'caption']));
        expect(formatShapes(catalog.parts.get('code'))).not.toContain('code');
        expect(formatShapes(catalog.parts.get('list'))).toEqual(expect.arrayContaining(['items', 'items.text', 'items.items', 'items.items.text']));
        expect(formatShapes(null)).toEqual([]);
        expect(formatList(catalog).split(',')).toEqual(expect.arrayContaining(['text/text', 'section/lead', 'placeholder/intent']));
        expect(formatList(catalog).split(',')).not.toContain('section/title');
        expect(formatList(null)).toBe('');
    });
    it('枠に渡す言葉は、どれも空でない', () => { for (const [k, v] of Object.entries(frameLabels())) expect(v, k).toBeTruthy(); });
});

describe('エディタ側の受け持ち', () => {
    const make = (doc, ok = true) => {
        const io = { result: () => io.now, now: { doc, catalog }, post: vi.fn(), realId: (id) => id.split('--')[0], queue: (fn) => fn(io.now.doc), apply: vi.fn(async () => ok) };
        return { io, host: new JhDocSettingsHost(io) };
    };
    const DOC = { theme: { parts: { callout: { variant: 'warn' } } }, body: [{ id: 'c', part: 'callout', text: 'a' }] };

    it('開くと中身を返し、描き直したら送り直し、閉じたら送らない', () => {
        const { io, host } = make(DOC);
        host.refresh();
        expect(io.post).not.toHaveBeenCalled();
        host.show({ id: 'c--x', x: 10, y: 20 });
        expect(io.post.mock.calls[0][0]).toMatchObject({ type: 'part-settings', id: 'c', x: 10, y: 20, title: 'callout · c' });
        expect(io.post.mock.calls[0][0].rows[0].items[0].name).toBe('(default: Caution)');
        host.refresh();
        expect(io.post).toHaveBeenCalledTimes(2);
        host.show({ id: null });
        expect(io.post).toHaveBeenCalledTimes(2);
    });

    it('ブロックがなくなったら、空を返して閉じる', () => {
        const { io, host } = make(DOC);
        host.show({ id: 'c' });
        io.now = { doc: { body: [] }, catalog };
        host.refresh();
        expect(io.post.mock.calls.at(-1)[0].rows).toEqual([]);
        expect(host.open).toBeNull();
    });

    it('選んだ値を操作にする。書けないときは今の値を送り直す', async () => {
        const { io, host } = make(DOC);
        host.show({ id: 'c' });
        await host.set({ id: 'c', key: 'variant', value: 'danger' });
        expect(io.apply).toHaveBeenCalledWith([{ op: 'set', id: 'c', field: 'variant', value: 'danger' }]);
        expect(io.post).toHaveBeenCalledTimes(1);
        await host.set({ id: 'ない', key: 'variant', value: 'danger' });
        expect(io.post).toHaveBeenCalledTimes(2);
        const bad = make(DOC, false);
        bad.host.show({ id: 'c' });
        await bad.host.set({ id: 'c', key: 'variant', value: 'danger' });
        expect(bad.io.post).toHaveBeenCalledTimes(2);
    });
});
