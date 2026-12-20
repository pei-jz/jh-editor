import { describe, it, expect, vi } from 'vitest';
import { findInParts } from '../src/modules/utils/JhDocFind.js';
import { JhDocFindHost } from '../src/modules/utils/JhDocFindHost.js';

describe('JH Doc の検索: 文字のまとまりから探す', () => {
    it('太字などで分かれた文字にまたがっても見つける', () => {
        expect(findInParts(['前の', '太い', '言葉'], /の太い言/g)).toEqual([{ from: [0, 1], to: [2, 1] }]);
    });
    it('境目では、始まりは次の文字の先頭、終わりは前の文字の末尾に置く', () => {
        expect(findInParts(['ab', 'cd', 'ef'], /cd/g)).toEqual([{ from: [1, 0], to: [1, 2] }]);
        expect(findInParts(['ab', '', 'cd'], /cd/g)).toEqual([{ from: [2, 0], to: [2, 2] }]);
    });
    it('続けて何件も見つけ、前の検索の位置は引き継がない', () => {
        const re = /a/gi;
        re.lastIndex = 3;
        expect(findInParts(['aBA'], re)).toHaveLength(2);
        expect(findInParts(['aaaa'], /a/g, 2)).toHaveLength(2);
        expect(findInParts(['aaaa'], /a/g, 0)).toEqual([]);
    });
    it('空に一致する正規表現でも止まる', () => {
        expect(findInParts(['xax'], /a*/g)).toEqual([{ from: [0, 1], to: [0, 2] }]);
        expect(findInParts([], /a/g)).toEqual([]);
    });
});

describe('JH Doc の検索: エディタ側', () => {
    const make = (ready = true) => {
        const io = { post: vi.fn(), ready: () => ready, changed: vi.fn() };
        return { io, host: new JhDocFindHost(io) };
    };

    it('枠の返事で結果を返し、文書が変わったあとの件数は別に知らせる', async () => {
        const { io, host } = make();
        const p = host.find(/あ/i);
        expect(io.post).toHaveBeenCalledWith({ type: 'find', source: 'あ', flags: 'ig', seq: 1 });
        host.found({ seq: 99, count: 5, index: 0 }); // 前の検索の返事
        host.found({ seq: 1, count: 3, index: 1 });
        expect(await p).toEqual({ count: 3, index: 1 });
        host.found({ seq: 1, count: 2, index: 1, quiet: true });
        expect(io.changed).toHaveBeenCalledWith(2, 1);
        host.found({ seq: 1, count: 2, index: 0 }); // 待っている人がいなくても動く
    });
    it('次の検索に替わる・消すと、待っていたほうは null', async () => {
        const { io, host } = make();
        const a = host.find(/a/g), b = host.find(/b/g);
        expect(await a).toBeNull();
        host.clear();
        expect(await b).toBeNull();
        expect(io.post).toHaveBeenLastCalledWith({ type: 'find-clear' });
        io.post.mockClear();
        host.clear();
        host.ready();
        host.found({ seq: 2, count: 1, index: 0 });
        expect(io.post).not.toHaveBeenCalled();
    });
    it('枠を読み終える前の検索は待ち、読み直したら同じ場所で探し直す', async () => {
        const { io, host } = make(false);
        const p = host.find(/a/g);
        expect(io.post).not.toHaveBeenCalled();
        host.ready();
        expect(io.post).toHaveBeenLastCalledWith({ type: 'find', source: 'a', flags: 'g', seq: 1, quiet: false, index: 0 });
        host.found({ seq: 1 });
        expect(await p).toEqual({ count: 0, index: 0 });
        host.go(4);
        expect(io.post).toHaveBeenLastCalledWith({ type: 'find-go', index: 4 });
        host.ready();
        expect(io.post).toHaveBeenLastCalledWith({ type: 'find', source: 'a', flags: 'g', seq: 1, quiet: true, index: 4 });
    });
});
