import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
   画像と添付: 選んだ・貼り付けたファイルを文書の隣に置き、assets に登録する。
   ディスクの代わりに、あるファイルの一覧を持つ。名前がかぶっても、前のファイルを上書きしないことがいちばん大事。
*/
const disk = new Set(), calls = [];
vi.mock('../src/modules/utils/FileSystem.js', () => ({
    getParentDir: (p) => String(p).replace(/\\/g, '/').replace(/\/[^/]*$/, ''),
    exists: async (p) => disk.has(p),
    createDirectory: async (p) => { calls.push(['mkdir', p]); },
    copyFile: async (a, b) => { calls.push(['copy', a, b]); disk.add(b); },
    writeFileBytes: async (p, bytes) => { calls.push(['write', p, bytes.length]); disk.add(p); },
}));
let picked = null, asked = null;
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: async (o) => { asked = o; return picked; } }));
const { addAsset, assetName, insideDoc, pickFile, IMAGE_EXT } = await import('../src/modules/utils/JhDocImages.js');

const DOC = 'C:\\work\\docs\\a.jhdoc';
const blob = (type) => ({ type, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
beforeEach(() => { disk.clear(); calls.length = 0; localStorage.clear(); picked = asked = null; });

describe('assets の名前', () => {
    it('英小文字・数字・- だけにし、かぶれば番号を付ける', () => {
        expect(assetName('C:\\x\\My Photo (1).PNG')).toBe('my-photo-1');
        expect(assetName('画面.png')).toBe('image');
        expect(assetName('見積.pdf', { file: 1, 'file-2': 1 }, 'file')).toBe('file-3');
        expect(assetName(`${'a'.repeat(31)}-b.png`)).toBe('a'.repeat(31));
    });
    it('文書のフォルダの中かどうかは、大文字小文字と区切りの違いを気にしない', () => {
        expect(insideDoc(DOC, 'c:/WORK/docs/img/x.png')).toBe('img/x.png');
        expect(insideDoc(DOC, 'C:/work/docs2/x.png')).toBeNull();
    });
});

describe('ファイルを足す', () => {
    it('文書のフォルダの中のファイルは、写さずに指す', async () => {
        const r = await addAsset({}, DOC, { path: 'C:\\work\\docs\\img\\Flow.png' });
        expect(r).toEqual({ asset: 'flow', label: 'Flow', ops: [{ op: 'set-doc', path: 'assets.flow', value: 'img/Flow.png' }] });
        expect(calls).toEqual([]);
    });
    it('登録してあるファイルなら、同じ名前を使う', async () => {
        const r = await addAsset({ assets: { top: 'img/Flow.png' } }, DOC, { path: 'C:/work/docs/img/flow.png' });
        expect(r).toMatchObject({ asset: 'top', ops: [] });
    });
    it('外のファイルは assets に写す。同じ名前があれば、上書きせずに番号を付ける', async () => {
        disk.add('C:/work/docs/assets/x.png'); disk.add('C:/work/docs/assets/x-2.png');
        const r = await addAsset({ assets: { x: 'assets/x.png' } }, DOC, { path: 'D:/pic/x.png' });
        expect(calls).toEqual([['mkdir', 'C:/work/docs/assets'], ['copy', 'D:/pic/x.png', 'C:/work/docs/assets/x-3.png']]);
        expect(r).toEqual({ asset: 'x-3', label: 'x', ops: [{ op: 'set-doc', path: 'assets.x-3', value: 'assets/x-3.png' }] });
    });
    it('拡張子のないファイルも、番号を付けて写せる', async () => {
        disk.add('C:/work/docs/assets/README');
        await addAsset(null, DOC, { path: 'D:/README' }, 'file');
        expect(calls.at(-1)).toEqual(['copy', 'D:/README', 'C:/work/docs/assets/README-2']);
    });
    it('貼り付けた画像は、日時の名前と、形式に合う拡張子で書く', async () => {
        for (const [type, ext] of [['image/jpeg', 'jpg'], ['image/gif', 'gif'], ['image/webp', 'webp'], ['image/svg+xml', 'svg'], ['image/png', 'png'], ['', 'png']]) {
            calls.length = 0; disk.clear();
            const r = await addAsset({}, DOC, { blob: blob(type) });
            expect(calls[0][1]).toMatch(new RegExp(`^C:/work/docs/assets/clip-\\d{8}-\\d{6}\\.${ext}$`));
            expect(calls[0][2]).toBe(3);
            expect(r.ops[0].value).toMatch(new RegExp(`^assets/clip-.*\\.${ext}$`));
        }
    });
});

describe('ファイルを選ぶ', () => {
    it('画像のときは画像だけ、添付のときは文書も選べる。やめたら null', async () => {
        expect(await pickFile()).toBeNull();
        expect(asked.filters[0].extensions).toEqual(IMAGE_EXT);
        picked = 'D:/a.pdf';
        expect(await pickFile('file')).toBe('D:/a.pdf');
        expect(asked.filters[0].extensions).toContain('pdf');
        expect(asked.filters[0].extensions).not.toContain('exe');
    });
});
