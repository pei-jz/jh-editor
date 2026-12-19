/**
 * Column widths as shares of the space there is, so a list fills its pane at
 * any width. Dragging the edge between two columns moves space from one to the
 * other; the rest of the row, and its full width, stay as they are.
 */

/**
 * The shares after the edge between `left` and `right` is dragged by `dx`.
 * @param {Record<string, number>} px     drawn widths of the columns on screen
 * @param {Record<string, number>} shares current shares of every column
 * @param {Record<string, number>} min    least drawn width of each column
 */
export function dragShares(px, shares, left, right, dx, min) {
    const keys = Object.keys(px);
    const total = keys.reduce((sum, k) => sum + px[k], 0);
    const pair = px[left] + px[right];
    // A pane too narrow for both minimums has nothing to move.
    if (!total || pair <= min[left] + min[right]) return { ...shares };
    const width = Math.min(pair - min[right], Math.max(min[left], px[left] + dx));
    const now = { ...px, [left]: width, [right]: pair - width };
    // Columns hidden for lack of room keep their share of the whole.
    const shown = keys.reduce((sum, k) => sum + shares[k], 0);
    const out = { ...shares };
    for (const k of keys) out[k] = Math.round((now[k] / total) * shown * 100) / 100;
    return out;
}

/** Saved shares if they are usable, otherwise the defaults. */
export function cleanShares(saved, defaults) {
    const ok = saved && typeof saved === 'object'
        && Object.keys(defaults).every((k) => Number.isFinite(saved[k]) && saved[k] > 0);
    return ok ? Object.fromEntries(Object.keys(defaults).map((k) => [k, saved[k]])) : { ...defaults };
}
