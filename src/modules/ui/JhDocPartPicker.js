import { t } from '../utils/I18n.js';

/**
 * JhDocPartPicker.js — JH Doc View で、ブロックの後ろに足す部品を選ぶ。
 *
 * その場所に置ける部品だけを並べる (JhDocHost の partChoices)。上の欄で名前と用途を絞り込み、
 * ↑/↓ で選んで Enter で足す。Esc で閉じる。足したブロックは部品の見本のデータで始まる。
 */

const STYLE_ID = 'jhdoc-part-picker-styles';

function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
    #jhdoc-part-overlay .jp-title { font-size: 13px; font-weight: 600; }
    #jhdoc-part-overlay .jp-sub { font-size: 11px; opacity: 0.65; margin-top: 2px; }
    #jhdoc-part-overlay .jp-input {
        width: 100%; box-sizing: border-box; padding: 6px 8px; font-size: 13px;
        background: var(--bg-color); color: var(--text-color);
        border: 1px solid var(--border-color); border-radius: 4px;
    }
    #jhdoc-part-overlay .jp-list { display: flex; flex-direction: column; gap: 2px; max-height: 52vh; overflow-y: auto; }
    #jhdoc-part-overlay .jp-item {
        display: grid; grid-template-columns: 9em 1fr; gap: 8px; padding: 5px 10px; align-items: baseline;
        text-align: left; cursor: pointer; font: inherit; color: var(--text-color);
        background: none; border: 1px solid transparent; border-radius: 4px;
    }
    #jhdoc-part-overlay .jp-item:hover { background: var(--hover-color); }
    #jhdoc-part-overlay .jp-item.sel { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); }
    #jhdoc-part-overlay .jp-name { font-size: 13px; font-weight: 600; font-family: var(--font-mono, monospace); }
    #jhdoc-part-overlay .jp-use { font-size: 11px; opacity: 0.75; }
    #jhdoc-part-overlay .jp-foot { font-size: 11px; opacity: 0.55; }
    #jhdoc-part-overlay .jp-msg { font-size: 12px; opacity: 0.75; padding: 8px 2px; }
    `;
    document.head.appendChild(style);
}

export const JhDocPartPicker = {
    /**
     * @param {{ parts: Array<{ name: string, use: string }>, onPick: (name: string) => void }} opts
     */
    show({ parts = [], onPick } = {}) {
        injectStyles();
        document.getElementById('jhdoc-part-overlay')?.remove();

        const overlay = document.createElement('div');
        overlay.id = 'jhdoc-part-overlay';
        overlay.className = 'tab-search-overlay';
        const box = document.createElement('div');
        box.className = 'tab-search-container';
        box.style.cssText = 'width: 520px; max-width: 92vw; align-self: flex-start; height: auto; max-height: none; display: flex; flex-direction: column; gap: 10px; padding: 16px;';

        const head = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'jp-title';
        title.textContent = t('Add a block');
        const sub = document.createElement('div');
        sub.className = 'jp-sub';
        sub.textContent = t('The new block goes after the selected one and starts with sample content.');
        head.append(title, sub);

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'jp-input';
        input.placeholder = t('Filter parts');

        const list = document.createElement('div');
        list.className = 'jp-list';
        list.setAttribute('role', 'listbox');

        const foot = document.createElement('div');
        foot.className = 'jp-foot';
        foot.textContent = t('↑ ↓ part · Enter add · Esc cancel');

        box.append(head, input, list, foot);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        input.focus();

        let shown = [];
        let index = 0;

        const close = () => {
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
        };
        const setSel = (i) => {
            if (!shown.length) return;
            index = ((i % shown.length) + shown.length) % shown.length;
            const els = list.querySelectorAll('.jp-item');
            els.forEach((el, n) => el.classList.toggle('sel', n === index));
            const el = els[index];
            if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
        };
        const pick = () => {
            const p = shown[index];
            if (!p) return;
            close();
            if (typeof onPick === 'function') onPick(p.name);
        };
        const fill = () => {
            const q = input.value.trim().toLowerCase();
            shown = q ? parts.filter((p) => p.name.includes(q) || p.use.toLowerCase().includes(q)) : parts.slice();
            if (!shown.length) {
                const msg = document.createElement('div');
                msg.className = 'jp-msg';
                msg.textContent = t('No part matches.');
                list.replaceChildren(msg);
                return;
            }
            list.replaceChildren(...shown.map((p, n) => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'jp-item';
                item.setAttribute('role', 'option');
                const nameEl = document.createElement('span');
                nameEl.className = 'jp-name';
                nameEl.textContent = p.name;
                const use = document.createElement('span');
                use.className = 'jp-use';
                use.textContent = p.use;
                item.append(nameEl, use);
                item.onmouseenter = () => setSel(n);
                item.onclick = () => { setSel(n); pick(); };
                return item;
            }));
            setSel(0);
        };

        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); pick(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setSel(index + 1); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setSel(index - 1); return; }
            if (e.target !== input) e.stopPropagation();
        };
        document.addEventListener('keydown', onKey, true);
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
        input.addEventListener('input', fill);
        fill();
    },
};
