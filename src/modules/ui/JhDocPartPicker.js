import { t } from '../utils/I18n.js';

/**
 * JhDocPartPicker.js — JH Doc View で、ブロックの後ろに足す部品を選ぶ。
 *
 * その場所に置ける部品だけを並べる (JhDocHost の partChoices)。左で分類を選び、上の欄で名前と用途を絞り込む。
 * クリックや ↑/↓ では選ぶだけ (右の見本が変わる)。足すのは Enter・ダブルクリック・「足す」のボタン。
 * ←/→ で分類を変える。Esc で閉じる。
 * 右には選んでいる部品の見本 (足したときに入る中身) を、今の文書のテーマで描いて出す。
 * 足したブロックは部品の見本のデータで始まる。
 */

const STYLE_ID = 'jhdoc-part-picker-styles';

/** 部品の分類 (並べる順)。ここにない部品は「その他」、自作部品 (x-) は「自作部品」 */
const CATEGORIES = [
    ['text', ['keypoints', 'text', 'list', 'callout', 'code', 'quote', 'math']],
    ['layout', ['columns', 'group', 'tabs', 'pages', 'more', 'card', 'compare']],
    ['numbers', ['stats', 'table', 'glossary', 'chart', 'calc']],
    ['figures', ['diagram', 'flow', 'timeline', 'swimlane', 'seq-diagram', 'er-diagram', 'layers', 'tree', 'scene', 'tour', 'image']],
    ['work', ['procedure', 'checklist', 'vars', 'decision', 'approval']],
    ['frame', ['section', 'toc', 'revision-history', 'slide', 'placeholder']],
    ['free', ['markdown', 'html', 'attachment']],
];

/** 分類の名前 (エディタの言語で。開くたびに引く) */
function categoryLabels() {
    return {
        text: t('Text and lists'), layout: t('Side by side'), numbers: t('Numbers and tables'),
        figures: t('Flows and figures'), work: t('Work'), frame: t('Document frame'),
        free: t('Free blocks'), custom: t('Custom parts'), other: t('Other'),
    };
}

/** 部品の分類の id */
export function partCategory(name) {
    if (String(name).startsWith('x-')) return 'custom';
    const c = CATEGORIES.find(([, names]) => names.includes(name));
    return c ? c[0] : 'other';
}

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
    #jhdoc-part-overlay .jp-main { display: grid; grid-template-columns: 9.5em minmax(0, 1fr) minmax(0, 1.25fr); gap: 10px; min-height: 0; }
    #jhdoc-part-overlay .jp-cats { display: flex; flex-direction: column; gap: 1px; }
    #jhdoc-part-overlay .jp-cat {
        display: flex; justify-content: space-between; gap: 6px; padding: 5px 8px; text-align: left; cursor: pointer;
        font: inherit; font-size: 12px; color: var(--text-color); background: none; border: 0; border-left: 2px solid transparent; border-radius: 0;
    }
    #jhdoc-part-overlay .jp-cat:hover { background: var(--hover-color); }
    #jhdoc-part-overlay .jp-cat.sel { border-left-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 12%, transparent); font-weight: 600; }
    #jhdoc-part-overlay .jp-cat-n { opacity: 0.55; font-size: 11px; font-weight: normal; }
    #jhdoc-part-overlay .jp-list { display: flex; flex-direction: column; gap: 2px; max-height: 56vh; overflow-y: auto; }
    #jhdoc-part-overlay .jp-group { margin: 6px 4px 2px; font-size: 10.5px; font-weight: 600; opacity: 0.6; }
    #jhdoc-part-overlay .jp-group:first-child { margin-top: 0; }
    #jhdoc-part-overlay .jp-item {
        display: flex; flex-direction: column; gap: 1px; padding: 5px 9px;
        text-align: left; cursor: pointer; font: inherit; color: var(--text-color);
        background: none; border: 1px solid transparent; border-radius: 4px;
    }
    #jhdoc-part-overlay .jp-item:hover { background: var(--hover-color); }
    #jhdoc-part-overlay .jp-item.sel { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); }
    #jhdoc-part-overlay .jp-name { font-size: 12.5px; font-weight: 600; font-family: var(--font-mono, monospace); }
    #jhdoc-part-overlay .jp-use { font-size: 11px; opacity: 0.75; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    #jhdoc-part-overlay .jp-preview { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    #jhdoc-part-overlay .jp-preview-head { font-size: 11px; opacity: 0.7; }
    #jhdoc-part-overlay .jp-frame { width: 100%; height: 300px; border: 1px solid var(--border-color); border-radius: 4px; background: #fff; }
    #jhdoc-part-overlay .jp-preview-msg { font-size: 11px; opacity: 0.7; padding: 6px 2px; }
    #jhdoc-part-overlay .jp-preview-msg:empty { display: none; }
    #jhdoc-part-overlay .jp-preview-foot { display: flex; justify-content: flex-end; gap: 8px; align-items: center; }
    #jhdoc-part-overlay .jp-add {
        padding: 6px 16px; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
        color: var(--text-on-primary, #fff); background: var(--primary-color); border: 1px solid var(--primary-color); border-radius: 4px;
    }
    #jhdoc-part-overlay .jp-add:hover { filter: brightness(1.1); }
    #jhdoc-part-overlay .jp-add:disabled { opacity: 0.5; cursor: default; }
    #jhdoc-part-overlay .jp-foot { font-size: 11px; opacity: 0.55; }
    #jhdoc-part-overlay .jp-msg { font-size: 12px; opacity: 0.75; padding: 8px 2px; }
    `;
    document.head.appendChild(style);
}

export const JhDocPartPicker = {
    /**
     * @param {{ parts: Array<{ name: string, use: string }>, onPick: (name: string) => void,
     *           preview?: (name: string) => Promise<string|null>, note?: string|null }} opts
     *   preview は部品の見本を描いた HTML (描けなければ null)。note は、どこに入るかの説明 (なければ「選んだブロックの後ろ」)
     */
    show({ parts = [], onPick, preview = null, note = null } = {}) {
        injectStyles();
        document.getElementById('jhdoc-part-overlay')?.remove();

        const overlay = document.createElement('div');
        overlay.id = 'jhdoc-part-overlay';
        overlay.className = 'tab-search-overlay';
        const box = document.createElement('div');
        box.className = 'tab-search-container';
        box.style.cssText = 'width: 900px; max-width: 96vw; align-self: flex-start; height: auto; max-height: none; display: flex; flex-direction: column; gap: 10px; padding: 16px;';

        const head = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'jp-title';
        title.textContent = t('Add a block');
        const sub = document.createElement('div');
        sub.className = 'jp-sub';
        sub.textContent = note || t('The new block goes after the selected one and starts with sample content.');
        head.append(title, sub);

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'jp-input';
        input.placeholder = t('Filter parts');

        const main = document.createElement('div');
        main.className = 'jp-main';
        const cats = document.createElement('div');
        cats.className = 'jp-cats';
        cats.setAttribute('role', 'tablist');
        const list = document.createElement('div');
        list.className = 'jp-list';
        list.setAttribute('role', 'listbox');
        const pv = document.createElement('div');
        pv.className = 'jp-preview';
        const pvHead = document.createElement('div');
        pvHead.className = 'jp-preview-head';
        const frame = document.createElement('iframe');
        frame.className = 'jp-frame';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.title = t('Preview');
        const pvMsg = document.createElement('div');
        pvMsg.className = 'jp-preview-msg';
        const pvFoot = document.createElement('div');
        pvFoot.className = 'jp-preview-foot';
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'jp-add';
        addBtn.textContent = t('Add');
        addBtn.onclick = () => pick();
        pvFoot.append(addBtn);
        pv.append(pvHead, frame, pvMsg, pvFoot);
        if (!preview) { frame.style.display = 'none'; pvHead.style.display = 'none'; }
        main.append(cats, list, pv);

        const foot = document.createElement('div');
        foot.className = 'jp-foot';
        foot.textContent = t('Click to look · ← → category · ↑ ↓ part · Enter or double-click to add · Esc cancel');

        box.append(head, input, main, foot);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        input.focus();

        // 分類: すべて + 部品のある分類だけ
        const LABELS = categoryLabels();
        const present = [['all', t('All'), parts.length]];
        for (const id of [...CATEGORIES.map((c) => c[0]), 'custom', 'other']) {
            const n = parts.filter((p) => partCategory(p.name) === id).length;
            if (n) present.push([id, LABELS[id], n]);
        }
        const labelOf = (id) => (present.find((c) => c[0] === id) || [])[1] || id;
        let cat = 'all';
        let shown = [];
        let index = 0;
        let pvSeq = 0;
        let pvTimer = 0;

        const close = () => {
            clearTimeout(pvTimer);
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
        };
        const showPreview = (p) => {
            if (!preview || !p) return;
            pvHead.textContent = `${p.name} — ${t('what is added')}`;
            clearTimeout(pvTimer);
            const seq = ++pvSeq;
            // ↑↓ で続けて動かしている間は描かない
            pvTimer = setTimeout(async () => {
                let html = null;
                try { html = await preview(p.name); } catch (_) { html = null; }
                if (seq !== pvSeq || !overlay.isConnected) return;
                pvMsg.textContent = html ? '' : t('No preview for this part.');
                frame.style.visibility = html ? 'visible' : 'hidden';
                if (html) frame.srcdoc = html;
            }, 120);
        };
        const setSel = (i) => {
            if (!shown.length) return;
            index = ((i % shown.length) + shown.length) % shown.length;
            const els = list.querySelectorAll('.jp-item');
            els.forEach((el, n) => el.classList.toggle('sel', n === index));
            const el = els[index];
            if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
            showPreview(shown[index]);
        };
        const pick = () => {
            const p = shown[index];
            if (!p) return;
            close();
            if (typeof onPick === 'function') onPick(p.name);
        };
        const fillCats = () => {
            cats.replaceChildren(...present.map(([id, label, n], k) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = `jp-cat${id === cat ? ' sel' : ''}`;
                b.setAttribute('role', 'tab');
                b.setAttribute('aria-selected', String(id === cat));
                const l = document.createElement('span');
                l.textContent = label;
                const c = document.createElement('span');
                c.className = 'jp-cat-n';
                c.textContent = String(n);
                b.append(l, c);
                b.onclick = () => { setCat(k); input.focus(); };
                return b;
            }));
        };
        const setCat = (k) => {
            const i = ((k % present.length) + present.length) % present.length;
            cat = present[i][0];
            fillCats();
            fill();
        };
        const fill = () => {
            const q = input.value.trim().toLowerCase();
            // 絞り込み中は分類をまたいで探す
            const inCat = (p) => q || cat === 'all' || partCategory(p.name) === cat;
            const order = [...CATEGORIES.map((c) => c[0]), 'custom', 'other'];
            shown = parts.filter((p) => inCat(p) && (!q || p.name.includes(q) || p.use.toLowerCase().includes(q)))
                .map((p, n) => ({ p, n }))
                .sort((a, b) => (order.indexOf(partCategory(a.p.name)) - order.indexOf(partCategory(b.p.name))) || (a.n - b.n))
                .map((x) => x.p);
            addBtn.disabled = !shown.length;
            if (!shown.length) {
                const msg = document.createElement('div');
                msg.className = 'jp-msg';
                msg.textContent = t('No part matches.');
                list.replaceChildren(msg);
                return;
            }
            const rows = [];
            let group = null;
            shown.forEach((p, n) => {
                const g = partCategory(p.name);
                if ((cat === 'all' || q) && g !== group) {
                    group = g;
                    const h = document.createElement('div');
                    h.className = 'jp-group';
                    h.textContent = labelOf(g);
                    rows.push(h);
                }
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
                item.title = p.use;
                item.append(nameEl, use);
                // クリックは選ぶだけ (見本を見る)。足すのはダブルクリック・Enter・「足す」
                item.onclick = () => { setSel(n); input.focus(); };
                item.ondblclick = () => { setSel(n); pick(); };
                rows.push(item);
            });
            list.replaceChildren(...rows);
            setSel(0);
        };

        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); pick(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setSel(index + 1); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setSel(index - 1); return; }
            // ←/→ は、絞り込みの欄が空のときだけ分類を変える (文字があるときはカーソルを動かす)
            if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !input.value) {
                e.preventDefault(); e.stopPropagation();
                setCat(present.findIndex((c) => c[0] === cat) + (e.key === 'ArrowRight' ? 1 : -1));
                return;
            }
            if (e.target !== input) e.stopPropagation();
        };
        document.addEventListener('keydown', onKey, true);
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
        input.addEventListener('input', fill);
        fillCats();
        fill();
    },
};
