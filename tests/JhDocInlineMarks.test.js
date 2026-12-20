import { describe, it, expect } from 'vitest';
import { toggleMark, marksAt, readMarks, rawRange, linkTarget, linkAt, setLink, ROLE_NAMES, STATE_NAMES } from '../src/modules/utils/JhDocInlineMarks.js';
import { parseInline, inlineToHtml, ROLES, MARKS } from '../packages/jhdoc/src/inline.js';

/* 選択は [ ] の代わりに « » で書く。結果も同じ書き方で見る */
const read = (s) => { const a = s.indexOf('«'), b = s.indexOf('»') - 1; return [s.replace(/[«»]/g, ''), a, b]; };
const show = (r) => r && r.text.slice(0, r.from) + '«' + r.text.slice(r.from, r.to) + '»' + r.text.slice(r.to);
const press = (s, kind, arg) => show(toggleMark(...read(s), kind, arg));

describe('記法の読み方は、エンジンと同じ', () => {
    /** 節の並びを、parseInline と同じ形にする */
    const tree = (nodes) => {
        const out = [];
        for (const n of nodes) {
            const last = out[out.length - 1];
            if (n.t === 'char') { if (last && last.t === 'text') last.v += n.v; else out.push({ t: 'text', v: n.v }); }
            else if (n.t === 'code') out.push({ t: 'code', v: n.c.map((c) => c.v).join('') });
            else if (n.c) out.push({ t: n.t, c: tree(n.c), ...(n.t === 'role' || n.t === 'state' ? { arg: n.arg } : {}) });
            else out.push({ t: n.t });
        }
        return out;
    };
    const engine = (nodes) => nodes.map((n) => (n.t === 'text' || n.t === 'code' ? { t: n.t, v: n.v }
        : n.t === 'role' ? { t: MARKS.includes(n.role) ? 'state' : 'role', c: engine(n.c), arg: n.role } : n.c ? { t: n.t, c: engine(n.c) } : { t: n.t }));

    it('役割と状態の名前が同じ', () => { expect(ROLE_NAMES).toEqual(ROLES); expect(STATE_NAMES).toEqual(MARKS); });

    it('でたらめに並べた記号でも、同じ木になる', () => {
        const bits = ['*', '**', '***', '~~', '`', '[', ']', '(#a)', '(https://a.jp/x)', '(b.html)', '(javascript:x)', '{.accent}', '{.ok}', '{.math}', '{.zz}', '{{v}}', '^[', '\\', '\n', '\r', ' ', 'あ', 'b', '[](#a)'];
        let seed = 7;
        const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
        for (let n = 0; n < 20000; n++) {
            const s = Array.from({ length: 1 + rnd(12) }, () => bits[rnd(bits.length)]).join('');
            expect(tree(readMarks(s).c), JSON.stringify(s)).toEqual(engine(parseInline(s)));
        }
    });
});

describe('付ける・外す', () => {
    for (const [name, before, kind, arg, after] of [
        ['太字', 'あ«い»う', 'strong', null, 'あ**«い»**う'],
        ['斜体', 'あ«い»う', 'em', null, 'あ*«い»*う'],
        ['取り消し線', 'あ«い»う', 'strike', null, 'あ~~«い»~~う'],
        ['コード', 'あ«い»う', 'code', null, 'あ`«い»`う'],
        ['色', 'あ«い»う', 'role', 'accent', 'あ[«い»]{.accent}う'],
        ['リンク', 'あ«い»う', 'link', 'https://a.jp', 'あ[«い»](https://a.jp)う'],
        ['両端の空白は入れない', 'あ« い »う', 'strong', null, 'あ **«い»** う'],
        ['外す (中だけ選んだ)', 'あ**«い»**う', 'strong', null, 'あ«い»う'],
        ['外す (記号ごと選んだ)', 'あ«**い**»う', 'strong', null, 'あ«い»う'],
        ['一部だけ外す', '**あ«い»う**', 'strong', null, '**あ**«い»**う**'],
        ['一部だけ外すとき、空白は記号の外に出す', '**あ «い» う**', 'strong', null, '**あ** «い» **う**'],
        ['頭だけ外す', '*«あ»い*', 'em', null, '«あ»*い*'],
        ['一部に付いていれば、全部に付ける', '«あ**い**う»', 'strong', null, '**«あいう»**'],
        ['隣の同じ書式とつなげる', '**あ**«い»', 'strong', null, '**あ«い»**'],
        ['太字に斜体を重ねる', '**«あ»**', 'em', null, '***«あ»***'],
        ['斜体に太字を重ねる', '*«あ»*', 'strong', null, '***«あ»***'],
        ['重ねた片方を外す (斜体)', '***«あ»***', 'em', null, '**«あ»**'],
        ['重ねた片方を外す (太字)', '***«あ»***', 'strong', null, '*«あ»*'],
        ['太字の中の一部を斜体に', '**あ«い»う**', 'em', null, '**あ*«い»*う**'],
        ['書式の境目をまたいでも、選んだ所だけに付く', 'あ«い**う»え**', 'strike', null, 'あ~~«い~~**~~う»~~え**'],
        ['太字の中身を全部選んで色を付ける', '**«あ»**', 'role', 'danger', '**[«あ»]{.danger}**'],
        ['色を替える', '[«あ»]{.danger}', 'role', 'accent', '[«あ»]{.accent}'],
        ['太字の中の色も替える', '[**«あ»**]{.danger}', 'role', 'accent', '[**«あ»**]{.accent}'],
        ['同じ色で外れる', '[«あ»]{.accent}', 'role', 'accent', '«あ»'],
        ['色をなくす', '[«あ»]{.danger}', 'role', null, '«あ»'],
        ['色の一部だけなくす', '[あ«い»]{.danger}', 'role', null, '[あ]{.danger}«い»'],
        ['行き先を替える', '[«あ»](https://a.jp)', 'link', 'b.html', '[«あ»](b.html)'],
        ['リンクは、一部を選んでも全部外れる', '[あ«い»](https://a.jp)', 'link', null, 'あ«い»'],
        ['コードにすると、中の記号は消える', '«あ**い**»', 'code', null, '`«あい»`'],
        ['コードから出した記号は、文字のまま残る', '`«a*b*c»`', 'code', null, '«a\\*b\\*c»'],
        ['コードの一部を外す', '`a«b»c`', 'code', null, '`a`«b»`c`'],
        ['コードの一部に太字は付けられないので、コードごと', 'x`a«b»c`', 'strong', null, 'x**`a«b»c`**'],
        ['数式はまとまりで扱う', 'x[a+«b»]{.math}', 'strong', null, 'x**«[a+b]{.math}»**'],
        ['[ を含む文字に色を付ける', '«a[b»', 'role', 'accent', '[«a\\[b»]{.accent}'],
        ['* を含む文字を太字に', '«a*b»', 'strong', null, '**«a*b»**'],
        ['改行をまたぐと、1 行ずつ付く', 'あ«い\n\nう»え', 'strong', null, 'あ**«い**\n\n**う»**え'],
        ['1 行ずつ外れる', '**«い**\n**う»**', 'strong', null, '«い\nう»'],
        ['付いていない行にだけ付く', '«**い**\nう»', 'strong', null, '**«い**\n**う»**'],
        ['太字の終わりの一部を斜体に', '**あ«い»**', 'em', null, '**あ*«い»***'],
        ['斜体の終わりの一部を太字に', '*あ«い»*', 'strong', null, '*あ**«い»***'],
        ['斜体のすぐ後ろを太字に', '*あ*«い»', 'strong', null, '*あ***«い»**'],
        ['注の中', 'x^[あ«い»]', 'strong', null, 'x^[あ**«い»**]'],
    ]) it(name, () => expect(press(before, kind, arg)).toBe(after));

    it('選んだ向きが逆でも同じ', () => expect(show(toggleMark('あい', 2, 1, 'strong'))).toBe('あ**«い»**'));
    it('空白だけ・記号だけ・同じ行き先なら何もしない', () => {
        expect(press('あ« »い', 'strong')).toBeNull();
        expect(press('«**»あ**', 'strong')).toBeNull();
        expect(press('[«あ»](#x)', 'link', '#x')).toBeNull();
    });
    it('書けない組み合わせは、原文を壊さず何もしない', () => {
        expect(press('«a`b»', 'code')).toBeNull();
        expect(press('`あ«»い`', 'strong')).toBeNull();
        expect(press('«{{v}}»', 'code')).toBeNull();
    });

    it('どこを選んで押しても文字は変わらず、付けた所に付き、もう一度で外れる', () => {
        const bits = ['**', '*', '~~', '`', '[', ']{.accent}', '](#a)', 'あ', 'い', ' ', 'b', '\n', '\\*', '{{v}}'];
        let seed = 11;
        const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
        const plain = (s) => inlineToHtml(s).replace(/<br>/g, '\n').replace(/<[^>]+>/g, '');
        let done = 0;
        for (let n = 0; n < 6000; n++) {
            const s = Array.from({ length: 2 + rnd(9) }, () => bits[rnd(bits.length)]).join('').replace(/\s+$/, '');
            const a = rnd(s.length), b = a + 1 + rnd(s.length - a), kind = ['strong', 'em', 'strike', 'code', 'role'][rnd(5)], arg = kind === 'role' ? 'danger' : null;
            const was = marksAt(s, a, b)[kind], r = toggleMark(s, a, b, kind, arg);
            if (!r) continue;
            const why = JSON.stringify([s, a, b, kind, r]);
            done++;
            expect(plain(r.text), why).toBe(plain(s));
            const now = marksAt(r.text, r.from, r.to)[kind];
            if (kind === 'role') expect(now === 'danger', why).toBe(was !== 'danger'); else expect(now, why).toBe(!was);
        }
        expect(done).toBeGreaterThan(3000);
    });
});

describe('カーソルだけのとき', () => {
    it('空の記号の間に入り、もう一度で消える', () => {
        expect(press('あ«»', 'strong')).toBe('あ**«»**');
        expect(press('あ**«»**', 'strong')).toBe('あ«»');
        expect(press('あ*«»*', 'em')).toBe('あ«»');
        expect(press('あ**«»**', 'em')).toBe('あ***«»***');
        expect(press('*あ*«»', 'strong')).toBe('*あ***«»**');
    });
    it('書式の終わりでは外へ出て、中では外れる', () => {
        expect(press('**あ«»**い', 'strong')).toBe('**あ**«»い');
        expect(press('**あ«»い**', 'strong')).toBe('あ«»い');
    });
    it('色とリンクは、選ばないと付かない', () => expect(press('あ«»', 'role', 'accent')).toBeNull());
});

describe('今の書式', () => {
    it('全部に付いているものだけを返す', () => {
        expect(marksAt(...read('«**あ*い***»'))).toEqual({ strong: true, em: false, strike: false, code: false, role: null, link: null });
        expect(marksAt(...read('[`«あ»`](#x)'))).toMatchObject({ code: true, link: '#x' });
        expect(marksAt(...read('[**あ«»**]{.danger}'))).toMatchObject({ strong: true, role: 'danger' });
        expect(marksAt('', 0, 0).strong).toBe(false);
        expect(marksAt('a b', 1, 2).strong).toBe(false);
    });
});

describe('リンク', () => {
    it('行き先を書ける形にし、使えないものは断る', () => {
        expect(linkTarget(' https://a.jp/x(1) y ')).toBe('https://a.jp/x%281%29%20y');
        expect(linkTarget('example.com/a')).toBe('https://example.com/a');
        expect(linkTarget('#sec')).toBe('#sec');
        expect(linkTarget('../b.html#x')).toBe('../b.html#x');
        for (const bad of ['', '#', 'javascript:alert(1)', 'file:///c', 'ただの文']) expect(linkTarget(bad), bad).toBeNull();
    });
    it('選んだ文字・カーソルの所・何もない所', () => {
        expect(show(setLink(...read('«あ»'), 'a.jp'))).toBe('[«あ»](https://a.jp)');
        expect(show(setLink(...read('[あ«»い](#x)'), '#y'))).toBe('[«あい»](#y)');
        expect(setLink(...read('[あ«»い](#x)'), '#x')).toBeNull();
        expect(setLink(...read('あ«»'), 'だめ')).toBeNull();
        expect(show(setLink(...read('見る: «»'), 'https://a.jp/b_c'))).toBe('見る: [a.jp/b\\_c](https://a.jp/b_c)«»');
        expect(show(setLink(...read('«»'), '#sec'))).toBe('[](#sec)«»');
        expect(linkAt(...read('あ«い»'))).toBeNull();
        expect(linkAt(...read('[**«い»**](#x)'))).toEqual({ from: 1, to: 6, href: '#x' });
    });
});

describe('描いた文字から原文へ', () => {
    const pick = (text, shown, word) => { const i = shown.indexOf(word), r = rawRange(text, shown, i, i + word.length); return r && text.slice(r.from, r.to); };
    it('記号・改行・注・数式・変数を飛ばす', () => {
        expect(pick('あ**いう**え', 'あいうえ', 'いう')).toBe('いう');
        expect(pick('あ\nい\\*う', 'あい*う', '*う')).toBe('\\*う');
        expect(pick('あ^[注の文]い{{v}}う', 'あ1い300う', 'い')).toBe('い');
        expect(pick('あ^[注の文]い{{v}}う', 'あ1い300う', 'う')).toBe('う');
        expect(pick('見る [](#f)', '見る 図 1', '図 1')).toBe('[](#f)');
    });
    it('合わなければ null', () => {
        expect(rawRange('あい', 'うい', 0, 2)).toBeNull();
        expect(rawRange('[](#f)あ', '図', 0, 1)).toBeNull();
        expect(rawRange('あ', 'あ', 0, 3)).toBeNull();
    });
});
