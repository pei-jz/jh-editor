/**
 * TerminalBackground.js — the small panel that picks one terminal's background.
 *
 * The choice shows at once and belongs to that terminal alone. Ticking the box
 * also keeps it for terminals of the same shell opened from then on.
 */
import { t } from '../utils/I18n.js';
import {
    TERMINAL_BACKGROUNDS, normalizeBackground, setShellBackground, shellBackground,
} from '../utils/TerminalTheme.js';

let close = null;

/** @param {object} terminals The TerminalManager. @param {string} id */
export function pickBackground(terminals, id) {
    close?.();
    const session = terminals.sessions.get(id);
    if (!session) return;

    const box = document.createElement('div');
    box.className = 'terminal-bg-picker';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', t('Background color...'));

    const name = document.createElement('div');
    name.className = 'terminal-bg-name';
    name.textContent = [terminals.sessionLabel(session), terminals.sessionDetail(session)].filter(Boolean).join(' — ');

    const keep = document.createElement('input');
    keep.type = 'checkbox';
    keep.checked = !!session.background && shellBackground(session.shellId) === session.background;

    const custom = document.createElement('input');
    custom.type = 'color';
    custom.value = session.background || TERMINAL_BACKGROUNDS[0];

    const swatches = document.createElement('div');
    swatches.className = 'terminal-bg-swatches';
    const mark = () => swatches.querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.color === session.background));
    });
    const set = (color) => {
        session.background = normalizeBackground(color);
        if (keep.checked) setShellBackground(session.shellId, session.background);
        terminals.applyTheme();
        terminals.renderSessionList();
        mark();
    };
    for (const color of TERMINAL_BACKGROUNDS) {
        const b = document.createElement('button');
        b.dataset.color = color;
        b.style.background = color;
        b.title = color;
        b.setAttribute('aria-label', color);
        b.onclick = () => { custom.value = color; set(color); };
        swatches.appendChild(b);
    }
    mark();
    custom.oninput = () => set(custom.value);
    keep.onchange = () => setShellBackground(session.shellId, keep.checked ? session.background : null);

    const row = (input, text) => {
        const label = document.createElement('label');
        label.append(input, text);
        return label;
    };
    const reset = document.createElement('button');
    reset.className = 'terminal-bg-reset';
    reset.textContent = t('Match the theme');
    reset.onclick = () => set(null);

    box.append(name, swatches, row(custom, t('Another color')), reset,
        row(keep, t('Also for new {name} terminals', { name: terminals.sessionLabel(session) })));
    document.body.appendChild(box);

    // Beside the terminal's row in the list, so it does not cover the terminal's text.
    const at = document.querySelector(`.terminal-list-item[data-term-id="${id}"]`)?.getBoundingClientRect();
    const size = box.getBoundingClientRect();
    const fit = (pos, room) => Math.max(8, Math.min(pos, room - 8));
    box.style.left = `${fit((at?.left ?? window.innerWidth) - size.width - 8, window.innerWidth - size.width)}px`;
    box.style.top = `${fit(at?.top ?? 0, window.innerHeight - size.height)}px`;

    const outside = (e) => { if (!box.contains(e.target)) close(); };
    const escape = (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        close();
        terminals.term?.focus();
    };
    close = () => {
        box.remove();
        window.removeEventListener('mousedown', outside, true);
        window.removeEventListener('keydown', escape, true);
        close = null;
    };
    window.addEventListener('mousedown', outside, true);
    window.addEventListener('keydown', escape, true);
    swatches.firstChild.focus();
}
