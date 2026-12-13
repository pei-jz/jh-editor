/**
 * SourceHistory.js — 描いた表示 (JH Doc 表示) でのソースの書き換えを、
 * ソース表示 (CodeMirror) の Undo 履歴と共有する。
 */
import { EditorState } from '@codemirror/state';
import { history, historyField, undo, redo } from '@codemirror/commands';

// ---------------------------------------------------------------------------
// 元に戻す / やり直す (ソース表示の Undo 履歴と共有する)
// ---------------------------------------------------------------------------
//
// ソース表示 (CodeMirrorView) は、カーソル・スクロール・Undo 履歴をペインごとに
// file._cmViewState[pane] = { doc, selection, history, content, scrollTop } に残し、
// content が今のバッファと同じなら、次に開いたときにそのまま使う。
// JH Doc 表示での書き換えもこの履歴に積むので、ソース表示に切り替えても Ctrl+Z で戻せるし、
// JH Doc 表示の「元に戻す」もソース表示で入力した分まで同じ順番で戻せる。

function viewSlot(file, pane) {
    const slot = file._cmViewState && file._cmViewState[pane || 'left'];
    return slot && slot.doc ? slot : null;
}

function writeSlot(file, pane, state, prev) {
    if (!file._cmViewState) file._cmViewState = {};
    file._cmViewState[pane || 'left'] = {
        doc: state.doc,
        selection: state.selection,
        history: state.field(historyField, false),
        content: state.doc.toString(),
        // 書き換えた後の文書には古いスナップショットは合わないので、スクロール量だけ引き継ぐ
        scrollTop: prev ? prev.scrollTop || 0 : 0,
    };
}

function stateFor(file, pane, source) {
    const slot = viewSlot(file, pane);
    if (slot && slot.content === source) {
        try {
            return {
                slot,
                state: EditorState.create({
                    doc: slot.doc,
                    selection: slot.selection,
                    extensions: slot.history ? [history(), historyField.init(() => slot.history)] : [history()],
                }),
            };
        } catch (_) { /* 作り直す */ }
    }
    return { slot, state: EditorState.create({ doc: source, extensions: [history()] }) };
}

/**
 * 描いた表示 (JH Doc 表示など) でソースを書き換えたことを、ソース表示の Undo 履歴に積む。
 * @param {object} file   バッファ (file.content は書き換え前)
 * @param {string} pane   'left' / 'right'
 * @param {{from:number,to:number,insert:string}} change
 * @returns {string} 書き換え後のソース
 */
export function recordSourceEdit(file, pane, change) {
    const { slot, state } = stateFor(file, pane, file.content);
    const tr = state.update({
        changes: change,
        selection: { anchor: change.from + change.insert.length },
        userEvent: 'input.view',
    });
    writeSlot(file, pane, tr.state, slot);
    return tr.state.doc.toString();
}

/**
 * 2 つの文字列が最初に食い違う位置。
 * 戻した後のカーソルは「書き換える前の位置」で、並べ替えの記録はスライド全体にかかるので、
 * どのスライドが変わったかは実際の差分から求める。
 */
function firstDifference(a, b) {
    const n = Math.min(a.length, b.length);
    let i = 0;
    while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
    return i;
}

/**
 * 元に戻す (redo = true でやり直す)。戻せるものがなければ null。
 * @returns {{ source: string, offset: number } | null}  offset は変わった場所
 */
export function undoSourceEdit(file, pane, redoIt = false) {
    const { slot, state } = stateFor(file, pane, file.content);
    let next = null;
    const ok = (redoIt ? redo : undo)({ state, dispatch: (tr) => { next = tr.state; } });
    if (!ok || !next) return null;
    writeSlot(file, pane, next, slot);
    const source = next.doc.toString();
    return { source, offset: firstDifference(file.content, source) };
}
