/**
 * JhDocMcpSettings.js — the "JH Doc MCP server" section of Settings > Agent.
 *
 * The installer and the portable zip carry the JH Doc MCP server in
 * jhdoc-mcp/jhdoc.exe beside the exe (scripts/build-jhdoc-mcp.mjs). Whichever
 * AI app it is registered with starts it over stdio; the editor never does,
 * and nothing else has to be installed.
 *
 * This section only SHOWS the text to register it with. It does not write
 * another app's config file: the fs plugin has no write permission here, and
 * giving it one so that a button could edit those files would cost more than
 * the paste it saves.
 */
import { invoke } from '@tauri-apps/api/core';
import { State } from '../core/Store.js';
import { t } from '../utils/I18n.js';
import { Toast } from './Toast.js';

/** The name the server is registered under (also the MCP server's own name). */
export const SERVER_KEY = 'jhdoc';

const ROOT_KEY = 'settings_jhdocMcpRoot';
const CLIENT_KEY = 'settings_jhdocMcpClient';

/**
 * Windows takes forward slashes for a program and for its arguments, and with
 * them the same path needs no escaping in JSON, in TOML or in a shell. A trailing slash goes too, except
 * on a drive root.
 */
export function slashed(path) {
    const p = String(path || '').trim().replace(/\\/g, '/');
    return /^[A-Za-z]:\/$/.test(p) ? p : p.replace(/\/+$/, '');
}

const args = (root) => ['mcp', '--root', slashed(root)];

/**
 * The apps it can be registered with: `where` says where the text goes, `text`
 * builds it.
 */
export const CLIENTS = [
    {
        id: 'claude-desktop',
        label: 'Claude Desktop',
        where: (info) => t('Add this to {file}. If mcpServers is already there, add only the jhdoc entry inside it.',
            { file: info.desktopConfig || '%APPDATA%\\Claude\\claude_desktop_config.json' }),
        text: (exe, root) => JSON.stringify({ mcpServers: { [SERVER_KEY]: { command: slashed(exe), args: args(root) } } }, null, 2),
    },
    {
        id: 'claude-code',
        label: 'Claude Code',
        where: () => t('Run this once in a terminal.'),
        text: (exe, root) => `claude mcp add ${SERVER_KEY} --scope user -- "${slashed(exe)}" mcp --root "${slashed(root)}"`,
    },
    {
        id: 'gpt',
        label: 'GPT (Codex / ChatGPT)',
        where: () => t('Add this to the end of {file}.', { file: '%USERPROFILE%\\.codex\\config.toml' }),
        // A JSON string is a valid TOML basic string.
        text: (exe, root) => `[mcp_servers.${SERVER_KEY}]\ncommand = ${JSON.stringify(slashed(exe))}\nargs = [${args(root).map((a) => JSON.stringify(a)).join(', ')}]`,
    },
];

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function copy(text) {
    try {
        await navigator.clipboard.writeText(text);
    } catch (_) {
        const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
        await writeText(text);
    }
}

/** Draws the section into `el`. */
export async function renderJhDocMcpSettings(el) {
    if (!el) return;
    const title = `<div class="settings-section-title">${t('JH Doc MCP server')}</div>`;
    el.innerHTML = `${title}<div class="settings-description">${t('Checking…')}</div>`;

    let info;
    try {
        info = await invoke('jhdoc_mcp_info');
    } catch (e) {
        el.querySelector('.settings-description').textContent = String(e);
        return;
    }

    const intro = `${title}
        <div class="settings-description">
            ${t('Lets an AI app (Claude, GPT) create and edit JH Doc documents. The app starts it when it needs it, with nothing else to install; it opens no port and reads and writes only inside the work folder.')}
        </div>`;
    if (!info.exe) {
        el.innerHTML = `${intro}<div class="settings-description">
            ${t('This build does not include the MCP server. The installer and the portable version have it in the jhdoc-mcp folder beside the exe.')}
        </div>`;
        return;
    }

    el.innerHTML = `${intro}
        <div class="settings-option">
            <label for="jhdoc-mcp-root">${t('Work folder')}</label>
            <div class="jhdoc-mcp-row">
                <input type="text" id="jhdoc-mcp-root" spellcheck="false">
                <button type="button" class="jhdoc-mcp-btn" id="jhdoc-mcp-browse">${t('Browse…')}</button>
            </div>
        </div>
        <div class="settings-option">
            <label for="jhdoc-mcp-client">${t('Register with')}</label>
            <select id="jhdoc-mcp-client">${CLIENTS.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`).join('')}</select>
        </div>
        <div class="jhdoc-mcp-config">
            <div class="jhdoc-mcp-where">
                <span id="jhdoc-mcp-where"></span>
                <span class="jhdoc-mcp-need" id="jhdoc-mcp-need">${t('Choose a work folder first.')}</span>
                <button type="button" class="jhdoc-mcp-btn" id="jhdoc-mcp-copy">${t('Copy')}</button>
            </div>
            <pre id="jhdoc-mcp-text" tabindex="0"></pre>
        </div>
        <div class="settings-description">${t('Restart the app after registering.')}</div>`;

    const root = el.querySelector('#jhdoc-mcp-root');
    const client = el.querySelector('#jhdoc-mcp-client');
    const where = el.querySelector('#jhdoc-mcp-where');
    const text = el.querySelector('#jhdoc-mcp-text');
    const copyBtn = el.querySelector('#jhdoc-mcp-copy');
    const need = el.querySelector('#jhdoc-mcp-need');

    // The folder open in the editor is the likely one. It is remembered only
    // once it is chosen here.
    const opened = State.currentDir && State.currentDir !== '.' ? State.currentDir : '';
    root.value = localStorage.getItem(ROOT_KEY) || opened;
    const saved = localStorage.getItem(CLIENT_KEY);
    if (CLIENTS.some((c) => c.id === saved)) client.value = saved;

    const sync = () => {
        const c = CLIENTS.find((x) => x.id === client.value) || CLIENTS[0];
        const dir = root.value.trim();
        where.textContent = c.where(info);
        // Without a folder the text is still shown, to say what is to be added
        // where; it is only not ready to copy.
        text.textContent = c.text(info.exe, dir || `<${t('Work folder')}>`);
        text.classList.toggle('is-empty', !dir);
        copyBtn.hidden = !dir;
        need.hidden = !!dir;
    };
    const keep = () => {
        localStorage.setItem(ROOT_KEY, root.value.trim());
        localStorage.setItem(CLIENT_KEY, client.value);
        sync();
    };
    root.addEventListener('input', keep);
    client.addEventListener('change', keep);
    sync();

    el.querySelector('#jhdoc-mcp-browse').addEventListener('click', async () => {
        const { open } = await import('@tauri-apps/plugin-dialog');
        const dir = await open({ directory: true, defaultPath: root.value.trim() || undefined });
        if (typeof dir === 'string') { root.value = dir; keep(); }
    });
    copyBtn.addEventListener('click', async () => {
        try {
            await copy(text.textContent);
            Toast.show(t('Copied'), 'success');
        } catch (e) {
            Toast.show(String(e), 'error');
        }
    });
}
