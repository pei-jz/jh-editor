/**
 * TerminalPanes.js — draws the panes of the terminal panel and their dividers.
 *
 * The terminals' own elements never move: they stay children of the container
 * and only get a new place in it, so a split cannot disturb what a shell is
 * writing. Which terminal goes where is decided in utils/TerminalGrid.js.
 */
import { t } from '../utils/I18n.js';
import { iconEl } from './Icons.js';
import { pickBackground } from './TerminalBackground.js';
import { TerminalGroups, layoutOf, leaves, moveDivider, neighborOf } from '../utils/TerminalGrid.js';

const percent = (n) => `${(n * 100).toFixed(4)}%`;

export class TerminalPanes {
    /** @param {{ container: () => HTMLElement, hostOf: (id: string) => HTMLElement|null, onResize: () => void }} io */
    constructor(io) {
        this.io = io;
        this.groups = new TerminalGroups();
        this.dividers = [];
    }

    /** Show the group of `activeId` and hide every other terminal. */
    draw(activeId) {
        const group = this.groups.of(activeId);
        const { panes, dividers } = layoutOf(group);
        const shown = new Map(panes.map((p) => [p.id, p]));
        for (const id of this.groups.ids()) {
            const host = this.io.hostOf(id);
            if (!host) continue;
            const p = shown.get(id);
            host.style.display = p ? 'block' : 'none';
            host.classList.toggle('in-split', panes.length > 1);
            host.classList.toggle('is-active', id === activeId);
            if (!p) continue;
            for (const key of ['x', 'y', 'w', 'h']) host.style.setProperty(`--pane-${key}`, percent(p[key]));
        }
        this._drawDividers(dividers, activeId);
    }

    _drawDividers(list, activeId) {
        for (const el of this.dividers) el.remove();
        this.dividers = list.map((d) => {
            const row = d.dir === 'row';
            const el = document.createElement('div');
            el.className = `terminal-divider ${row ? 'is-row' : 'is-col'}`;
            el.style.left = percent(d.x);
            el.style.top = percent(d.y);
            el.style[row ? 'height' : 'width'] = percent(d.length);
            el.addEventListener('mousedown', (e) => this._drag(e, d, activeId));
            this.io.container().appendChild(el);
            return el;
        });
    }

    _drag(e, d, activeId) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const box = this.io.container().getBoundingClientRect();
        const row = d.dir === 'row';
        const span = (row ? box.width : box.height) * d.span;
        const from = row ? e.clientX : e.clientY;
        const before = this.groups.of(activeId);
        let now = before;
        document.body.style.cursor = row ? 'col-resize' : 'row-resize';
        const move = (ev) => {
            // A shell that exits mid-drag changes the group: let go of it.
            if (this.groups.of(activeId) !== now) { up(); return; }
            const next = moveDivider(before, d.path, d.index, ((row ? ev.clientX : ev.clientY) - from) / span);
            this.groups.replace(now, next);
            now = next;
            this.draw(activeId);
            this.io.onResize();
        };
        const up = () => {
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
            document.body.style.cursor = 'default';
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
    }

    /** Where a terminal stands in its group: null when it is alone there. */
    markOf(id) {
        const all = leaves(this.groups.of(id));
        if (all.length < 2) return null;
        return id === all[0] ? 'first' : id === all[all.length - 1] ? 'last' : 'middle';
    }
}

// ---- Commands. `terminals` is the TerminalManager. ----

/** The split commands, as menu items for the header button and the panes. */
export function splitMenu(terminals) {
    const { groups } = terminals.panes;
    const shown = groups.shownWith(terminals.activeId).length;
    const items = [];
    // First, because with several open this is what the button is pressed for.
    if (shown < groups.ids().length) {
        items.push({ icon: 'split', label: t('Show all open terminals together'), action: () => terminals.showAll() }, { type: 'separator' });
    }
    items.push(
        { icon: 'layout-columns', label: t('Split to the right'), hint: 'Alt+Shift++', action: () => terminals.splitActive('row') },
        { icon: 'layout-rows', label: t('Split downward'), hint: 'Alt+Shift+-', action: () => terminals.splitActive('col') },
    );
    if (terminals.panes.markOf(terminals.activeId)) {
        items.push({ icon: 'terminal', label: t('Take out of the split'), action: () => terminals.unsplit(terminals.activeId) });
    }
    if (shown > 2) items.push({ icon: 'terminal', label: t('Show one at a time'), action: () => terminals.showAll(false) });
    return items;
}

/** Right-click on a terminal in the list. */
export function listMenu(terminals, id) {
    const shown = terminals.panes.groups.shownWith(terminals.activeId);
    const items = shown.includes(id) ? [] : [
        { icon: 'layout-columns', label: t('Show to the right of the current one'), action: () => terminals.showBeside(id, 'row') },
        { icon: 'layout-rows', label: t('Show under the current one'), action: () => terminals.showBeside(id, 'col') },
    ];
    if (terminals.panes.markOf(id)) {
        items.push({ icon: 'terminal', label: t('Take out of the split'), action: () => terminals.unsplit(id) });
    }
    items.push({ icon: 'palette', label: t('Background color...'), action: () => pickBackground(terminals, id) });
    items.push({ icon: 'close', label: t('Close this terminal'), action: () => terminals.closeSession(id) });
    return items;
}

/** The buttons of a list row: its background, and showing it beside the current one. */
export function rowButtons(terminals, session) {
    const button = (cls, label, action) => {
        const b = document.createElement('button');
        b.className = `terminal-list-btn ${cls}`;
        b.title = label;
        b.setAttribute('aria-label', label);
        b.onclick = (e) => { e.stopPropagation(); action(); };
        return b;
    };
    const color = button('is-color', t('Background color...'), () => pickBackground(terminals, session.id));
    color.classList.toggle('is-set', !!session.background);
    if (session.background) color.style.setProperty('--swatch', session.background);
    if (terminals.panes.groups.shownWith(terminals.activeId).includes(session.id)) return [color];
    const beside = button('is-beside', t('Show beside the current one'), () => terminals.showBeside(session.id));
    beside.appendChild(iconEl('layout-columns', { size: 12 }));
    return [beside, color];
}

/**
 * Alt+Shift+Plus / Minus split, Ctrl+Alt+arrows move between the panes.
 * Alone in the panel, the arrows stay the shell's.
 */
export function splitKey(terminals, e) {
    if (e.altKey && e.shiftKey && !e.ctrlKey) {
        if (e.key === '+' || e.code === 'Equal') { terminals.splitActive('row'); return true; }
        if (e.code === 'Minus') { terminals.splitActive('col'); return true; }
    }
    const arrow = /^Arrow(Left|Right|Up|Down)$/.exec(e.key);
    if (!arrow || !e.ctrlKey || !e.altKey || e.shiftKey || !terminals.panes.markOf(terminals.activeId)) return false;
    const next = neighborOf(terminals.panes.groups.of(terminals.activeId), terminals.activeId, arrow[1].toLowerCase());
    if (next) terminals.activateSession(next);
    return true;
}
