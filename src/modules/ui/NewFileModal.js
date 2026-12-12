// Ctrl+N: pick the type of the new file before creating it.
// Flat, keyboard-first picker: ←/→ move between the format cards, Enter
// confirms, the number keys / the type's letter jump straight to it, Esc
// cancels. For Markdown files a template list is shown as well (↑/↓ or Tab
// walk it, Enter confirms the highlighted template), and new templates can
// be registered straight from the modal. A JH Doc starts from a request to
// the AI: one of three kinds, what it should say, who reads it (JhDocAuthor.js
// picks the blueprint). Starting from an empty document stays possible.

import { MarkdownTemplates } from '../utils/MarkdownTemplates.js';
import { t } from '../utils/I18n.js';
import { showAlert } from './Dialog.js';

const TYPES = [
    {
        ext: 'txt',
        label: t('Text'),
        hint: t('Plain text'),
        key: '1',
        // Simple lined-document glyph.
        icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/></svg>',
    },
    {
        ext: 'md',
        label: t('Markdown'),
        hint: t('Headings, tables, live preview'),
        key: '2',
        // The Markdown "M▾" mark.
        icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M6 15.5v-7l3 3.5 3-3.5v7"/><path d="M16.5 8.5v5"/><path d="M14.5 11.5l2 2 2-2"/></svg>',
    },
    {
        ext: 'jhdoc',
        label: 'JH Doc',
        hint: t('Documents, procedures, slides — written by AI'),
        key: '3',
        // A page with a cover band and two blocks.
        icon: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2.5" width="16" height="19" rx="2"/><path d="M4 8h16"/><rect x="7" y="11" width="10" height="3" rx="0.5"/><line x1="7" y1="17.5" x2="14" y2="17.5"/></svg>',
    },
];

function _injectStyles() {
    if (document.getElementById('new-file-modal-styles')) return;
    const style = document.createElement('style');
    style.id = 'new-file-modal-styles';
    style.textContent = `
    #new-file-overlay .nf-title { font-size: 13px; font-weight: 600; }
    #new-file-overlay .nf-sub { font-size: 11px; opacity: 0.6; margin-top: 2px; }
    #new-file-overlay .nf-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    #new-file-overlay .nf-card {
        display: flex; flex-direction: column; align-items: flex-start; gap: 6px;
        padding: 14px 14px 12px; cursor: pointer; text-align: left;
        background: var(--bg-color-secondary, var(--bg-color));
        color: var(--text-color);
        border: 1px solid var(--border-color);
        border-radius: 6px;
        transition: background .12s ease, border-color .12s ease;
        position: relative;
    }
    #new-file-overlay .nf-card:hover { background: var(--hover-color); }
    #new-file-overlay .nf-card.sel {
        border-color: var(--primary-color);
        background: color-mix(in srgb, var(--primary-color) 10%, transparent);
    }
    #new-file-overlay .nf-ico { color: var(--primary-color); line-height: 0; }
    #new-file-overlay .nf-name { font-size: 13px; font-weight: 600; }
    #new-file-overlay .nf-ext { font-size: 11px; opacity: 0.6; font-family: var(--font-mono, monospace); }
    #new-file-overlay .nf-hint { font-size: 11px; opacity: 0.6; }
    #new-file-overlay .nf-key {
        position: absolute; top: 8px; right: 10px;
        font-size: 10px; opacity: 0.5; font-family: var(--font-mono, monospace);
        border: 1px solid currentColor; border-radius: 3px; padding: 0 4px; line-height: 1.4;
    }
    #new-file-overlay .nf-foot { font-size: 11px; opacity: 0.55; }

    /* Markdown template picker */
    #new-file-overlay .nf-tpl { display: none; flex-direction: column; gap: 6px; }
    #new-file-overlay .nf-tpl.visible { display: flex; }
    #new-file-overlay .nf-tpl-label { font-size: 11px; font-weight: 600; opacity: 0.7; }
    #new-file-overlay .nf-tpl-head { display: flex; align-items: center; gap: 6px; }
    #new-file-overlay .nf-tpl-spacer { flex: 1; }
    #new-file-overlay .nf-tpl-btn {
        padding: 4px 10px; font-size: 11px; cursor: pointer; white-space: nowrap;
        background: var(--bg-color); color: var(--text-color);
        border: 1px solid var(--border-color); border-radius: 4px;
    }
    #new-file-overlay .nf-tpl-btn:hover { background: var(--hover-color); }
    #new-file-overlay .nf-tpl-btn.nf-tpl-del { color: #d9534f; border-color: #d9534f; background: none; }
    #new-file-overlay .nf-tpl-btn.nf-tpl-del:hover { background: color-mix(in srgb, #d9534f 12%, transparent); }
    #new-file-overlay .nf-tpl-list {
        display: flex; flex-direction: column; gap: 2px;
        max-height: 180px; overflow-y: auto;
        border: 1px solid var(--border-color); border-radius: 4px;
        background: var(--bg-color-secondary, var(--bg-color));
    }
    #new-file-overlay .nf-tpl-item {
        display: flex; align-items: center; gap: 8px; text-align: left;
        padding: 5px 10px; font-size: 12px; cursor: pointer;
        background: none; color: var(--text-color);
        border: none; border-radius: 0;
    }
    #new-file-overlay .nf-tpl-item:hover { background: var(--hover-color); }
    #new-file-overlay .nf-tpl-item.sel {
        background: color-mix(in srgb, var(--primary-color) 16%, transparent);
        outline: 1px solid var(--primary-color); outline-offset: -1px;
    }
    #new-file-overlay .nf-tpl-item-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #new-file-overlay .nf-tpl-item-key {
        font-size: 10px; opacity: 0.5; font-family: var(--font-mono, monospace);
        border: 1px solid currentColor; border-radius: 3px; padding: 0 4px; line-height: 1.4;
    }
    #new-file-overlay .nf-tpl-item-badge {
        font-size: 9px; opacity: 0.6;
        border: 1px solid currentColor; border-radius: 3px; padding: 0 4px; line-height: 1.4;
    }
    #new-file-overlay .nf-tpl-preview {
        max-height: 120px; overflow: auto; margin: 0;
        padding: 8px 10px; font-size: 11px; font-family: var(--font-mono, monospace);
        background: var(--bg-color-secondary, var(--bg-color));
        border: 1px solid var(--border-color); border-radius: 4px;
        white-space: pre-wrap; opacity: 0.85;
    }
    #new-file-overlay .nf-tpl-preview:empty { display: none; }

    /* JH Doc: the request to the AI */
    #new-file-overlay .nf-jh { display: none; flex-direction: column; gap: 10px; }
    #new-file-overlay .nf-jh.visible { display: flex; }
    #new-file-overlay .nf-jh-kinds { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid var(--border-color); border-radius: 6px; overflow: hidden; }
    #new-file-overlay .nf-jh-kind { padding: 8px 10px; text-align: left; cursor: pointer; background: none; color: var(--text-color); border: 0; border-radius: 0; font: inherit; }
    #new-file-overlay .nf-jh-kind + .nf-jh-kind { border-left: 1px solid var(--border-color); }
    #new-file-overlay .nf-jh-kind:hover { background: var(--hover-color); }
    #new-file-overlay .nf-jh-kind.sel { background: color-mix(in srgb, var(--primary-color) 12%, transparent); box-shadow: inset 0 -2px 0 var(--primary-color); }
    #new-file-overlay .nf-jh-kind-name { display: block; font-size: 12.5px; font-weight: 600; }
    #new-file-overlay .nf-jh-kind-use { display: block; font-size: 11px; opacity: 0.7; }
    #new-file-overlay .nf-jh textarea, #new-file-overlay .nf-jh input[type="text"], #new-file-overlay .nf-jh select {
        width: 100%; padding: 8px 10px; font: inherit; font-size: 12.5px; line-height: 1.6; box-sizing: border-box;
        background: var(--bg-color); color: var(--text-color); border: 1px solid var(--border-color); border-radius: 4px;
    }
    #new-file-overlay .nf-jh :is(input, select) { height: 36px; padding-block: 0; }
    #new-file-overlay .nf-jh textarea { min-height: 120px; resize: vertical; }
    #new-file-overlay .nf-jh :is(textarea, input, select):focus-visible { outline: 2px solid var(--primary-color); outline-offset: -1px; }
    #new-file-overlay .nf-jh-field { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; font-weight: 600; }
    #new-file-overlay .nf-jh .nf-jh-field > :is(textarea, input, select, div) { font-weight: normal; }
    #new-file-overlay .nf-jh-row { display: grid; grid-template-columns: 1fr 200px; gap: 10px; }
    #new-file-overlay .nf-jh-files { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
    #new-file-overlay .nf-jh-file { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 2px 4px 2px 8px; border: 1px solid var(--border-color); border-radius: 4px; font-size: 11.5px; }
    #new-file-overlay .nf-jh-file button { padding: 0 4px; border: 0; background: none; color: inherit; cursor: pointer; }
    #new-file-overlay .nf-jh-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    #new-file-overlay .nf-jh-btn { padding: 6px 14px; font: inherit; font-size: 12px; cursor: pointer; background: var(--bg-color); color: var(--text-color); border: 1px solid var(--border-color); border-radius: 4px; }
    #new-file-overlay .nf-jh-btn:hover:not(:disabled) { background: var(--hover-color); }
    #new-file-overlay .nf-jh-btn:disabled { opacity: 0.5; cursor: default; }
    #new-file-overlay .nf-jh-btn.primary { background: var(--primary-color); color: var(--text-on-primary, #fff); border-color: var(--primary-color); font-weight: 600; }
    #new-file-overlay .nf-jh-btn.primary:hover:not(:disabled) { background: var(--primary-color); filter: brightness(1.1); }
    #new-file-overlay .nf-jh-btn.plain { margin-left: auto; border-color: transparent; background: none; text-decoration: underline; text-underline-offset: 3px; }
    #new-file-overlay .nf-jh-msg { font-size: 11.5px; opacity: 0.8; }
    #new-file-overlay .nf-jh-msg:empty { display: none; }

    /* Register-template inline form (rendered above the template list so a
       long list never pushes the "+ New" form out of view) */
    #new-file-overlay .nf-reg { display: none; flex-direction: column; gap: 6px; }
    #new-file-overlay .nf-reg.visible { display: flex; }
    #new-file-overlay .nf-reg input[type="text"], #new-file-overlay .nf-reg textarea {
        width: 100%; padding: 6px 8px; font-size: 12px; box-sizing: border-box;
        background: var(--bg-color); color: var(--text-color);
        border: 1px solid var(--border-color); border-radius: 4px;
        font-family: var(--font-mono, monospace);
    }
    #new-file-overlay .nf-reg textarea { min-height: 90px; resize: vertical; }
    #new-file-overlay .nf-reg-actions { display: flex; gap: 6px; justify-content: flex-end; }
    #new-file-overlay .nf-reg-actions button {
        padding: 5px 12px; font-size: 11px; cursor: pointer;
        background: var(--bg-color); color: var(--text-color);
        border: 1px solid var(--border-color); border-radius: 4px;
    }
    #new-file-overlay .nf-reg-actions button.primary {
        background: var(--primary-color); color: #fff; border-color: var(--primary-color);
    }
    #new-file-overlay .nf-reg-actions button:hover { filter: brightness(1.1); }
    `;
    document.head.appendChild(style);
}

/**
 * The JH Doc part of the modal: the kind, the request, who reads it, and what
 * to base it on. What becomes of the request is utils/JhDocAuthor.js.
 */
function buildJhDocForm({ close, onPick }) {
    const make = (tag, cls, text) => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    };
    const button = (cls, text, fn) => { const b = make('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
    const root = make('div', 'nf-jh');
    const state = { kind: 'document', all: null, files: [], busy: false, ai: false };

    const kinds = make('div', 'nf-jh-kinds');
    kinds.setAttribute('role', 'radiogroup');
    const kindBtns = [
        ['document', t('Document'), t('Design, architecture, work flow, explanation')],
        ['work', t('Procedure / checklist'), t('Used while doing the work, ticking off')],
        ['slides', t('Slides'), t('Proposal, progress report')],
    ].map(([id, name, use]) => {
        const b = button('nf-jh-kind', null, () => setKind(id));
        b.setAttribute('role', 'radio');
        b.dataset.kind = id;
        b.append(make('span', 'nf-jh-kind-name', name), make('span', 'nf-jh-kind-use', use));
        kinds.append(b);
        return b;
    });

    const field = (label, control) => { const l = make('label', 'nf-jh-field', label); l.append(control); return l; };
    const request = make('textarea', 'nf-jh-request');
    request.placeholder = t('e.g. The release procedure of jh-editor, from the build to checking the published page. Include how to go back when it fails.');
    const reader = make('input', 'nf-jh-reader');
    reader.type = 'text';
    reader.placeholder = t('e.g. A member doing it for the first time, to finish without asking');
    const shape = make('select', 'nf-jh-shape');

    const files = make('div', 'nf-jh-files');
    const renderFiles = () => {
        files.replaceChildren(...state.files.map((path) => {
            const chip = make('span', 'nf-jh-file', String(path).split(/[\\/]/).pop());
            chip.title = path;
            const x = button('', '×', () => { state.files = state.files.filter((f) => f !== path); renderFiles(); });
            x.setAttribute('aria-label', t('Remove'));
            chip.append(x);
            return chip;
        }), button('nf-jh-btn', t('Choose files…'), chooseFiles));
    };
    async function chooseFiles() {
        try {
            const { open } = await import('@tauri-apps/plugin-dialog');
            const picked = await open({ multiple: true, directory: false });
            for (const p of [].concat(picked || [])) if (!state.files.includes(p)) state.files.push(p);
        } catch (err) { msg.textContent = String((err && err.message) || err); }
        renderFiles();
    }

    const row = make('div', 'nf-jh-row');
    row.append(field(t('Who reads it, and what for (optional)'), reader), field(t('Structure'), shape));
    const filesField = make('div', 'nf-jh-field', t('Based on (optional)'));
    filesField.append(files);
    const acts = make('div', 'nf-jh-acts');
    const msg = make('div', 'nf-jh-msg');
    const askBtn = button('nf-jh-btn', t('Have AI write it'), () => ask());
    const copyBtn = button('nf-jh-btn', t('Copy the request'), () => copy());
    copyBtn.title = t('Paste it into Claude or another AI that has the jhdoc MCP');
    const blankBtn = button('nf-jh-btn plain', t('Start from an empty document'), () => blank());
    acts.append(askBtn, copyBtn, blankBtn);
    root.append(kinds, field(t('What should it say?'), request), row, filesField, acts, msg);
    renderFiles();

    const sync = () => {
        const ready = !!request.value.trim() && !state.busy;
        // Without the AI turned on, copying is the way to ask.
        const ai = state.ai;
        askBtn.hidden = !ai;
        askBtn.disabled = copyBtn.disabled = !ready;
        askBtn.classList.toggle('primary', ai);
        copyBtn.classList.toggle('primary', !ai);
    };
    request.addEventListener('input', sync);

    const renderShapes = async () => {
        const auto = make('option', null, t('Let the AI choose'));
        auto.value = '';
        if (!state.all) { shape.replaceChildren(auto); return; }
        const { blueprintsOf } = await import('../utils/JhDocAuthor.js');
        shape.replaceChildren(auto, ...blueprintsOf(state.kind, state.all).map((bp) => {
            const o = make('option', null, bp.label + (bp.source === 'workspace' ? ` · ${t('workspace')}` : ''));
            o.value = bp.id;
            o.title = bp.use || '';
            return o;
        }));
    };
    const setKind = (id) => {
        state.kind = id;
        kindBtns.forEach((b) => { const on = b.dataset.kind === id; b.classList.toggle('sel', on); b.setAttribute('aria-checked', String(on)); });
        renderShapes();
    };

    const load = async () => {
        if (state.loading) return;
        state.loading = true;
        try {
            const [{ listBlueprintsFor }, { State }, { aiEnabled }, { aiClientBundled }] = await Promise.all([import('../utils/JhDocHost.js'), import('../core/Store.js'), import('../utils/AiPrefs.js'), import('../ai/AgentConnection.js')]);
            // A build without the agent's client cannot ask at all, whatever the setting says.
            state.ai = aiEnabled() && aiClientBundled;
            state.dir = State.currentDir || null;
            sync();
            state.all = await listBlueprintsFor(state.dir);
            await renderShapes();
        } catch (err) { msg.textContent = String((err && err.message) || err); }
    };
    const chosen = () => (state.all || []).find((b) => b.id === shape.value) || null;

    const copy = async () => {
        if (copyBtn.disabled) return;
        const { copyPrompt } = await import('../utils/JhDocAuthor.js');
        const text = copyPrompt({ kind: state.kind, blueprint: chosen(), request: request.value, reader: reader.value, materials: state.files.map((path) => ({ path })), folder: state.dir });
        try {
            await navigator.clipboard.writeText(text);
            msg.textContent = t('Copied. Paste it into Claude or another AI that has the jhdoc MCP.');
        } catch (_) { msg.textContent = t('Could not copy to the clipboard.'); }
    };

    const ask = async () => {
        if (askBtn.disabled || askBtn.hidden) return;
        state.busy = true;
        sync();
        const order = { kind: state.kind, blueprint: chosen(), blueprints: state.all || [], request: request.value, reader: reader.value };
        const paths = state.files.slice();
        // Minutes, not seconds: the work goes on in the activity panel and the
        // document opens in a tab of its own, so nothing here has to wait.
        close();
        const [{ writeWithAi }, { default: AIAgent }, { activityPanel }, { readFileText }] = await Promise.all([
            import('../utils/JhDocAuthor.js'), import('../ai/AIAgent.js'), import('../ai/JhAiActivityPanel.js'), import('../utils/FileSystem.js'),
        ]);
        const entry = activityPanel.addTask(t('Write a JH Doc'));
        const stop = new AbortController();
        entry.onAbort(() => stop.abort());
        try {
            entry.setStatus(t('Reading the files…'));
            const materials = await Promise.all(paths.map(async (path) => ({ path, text: await readFileText(path) })));
            const made = await writeWithAi({ ...order, materials }, (prompt) => AIAgent.runSingleShot({
                prompt,
                systemPrompt: 'You write JH Doc documents (YAML data made of catalog parts). Follow the rules in the request exactly and answer only with the document in one yaml code block.',
                abortSignal: stop.signal,
            }), ({ tries, errors }) => entry.setStatus(tries === 1 ? t('Writing…') : t('Fixing {n} error(s)…', { n: errors || 1 })));
            if (typeof onPick === 'function') onPick('jhdoc', made.text);
            entry.setResult({ summary: made.errors.length ? t('Opened with {n} error(s) left to fix', { n: made.errors.length }) : t('Opened in a new tab'), copyText: made.text });
        } catch (err) {
            if (err && err.name === 'AbortError') return;
            entry.setError((err && err.message) || String(err));
            if (window.showToast) window.showToast(t('The AI could not write it. "Copy the request" lets you ask another AI.'));
        }
    };

    const blank = async () => {
        try {
            const [{ newDocText }, { blankBlueprint }] = await Promise.all([import('../utils/JhDocHost.js'), import('../utils/JhDocAuthor.js')]);
            const bp = chosen() || blankBlueprint(state.kind, state.all || []);
            if (!bp) return;
            const text = await newDocText(bp, { title: (chosen() && bp.label) || t('Untitled') });
            close();
            if (typeof onPick === 'function') onPick('jhdoc', text);
        } catch (err) { msg.textContent = String((err && err.message) || err); }
    };

    setKind('document');
    sync();
    return {
        root, load,
        focus: () => request.focus(),
        hasInput: () => root.classList.contains('visible') && !!(request.value.trim() || reader.value.trim() || state.files.length),
        submit: () => { if (!askBtn.hidden) ask(); else copy(); },
    };
}

export const NewFileModal = {
    /**
     * @param {(ext: string, templateContent?: string) => void} onPick
     *   Called with the chosen extension; for Markdown the selected template's
     *   content is passed as the second argument ('' when blank/none).
     * @param {{ initial?: string }} [opts] the extension to start on ('jhdoc')
     */
    show(onPick, { initial = '' } = {}) {
        _injectStyles();
        const existing = document.getElementById('new-file-overlay');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.id = 'new-file-overlay';
        overlay.className = 'tab-search-overlay';

        const box = document.createElement('div');
        box.className = 'tab-search-container';
        box.style.cssText = 'width: 640px; max-width: 94vw; align-self: flex-start; height: auto; max-height: 92vh; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding: 16px;';

        const head = document.createElement('div');
        head.innerHTML = `<div class="nf-title">${t('New File')}</div><div class="nf-sub">${t('Choose a format')}</div>`;

        const grid = document.createElement('div');
        grid.className = 'nf-grid';

        // ── Markdown template picker ──────────────────────────────────────
        // The register form sits ABOVE the list: with many templates the list
        // would otherwise push the "+ New" form out of view.
        const tplWrap = document.createElement('div');
        tplWrap.className = 'nf-tpl';
        tplWrap.innerHTML = `
            <div class="nf-reg">
                <div class="nf-tpl-label">Register Template</div>
                <input type="text" class="nf-reg-name" placeholder="Template name" maxlength="60">
                <textarea class="nf-reg-content" placeholder="# Template content (Markdown)"></textarea>
                <div class="nf-reg-actions">
                    <button type="button" class="nf-reg-cancel">Cancel</button>
                    <button type="button" class="primary nf-reg-save">Save Template</button>
                </div>
            </div>
            <div class="nf-tpl-head">
                <div class="nf-tpl-label">Template</div>
                <span class="nf-tpl-spacer"></span>
                <button type="button" class="nf-tpl-btn nf-tpl-del" title="Delete the selected template">Delete</button>
                <button type="button" class="nf-tpl-btn nf-tpl-new" title="Register a new template">+ New</button>
            </div>
            <div class="nf-tpl-list" role="listbox"></div>
            <pre class="nf-tpl-preview"></pre>
        `;
        const regWrap = tplWrap.querySelector('.nf-reg');
        const regName = regWrap.querySelector('.nf-reg-name');
        const regContent = regWrap.querySelector('.nf-reg-content');
        const tplList = tplWrap.querySelector('.nf-tpl-list');
        const tplPreview = tplWrap.querySelector('.nf-tpl-preview');
        const tplDelBtn = tplWrap.querySelector('.nf-tpl-del');
        const tplNewBtn = tplWrap.querySelector('.nf-tpl-new');

        // Keyboard-selectable template list state.
        let tplItems = [];
        let tplIndex = 0;
        const selectedTemplateId = () => (tplItems[tplIndex] ? tplItems[tplIndex].id : null);

        const updateTemplateUI = () => {
            const tpl = MarkdownTemplates.getById(selectedTemplateId());
            tplPreview.textContent = tpl ? tpl.content : '';
            // Everything except the Blank built-in can be deleted.
            tplDelBtn.style.display = (tpl && MarkdownTemplates.isDeletable(tpl.id)) ? '' : 'none';
        };

        const setTplSel = (i, { scroll = true } = {}) => {
            if (!tplItems.length) { tplIndex = 0; return; }
            tplIndex = ((i % tplItems.length) + tplItems.length) % tplItems.length;
            tplList.querySelectorAll('.nf-tpl-item').forEach((el, n) => {
                el.classList.toggle('sel', n === tplIndex);
            });
            if (scroll) {
                const selEl = tplList.querySelectorAll('.nf-tpl-item')[tplIndex];
                // jsdom (and very old engines) lack scrollIntoView — guard it.
                if (selEl && typeof selEl.scrollIntoView === 'function') {
                    selEl.scrollIntoView({ block: 'nearest' });
                }
            }
            updateTemplateUI();
        };

        const refreshTemplates = (selectId) => {
            tplItems = MarkdownTemplates.getAll();
            tplList.innerHTML = '';
            tplItems.forEach((t, n) => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'nf-tpl-item';
                item.setAttribute('role', 'option');
                item.innerHTML =
                    `<span class="nf-tpl-item-key">${n + 1}</span>` +
                    `<span class="nf-tpl-item-name"></span>` +
                    `<span class="nf-tpl-item-badge">${t.builtin ? 'built-in' : 'user'}</span>`;
                item.querySelector('.nf-tpl-item-name').textContent = t.name;
                item.onclick = () => { setTplSel(n, { scroll: false }); pick(selected); };
                item.onmouseenter = () => setTplSel(n, { scroll: false });
                tplList.appendChild(item);
            });
            const target = (selectId && tplItems.some(t => t.id === selectId))
                ? tplItems.findIndex(t => t.id === selectId)
                : 0;
            setTplSel(target, { scroll: false });
        };

        tplNewBtn.onclick = () => {
            regWrap.classList.add('visible');
            regName.value = '';
            regContent.value = '';
            regName.focus();
        };
        regWrap.querySelector('.nf-reg-cancel').onclick = () => {
            regWrap.classList.remove('visible');
        };
        regWrap.querySelector('.nf-reg-save').onclick = () => {
            try {
                const saved = MarkdownTemplates.add(regName.value, regContent.value);
                regWrap.classList.remove('visible');
                refreshTemplates(saved.id);
            } catch (err) {
                if (window.showToast) window.showToast(err.message || String(err));
                else showAlert(err.message || err, { title: 'New File', kind: 'error' });
            }
        };
        tplDelBtn.onclick = () => {
            const tpl = MarkdownTemplates.getById(selectedTemplateId());
            if (!tpl || !MarkdownTemplates.isDeletable(tpl.id)) return;
            MarkdownTemplates.remove(tpl.id);
            refreshTemplates();
        };
        // Keep typing inside the form from triggering modal-level key jumps.
        // The modal-level key handler runs on document in the CAPTURE phase, so
        // it fires before a bubble-phase stopPropagation() on this form could
        // ever run — intercept the keys in the capture phase here instead.
        const stopFormKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); regWrap.classList.remove('visible'); return; }
            e.stopPropagation();
        };
        regName.addEventListener('keydown', stopFormKey, true);
        regContent.addEventListener('keydown', stopFormKey, true);

        // ── JH Doc: ask the AI to write it ────────────────────────────────
        const jh = buildJhDocForm({ close: () => close(), onPick });
        const jhWrap = jh.root;

        let selected = 0;
        const cards = TYPES.map((t, i) => {
            const card = document.createElement('button');
            card.className = 'nf-card';
            card.type = 'button';
            card.innerHTML =
                `<span class="nf-key">${t.key}</span>` +
                `<span class="nf-ico">${t.icon}</span>` +
                `<span class="nf-name">${t.label} <span class="nf-ext">.${t.ext}</span></span>` +
                `<span class="nf-hint">${t.hint}</span>`;
            // The JH Doc card only opens its form; the buttons there create.
            card.onclick = () => (t.ext === 'jhdoc' ? (setSel(i), jh.focus()) : pick(i));
            // Passing over another card must not take the form (and what is written in it) away.
            card.onmouseenter = () => { if (!jh.hasInput()) setSel(i); };
            grid.appendChild(card);
            return card;
        });

        const foot = document.createElement('div');
        foot.className = 'nf-foot';
        foot.textContent = t('← → format · ↑ ↓ / Tab template · Enter confirm · Esc cancel');

        box.append(head, grid, tplWrap, jhWrap, foot);
        overlay.appendChild(box);
        document.body.appendChild(overlay);

        refreshTemplates();

        const setSel = (i) => {
            selected = (i + cards.length) % cards.length;
            cards.forEach((c, n) => c.classList.toggle('sel', n === selected));
            cards[selected].focus({ preventScroll: true });
            // The template picker only applies to Markdown, the blueprints to JH Doc.
            tplWrap.classList.toggle('visible', TYPES[selected].ext === 'md');
            const isJh = TYPES[selected].ext === 'jhdoc';
            jhWrap.classList.toggle('visible', isJh);
            foot.textContent = isJh ? t('Ctrl+Enter send · Esc cancel') : t('← → format · ↑ ↓ / Tab template · Enter confirm · Esc cancel');
            if (isJh) jh.load();
        };

        const close = () => {
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
        };

        const pick = (i) => {
            const type = TYPES[i];
            if (type && type.ext === 'jhdoc') {
                // The card only shows the form: there is nothing to create before it is filled in.
                setSel(i);
                jh.focus();
                return;
            }
            close();
            if (type && typeof onPick === 'function') {
                if (type.ext === 'md') {
                    const tpl = MarkdownTemplates.getById(selectedTemplateId());
                    onPick(type.ext, tpl ? tpl.content : '');
                } else {
                    onPick(type.ext);
                }
            }
        };

        const onKey = (e) => {
            // Typing inside the register form must not trigger the card
            // key-jumps (e.g. "m" would pick Markdown). Only ignore keys
            // whose target is a form field INSIDE this modal; a field of the
            // editor behind the modal (e.g. CodeMirror's hidden textarea)
            // must still be swallowed below so it never reacts while the
            // modal is open.
            const el = e.target;
            if (el && overlay.contains(el)) {
                // The JH Doc form: its buttons and fields keep their own keys.
                if (jhWrap.contains(el)) {
                    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); jh.submit(); } else e.stopPropagation();
                    return;
                }
                if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
            }
            const tplVisible = tplWrap.classList.contains('visible');
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
            if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pick(selected); return; }
            // ← / → always switch between the format cards.
            if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); setSel(selected + 1); return; }
            if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); setSel(selected - 1); return; }
            // ↑ / ↓ (and Tab) walk the template list when it is visible, so a
            // template can be chosen without the mouse; otherwise they keep
            // moving between the format cards.
            if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
                e.preventDefault(); e.stopPropagation();
                if (jhWrap.classList.contains('visible')) jh.focus();
                else if (tplVisible) setTplSel(tplIndex + 1); else setSel(selected + 1);
                return;
            }
            if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
                e.preventDefault(); e.stopPropagation();
                if (tplVisible) setTplSel(tplIndex - 1); else setSel(selected - 1);
                return;
            }
            // Number / first-letter jump (1, 2 … or t / m).
            const k = e.key.toLowerCase();
            const idx = TYPES.findIndex(t => t.key === k || t.ext[0] === k);
            if (idx >= 0) { e.preventDefault(); e.stopPropagation(); pick(idx); return; }
            // Any other key (F5, PageUp/Down, Home/End, …) must not leak
            // through to the editor/tab behind this modal either — swallow it.
            e.stopPropagation();
        };

        document.addEventListener('keydown', onKey, true);
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
        setSel(Math.max(0, TYPES.findIndex((x) => x.ext === initial)));
        if (initial === 'jhdoc') jh.focus();
    }
};
