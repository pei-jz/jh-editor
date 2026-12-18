/**
 * PaneLayout — how the editor area is divided into up to four panes.
 *
 * The layout is a binary tree. A leaf is a pane id; a node divides its area in
 * two, side by side ('horizontal') or one above the other ('vertical'):
 *
 *     { dir: 'horizontal', ratio: 0.5, a: 'left', b: { dir: 'vertical', … } }
 *
 * `ratio` is the share of `a`. Pure data: nothing here touches the DOM or
 * State, so every arrangement can be tested without either.
 */

/** Pane ids. The first two names are from when there were only two. */
export const PANE_IDS = ['left', 'right', 'third', 'fourth'];
export const MAX_PANES = PANE_IDS.length;
const MIN_RATIO = 0.1;

const isLeaf = (node) => typeof node === 'string';

/** The panes in reading order: left to right, top to bottom. */
export function layoutPanes(tree) {
    if (!tree) return [];
    return isLeaf(tree) ? [tree] : [...layoutPanes(tree.a), ...layoutPanes(tree.b)];
}

/** How many equal shares a subtree takes along `dir`. */
function shares(node, dir) {
    return isLeaf(node) || node.dir !== dir ? 1 : shares(node.a, dir) + shares(node.b, dir);
}

/**
 * Panes in a row (or a column) get equal room: splitting one of two columns
 * gives three thirds, not a half and two quarters. A divider the user has
 * dragged (`sized`) keeps its place.
 */
function equalize(node) {
    if (isLeaf(node)) return node;
    const a = equalize(node.a);
    const b = equalize(node.b);
    if (node.sized) return { ...node, a, b };
    const sa = shares(a, node.dir);
    return { ...node, a, b, ratio: sa / (sa + shares(b, node.dir)) };
}

/** Divide `pane`, with `added` to its right ('horizontal') or under it ('vertical'). */
export function splitPaneIn(tree, pane, dir, added) {
    const walk = (node) => {
        if (isLeaf(node)) return node === pane ? { dir, ratio: 0.5, a: node, b: added } : node;
        return { ...node, a: walk(node.a), b: walk(node.b) };
    };
    return equalize(walk(tree));
}

/** Take `pane` out; its neighbour takes the room. Null when nothing is left. */
export function removePaneFrom(tree, pane) {
    const walk = (node) => {
        if (isLeaf(node)) return node === pane ? null : node;
        const a = walk(node.a);
        const b = walk(node.b);
        return a && b ? { ...node, a, b } : a || b;
    };
    const next = walk(tree);
    return next && equalize(next);
}

/** The same layout with pane `from` called `to`. */
export function renamePaneIn(tree, from, to) {
    if (isLeaf(tree)) return tree === from ? to : tree;
    return { ...tree, a: renamePaneIn(tree.a, from, to), b: renamePaneIn(tree.b, from, to) };
}

/** The pane that gets `pane`'s room (and its tabs) when it closes. */
export function neighbourOf(tree, pane) {
    if (!tree || isLeaf(tree)) return null;
    if (tree.a === pane) return layoutPanes(tree.b)[0];
    if (tree.b === pane) return layoutPanes(tree.a).pop();
    return neighbourOf(tree.a, pane) || neighbourOf(tree.b, pane);
}

/**
 * Where everything goes, in fractions (0–1) of the editor area.
 * Each divider carries `node`, whose ratio dragging it changes, and `area`,
 * the rectangle that node divides.
 */
export function layoutRects(tree) {
    const panes = {};
    const dividers = [];
    const walk = (node, x, y, w, h) => {
        if (isLeaf(node)) {
            panes[node] = { x, y, w, h };
            return;
        }
        const area = { x, y, w, h };
        if (node.dir === 'horizontal') {
            const aw = w * node.ratio;
            walk(node.a, x, y, aw, h);
            walk(node.b, x + aw, y, w - aw, h);
            dividers.push({ node, area, dir: node.dir, x: x + aw, y, length: h });
        } else {
            const ah = h * node.ratio;
            walk(node.a, x, y, w, ah);
            walk(node.b, x, y + ah, w, h - ah);
            dividers.push({ node, area, dir: node.dir, x, y: y + ah, length: w });
        }
    };
    if (tree) walk(tree, 0, 0, 1, 1);
    return { panes, dividers };
}

/** Move a divider, by hand. */
export function setRatio(node, ratio) {
    node.ratio = Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio));
    node.sized = true;
}

/**
 * A layout read back from a saved session, or null when it is not one: every
 * pane known and used once, 'left' among them, every node whole.
 */
export function validLayout(raw) {
    const seen = new Set();
    const walk = (node) => {
        if (isLeaf(node)) {
            if (!PANE_IDS.includes(node) || seen.has(node)) throw new Error('pane');
            seen.add(node);
            return node;
        }
        if (!node || (node.dir !== 'horizontal' && node.dir !== 'vertical')) throw new Error('node');
        const out = { dir: node.dir, ratio: 0.5, a: walk(node.a), b: walk(node.b) };
        if (node.sized && Number.isFinite(node.ratio)) setRatio(out, node.ratio);
        return out;
    };
    try {
        const tree = walk(raw);
        return !isLeaf(tree) && seen.has('left') ? equalize(tree) : null;
    } catch (_) {
        return null;
    }
}
