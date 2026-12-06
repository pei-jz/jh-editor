import { t } from '../utils/I18n.js';
import { listBlueprintsFor, newDocText } from '../utils/JhDocHost.js';

/**
 * JhDocNewModal.js — ひな形 (blueprint) を選んで、新しい JH Doc を作る。
 *
 * 同梱の 8 種と、ワークスペースの blueprints/ のひな形を並べる。題を入れて Enter で、
 * placeholder 入りの骨組みを持つ Untitled.jhdoc.yaml のタブができる (保存するまでディスクには書かない)。
 * ↑/↓ でひな形を選び、Enter で作る。Esc で閉じる。
 */

const STYLE_ID = 'jhdoc-new-modal-styles';

function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
    #jhdoc-new-overlay .jn-title { font-size: 13px; font-weight: 600; }
    #jhdoc-new-overlay .jn-sub { font-size: 11px; opacity: 0.65; margin-top: 2px; }
    #jhdoc-new-overlay .jn-input {
        width: 100%; box-sizing: border-box; padding: 6px 8px; font-size: 13px;
        background: var(--bg-color); color: var(--text-color);
        border: 1px solid var(--border-color); border-radius: 4px;
    }
    #jhdoc-new-overlay .jn-list { display: flex; flex-direction: column; gap: 2px; max-height: 46vh; overflow-y: auto; }
    #jhdoc-new-overlay .jn-item {
        display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; padding: 6px 10px;
        text-align: left; cursor: pointer; font: inherit; color: var(--text-color);
        background: none; border: 1px solid transparent; border-radius: 4px;
    }
    #jhdoc-new-overlay .jn-item:hover { background: var(--hover-color); }
    #jhdoc-new-overlay .jn-item.sel { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); }
    #jhdoc-new-overlay .jn-name { font-size: 13px; font-weight: 600; }
    #jhdoc-new-overlay .jn-badge { font-size: 10px; opacity: 0.6; align-self: center; }
    #jhdoc-new-overlay .jn-use { grid-column: 1 / -1; font-size: 11px; opacity: 0.7; }
    #jhdoc-new-overlay .jn-foot { font-size: 11px; opacity: 0.55; }
    #jhdoc-new-overlay .jn-msg { font-size: 12px; opacity: 0.75; padding: 8px 2px; }
    `;
    document.head.appendChild(style);
}

export const JhDocNewModal = {
    /**
     * @param {{ workspaceDir?: string|null, onCreate: (text: string, bp: object) => void }} opts
     */
    async show({ workspaceDir = null, onCreate } = {}) {
        injectStyles();
        document.getElementById('jhdoc-new-overlay')?.remove();

        const overlay = document.createElement('div');
        overlay.id = 'jhdoc-new-overlay';
        overlay.className = 'tab-search-overlay';
        const box = document.createElement('div');
        box.className = 'tab-search-container';
        box.style.cssText = 'width: 480px; max-width: 92vw; align-self: flex-start; height: auto; max-height: none; display: flex; flex-direction: column; gap: 10px; padding: 16px;';

        const head = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'jn-title';
        title.textContent = t('New JH Doc from Blueprint');
        const sub = document.createElement('div');
        sub.className = 'jn-sub';
        sub.textContent = t('Pick a blueprint and enter the title. The skeleton has placeholders to fill in.');
        head.append(title, sub);

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'jn-input';
        input.placeholder = t('Title');
        input.maxLength = 120;

        const list = document.createElement('div');
        list.className = 'jn-list';
        list.setAttribute('role', 'listbox');
        const msg = document.createElement('div');
        msg.className = 'jn-msg';
        msg.textContent = t('Loading…');
        list.append(msg);

        const foot = document.createElement('div');
        foot.className = 'jn-foot';
        foot.textContent = t('↑ ↓ blueprint · Enter create · Esc cancel');

        box.append(head, input, list, foot);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        input.focus();

        let items = [];
        let index = 0;
        let done = false;

        const close = () => {
            done = true;
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
        };

        const setSel = (i) => {
            if (!items.length) return;
            index = ((i % items.length) + items.length) % items.length;
            list.querySelectorAll('.jn-item').forEach((el, n) => el.classList.toggle('sel', n === index));
            const el = list.querySelectorAll('.jn-item')[index];
            if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
        };

        const create = async () => {
            const bp = items[index];
            if (!bp) return;
            const name = input.value.trim();
            if (!name) { input.focus(); input.classList.add('invalid'); return; }
            try {
                const text = await newDocText(bp, { title: name });
                close();
                if (typeof onCreate === 'function') onCreate(text, bp);
            } catch (err) {
                if (window.showToast) window.showToast(String((err && err.message) || err));
            }
        };

        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); create(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setSel(index + 1); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setSel(index - 1); return; }
            // 題の入力欄の文字はそのまま。ほかのキーは後ろのエディタに漏らさない
            if (e.target !== input) e.stopPropagation();
        };
        document.addEventListener('keydown', onKey, true);
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });

        try {
            items = await listBlueprintsFor(workspaceDir);
        } catch (err) {
            msg.textContent = String((err && err.message) || err);
            return;
        }
        if (done) return;
        list.replaceChildren(...items.map((bp, n) => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'jn-item';
            item.setAttribute('role', 'option');
            const nameEl = document.createElement('span');
            nameEl.className = 'jn-name';
            nameEl.textContent = bp.label;
            const badge = document.createElement('span');
            badge.className = 'jn-badge';
            badge.textContent = `${bp.type === 'slides' ? t('Slides') : t('Document')} · ${bp.source === 'workspace' ? t('workspace') : t('built-in')}`;
            const use = document.createElement('span');
            use.className = 'jn-use';
            use.textContent = bp.use;
            item.append(nameEl, badge, use);
            item.onmouseenter = () => setSel(n);
            item.onclick = () => { setSel(n); create(); };
            return item;
        }));
        setSel(0);
    },
};
