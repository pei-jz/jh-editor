/**
 * JhDocPatch.js — 描き直した HTML のうち、変わったブロックだけをプレビューに差し込むための差分。
 *
 * 続けて書いている間に枠を読み直すと、打っている途中の文と変換中の文字が消える。前に見せた HTML と新しい HTML を
 * ブロックごとに比べ、変わったものだけを送る。どちらもエンジンの出力で、枠の中で動いたあとの DOM は見ない
 * (図は JS が描き足すので、比べても違いしか出ない)。
 *
 * 差し込めないとき (テーマを変えた・スライド・比較の表示など) は null を返し、呼ぶ側が枠を読み直す。
 */

const SOURCE_TAG = '<script type="application/jhdoc+json" id="jhdoc-source">';

// 差し込んだだけでは動かない部品 (読み込みのときに 1 度だけ動く実行部品が要る)。静かになったら枠を読み直す。
// 箱と線の図・グラフは JhDiagrams.draw が描けるので入れない
const LIVE = /class="[^"]*\b(?:hl|is-interactive|jh-tabs|jh-vars|jh-table-filter|jh-free-frame|swimlane|iso|compare)\b|data-typewriter|data-count-to/;

/** HTML を、比べる部分に分ける。文書型でなければ null */
function split(html) {
    const s = String(html || '');
    const b = s.indexOf('<body class="jh-doc">');
    const e = s.indexOf(SOURCE_TAG, b);
    if (b < 0 || e < 0) return null;
    // 題・版・本文の Markdown 版は、頭の中でも見た目に関わらない
    const head = s.slice(0, b)
        .replace(/<!-- jhdoc-text:[\s\S]*?<\/script>\n?/, '')
        .replace(/<title>[\s\S]*?<\/title>/, '')
        .replace(/@page \{[\s\S]*?\n\}/, '')
        .replace(/ data-jh-store="[^"]*"/, '');
    const assets = /id="jh-assets">([\s\S]*?)<\/script>/.exec(s.slice(e));
    return { head, body: s.slice(b, e), assets: assets ? assets[1] : '' };
}

const isBlock = (el) => el.hasAttribute('data-jh-part') && el.hasAttribute('data-jh-id');
const idOf = (el) => el.getAttribute('data-jh-id');
const isSection = (el) => el.getAttribute('data-jh-part') === 'section';
const ownTag = (el) => el.cloneNode(false).outerHTML;

/** 入れ物 (本文か章) の違いを out に積む */
function compare(a, b, id, force, out) {
    const kids = [...b.children];
    const rest = (el) => [...el.children].filter((c) => !isBlock(c) && !c.classList.contains('jh-notes')).map((c) => c.outerHTML).join('');
    const before = new Map([...a.children].filter(isBlock).map((c) => [idOf(c), c]));
    const op = { id, order: [], html: {} };
    const headB = rest(b);
    if (headB !== rest(a) || force.has(id || '')) op.head = headB;
    if (id && ownTag(a) !== ownTag(b)) op.tag = ownTag(b);
    for (const k of kids.filter(isBlock)) {
        const kid = idOf(k), old = before.get(kid);
        op.order.push(kid);
        if (old && isSection(old) && isSection(k)) { compare(old, k, kid, force, out); continue; }
        if (!old || force.has(kid) || old.outerHTML !== k.outerHTML) op.html[kid] = k.outerHTML;
    }
    const orderA = [...before.keys()].join(' ');
    if (op.head != null || op.tag || Object.keys(op.html).length || orderA !== op.order.join(' ')) out.push(op);
}

/**
 * @param {string} shown 今プレビューに出している HTML
 * @param {string} next  描き直した HTML
 * @param {Iterable<string>} [touched] 枠の中で文字を直したブロック。同じでも差し替える ('' は表紙)
 * @returns {{ ops: object[], nav?: string, bar?: string, title: string, store: string, live: boolean } | null}
 *   ops は外側から順。live は、動かすのに読み直しが要る部品が入ったか
 */
export function patchOf(shown, next, touched = []) {
    const a = split(shown), b = split(next);
    if (!a || !b || a.head !== b.head || a.assets !== b.assets) return null;
    const parser = new DOMParser();
    const da = parser.parseFromString(a.body, 'text/html'), db = parser.parseFromString(b.body, 'text/html');
    const mark = (d) => { const w = d.querySelector('.jh-watermark'); return w ? w.textContent : ''; };
    const mainA = da.querySelector('.jh-doc-main'), mainB = db.querySelector('.jh-doc-main');
    if (!mainA || !mainB || mark(da) !== mark(db)) return null;
    const ops = [];
    compare(mainA, mainB, null, new Set(touched), ops);
    // 外側の並びを先に直してから中を直す
    ops.reverse();
    const out = {
        ops,
        title: /<title>([\s\S]*?)<\/title>/.exec(next)?.[1] || '',
        store: / data-jh-store="([^"]*)"/.exec(next)?.[1] || '',
        live: ops.some((o) => Object.values(o.html).some((h) => LIVE.test(h))),
    };
    const list = (d) => { const l = d.querySelector('.jh-doc-nav > .jh-nav-list'); return l ? l.outerHTML : ''; };
    if (list(da) !== list(db)) out.nav = list(db);
    const notes = (m) => { const n = m.querySelector(':scope > .jh-notes'); return n ? n.outerHTML : ''; };
    if (notes(mainA) !== notes(mainB)) out.notes = notes(mainB);
    const bar = (d) => [...d.querySelectorAll('.jh-doc-bar > :not(.jh-nav-toggle)')].map((x) => x.outerHTML).join('');
    if (bar(da) !== bar(db)) out.bar = bar(db);
    return out;
}
