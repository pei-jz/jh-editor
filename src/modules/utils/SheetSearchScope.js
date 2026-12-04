/**
 * Excel を検索するときの範囲: ブック全体 ('book') か、今のシートだけ ('sheet')。
 *
 * 既定はブック全体。検索パネルのボタン (Alt+B) で切り替えた結果は覚えておき、
 * 次に開いたときも同じ範囲で検索する。検索パネル (ui/Search.js) が書き、
 * Office のプレビュー (views/OfficeView.js) が読む。
 */

const KEY = 'settings_sheetSearchScope';

/** @returns {'book' | 'sheet'} */
export function getSheetSearchScope() {
    try {
        return localStorage.getItem(KEY) === 'sheet' ? 'sheet' : 'book';
    } catch (_) {
        return 'book';
    }
}

/** @param {'book' | 'sheet'} scope */
export function setSheetSearchScope(scope) {
    try {
        localStorage.setItem(KEY, scope === 'sheet' ? 'sheet' : 'book');
    } catch (_) { /* 覚えられなくても、今回の検索には効く */ }
}
