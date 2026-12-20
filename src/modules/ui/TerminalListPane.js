/**
 * TerminalListPane.js — the room the list of terminals takes: hidden, or as
 * wide as its edge is dragged. Docked on the right, the list sits under the
 * terminal and the same edge sets its height.
 */
import { t } from '../utils/I18n.js';
import { clampListSize, setTerminalList, terminalList } from '../utils/TerminalPrefs.js';
import { iconEl } from './Icons.js';

export class TerminalListPane {
    /** @param {{ list: HTMLElement, button: HTMLElement|null, onResize: () => void }} io */
    constructor(io) {
        this.io = io;
        this.edge = document.createElement('div');
        this.edge.className = 'terminal-list-edge';
        this.edge.title = t('Drag to resize, double-click to reset');
        io.list.before(this.edge);
        this.edge.addEventListener('mousedown', (e) => this._drag(e));
        this.edge.addEventListener('dblclick', () => this.set({ [this.side]: null }));
        io.button?.addEventListener('click', () => this.toggle());
        this.apply();
    }

    get stacked() { return getComputedStyle(this.io.list.parentElement).flexDirection === 'column'; }
    get side() { return this.stacked ? 'height' : 'width'; }

    toggle() { this.set({ hidden: !terminalList().hidden }); }

    set(change) {
        setTerminalList(change);
        this.apply();
        this.io.onResize();
    }

    apply() {
        const { hidden, width, height } = terminalList();
        const { list, button } = this.io;
        list.hidden = this.edge.hidden = hidden;
        // Both are set; terminal.css uses the one for where the panel is docked.
        list.style.setProperty('--list-width', width ? `${width}px` : '');
        list.style.setProperty('--list-height', height ? `${height}px` : '');
        if (!button) return;
        const label = hidden ? t('Show the terminal list') : t('Hide the terminal list');
        button.title = label;
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-pressed', String(!hidden));
    }

    /** The button at the top of the list itself. */
    hideButton() {
        const b = document.createElement('button');
        b.className = 'terminal-list-btn is-hide';
        b.title = t('Hide the terminal list');
        b.setAttribute('aria-label', b.title);
        b.appendChild(iconEl('chevron-right', { size: 12 }));
        b.onclick = () => this.toggle();
        return b;
    }

    _drag(e) {
        if (e.button !== 0) return;
        e.preventDefault();
        const { side } = this;
        const at = (ev) => (side === 'width' ? ev.clientX : ev.clientY);
        const room = this.io.list.parentElement.getBoundingClientRect()[side];
        const size = this.io.list.getBoundingClientRect()[side];
        const from = at(e);
        document.body.style.cursor = side === 'width' ? 'col-resize' : 'row-resize';
        const move = (ev) => this.set({ [side]: clampListSize(side, size + from - at(ev), room) });
        const up = () => {
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
            document.body.style.cursor = 'default';
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
    }
}
