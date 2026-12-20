/**
 * TerminalGrid.js — how the terminals of one panel are split into panes.
 *
 * A *group* is what the panel shows at one time: a single terminal, or several
 * side by side and stacked. Every terminal is in exactly one group, so picking
 * a terminal in the list brings its whole group up.
 *
 * A group is a tree: a leaf is `{ id }`, a split is `{ dir, kids, sizes }` where
 * dir is 'row' (side by side) or 'col' (stacked) and sizes are shares adding up
 * to 1. The functions return new trees and touch no DOM.
 */

/** The smallest share a divider can leave a pane. */
export const MIN_SHARE = 0.1;

const isLeaf = (node) => !node.kids;

/** Terminal ids of a tree, left to right and top to bottom. */
export function leaves(node) {
    if (!node) return [];
    return isLeaf(node) ? [node.id] : node.kids.flatMap(leaves);
}

/** Put `newId` after `id`, halving its room. 'row' is to the right, 'col' below. */
export function splitLeaf(node, id, dir, newId) {
    if (isLeaf(node)) {
        return node.id === id ? { dir, kids: [node, { id: newId }], sizes: [0.5, 0.5] } : node;
    }
    const at = node.kids.findIndex((k) => isLeaf(k) && k.id === id);
    if (at >= 0 && node.dir === dir) {
        // Same direction: a sibling, not a split inside a split, so a divider
        // moves the two panes beside it and nothing else.
        const half = node.sizes[at] / 2;
        return {
            dir,
            kids: [...node.kids.slice(0, at + 1), { id: newId }, ...node.kids.slice(at + 1)],
            sizes: [...node.sizes.slice(0, at), half, half, ...node.sizes.slice(at + 1)],
        };
    }
    return { ...node, kids: node.kids.map((k) => splitLeaf(k, id, dir, newId)) };
}

/** Take `id` out; the others share its room in proportion. Null when none is left. */
export function removeLeaf(node, id) {
    if (isLeaf(node)) return node.id === id ? null : node;
    const kept = node.kids
        .map((k, i) => ({ kid: removeLeaf(k, id), size: node.sizes[i] }))
        .filter((x) => x.kid);
    if (!kept.length) return null;
    if (kept.length === 1) return kept[0].kid;
    const total = kept.reduce((n, x) => n + x.size, 0);
    return { dir: node.dir, kids: kept.map((x) => x.kid), sizes: kept.map((x) => x.size / total) };
}

/**
 * Where everything goes, as fractions of the panel.
 * @returns {{ panes: Array<{id, x, y, w, h}>,
 *   dividers: Array<{path: number[], index: number, dir: string, x, y, length, span}> }}
 *   `path` leads to the split a divider belongs to, `index` is the pane before
 *   it, and `span` is the split's own extent along the direction it is dragged.
 */
export function layoutOf(node, box = { x: 0, y: 0, w: 1, h: 1 }, path = []) {
    if (!node) return { panes: [], dividers: [] };
    if (isLeaf(node)) return { panes: [{ id: node.id, ...box }], dividers: [] };
    const row = node.dir === 'row';
    const out = { panes: [], dividers: [] };
    let at = row ? box.x : box.y;
    node.kids.forEach((kid, i) => {
        const room = node.sizes[i] * (row ? box.w : box.h);
        if (i > 0) {
            out.dividers.push({
                path, index: i - 1, dir: node.dir,
                x: row ? at : box.x, y: row ? box.y : at,
                length: row ? box.h : box.w, span: row ? box.w : box.h,
            });
        }
        const inner = layoutOf(kid, row ? { ...box, x: at, w: room } : { ...box, y: at, h: room }, [...path, i]);
        out.panes.push(...inner.panes);
        out.dividers.push(...inner.dividers);
        at += room;
    });
    return out;
}

/** Move one divider by `delta`, a share of its split, between its two panes only. */
export function moveDivider(node, path, index, delta) {
    if (path.length) {
        const [head, ...rest] = path;
        return { ...node, kids: node.kids.map((k, i) => (i === head ? moveDivider(k, rest, index, delta) : k)) };
    }
    const both = node.sizes[index] + node.sizes[index + 1];
    const least = Math.min(MIN_SHARE, both / 2);
    const first = Math.max(least, Math.min(both - least, node.sizes[index] + delta));
    const sizes = [...node.sizes];
    sizes[index] = first;
    sizes[index + 1] = both - first;
    return { ...node, sizes };
}

/** The pane next to `id` towards 'left' | 'right' | 'up' | 'down', or null at the edge. */
export function neighborOf(node, id, towards) {
    const { panes } = layoutOf(node);
    const me = panes.find((p) => p.id === id);
    if (!me) return null;
    const across = towards === 'left' || towards === 'right';
    const forward = towards === 'right' || towards === 'down';
    const [pos, len, side, width] = across ? ['x', 'w', 'y', 'h'] : ['y', 'h', 'x', 'w'];
    const edge = forward ? me[pos] + me[len] : me[pos];
    const overlap = (p) => Math.min(me[side] + me[width], p[side] + p[width]) - Math.max(me[side], p[side]);
    const near = panes
        .filter((p) => Math.abs((forward ? p[pos] : p[pos] + p[len]) - edge) < 1e-6 && overlap(p) > 1e-6)
        .sort((a, b) => overlap(b) - overlap(a));
    return near.length ? near[0].id : null;
}

const line = (ids, dir) => (ids.length === 1
    ? { id: ids[0] }
    : { dir, kids: ids.map((id) => ({ id })), sizes: ids.map(() => 1 / ids.length) });

/** All of `ids` in one split: a single line up to three, two lines from four on. */
export function tiled(ids, wide) {
    if (ids.length <= 3) return line(ids, wide ? 'row' : 'col');
    const half = Math.ceil(ids.length / 2);
    return { dir: 'col', kids: [line(ids.slice(0, half), 'row'), line(ids.slice(half), 'row')], sizes: [0.5, 0.5] };
}

/** The groups of one panel, in the order they were opened. */
export class TerminalGroups {
    constructor() { this.list = []; }

    of(id) { return this.list.find((g) => leaves(g).includes(id)) || null; }

    /** Ids shown together with `id` (itself included). */
    shownWith(id) { return leaves(this.of(id)); }

    /** Every id, group by group: the order of the terminal list. */
    ids() { return this.list.flatMap(leaves); }

    add(id) { this.list.push({ id }); }

    replace(old, next) {
        this.list = this.list.flatMap((g) => (g !== old ? [g] : next ? [next] : []));
    }

    remove(id) {
        const group = this.of(id);
        if (group) this.replace(group, removeLeaf(group, id));
    }

    /** Show `id` (new, or from another group) beside `target`. */
    place(id, target, dir) {
        if (id === target || !this.of(target)) return false;
        this.remove(id);
        const group = this.of(target);
        this.replace(group, splitLeaf(group, target, dir, id));
        return true;
    }

    /** Put every terminal in one split, or (`together` false) each in its own group. */
    arrange(together, wide) {
        const ids = this.ids();
        this.list = together && ids.length ? [tiled(ids, wide)] : ids.map((id) => ({ id }));
    }

    /** Give a terminal the panel to itself again, keeping it running. */
    detach(id) {
        const group = this.of(id);
        if (!group || isLeaf(group)) return false;
        this.remove(id);
        this.add(id);
        return true;
    }
}
