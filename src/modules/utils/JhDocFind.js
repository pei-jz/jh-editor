/**
 * JhDocFind.js — JH Doc のプレビューの検索のうち、画面に触らない計算。
 *
 * ふつうのモジュールのまま試し、プレビューの枠 (iframe) には export を外して文字として入れる (JhDocBridge.js)。
 */

/** 印を付ける件数の上限。1 文字の検索などで枠が重くならないように */
export const FIND_LIMIT = 5000;

/**
 * 文字のまとまり (太字やリンクで分かれた文字の並び) を 1 つの文とみなして探す。
 * @param {string[]} parts 並んだ文字
 * @param {RegExp} regex g の付いた正規表現
 * @param {number} limit 見つける件数の上限
 * @returns {{ from: [number, number], to: [number, number] }[]} それぞれ [何番目の文字か, その中の位置]
 */
export function findInParts(parts, regex, limit = FIND_LIMIT) {
    const text = parts.join(''), out = [];
    const at = (pos, end) => {
        let i = 0;
        // 終わりは前の文字の末尾に、始まりは次の文字の先頭に置く
        while (i < parts.length - 1 && (end ? pos > parts[i].length : pos >= parts[i].length)) { pos -= parts[i].length; i++; }
        return [i, pos];
    };
    let m;
    regex.lastIndex = 0;
    while (out.length < limit && (m = regex.exec(text))) {
        if (!m[0]) { regex.lastIndex++; continue; }
        out.push({ from: at(m.index, false), to: at(m.index + m[0].length, true) });
    }
    return out;
}
