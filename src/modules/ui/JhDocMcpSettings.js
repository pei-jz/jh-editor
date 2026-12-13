/**
 * JhDocMcpSettings.js — the "JH Doc MCP server" section of Settings > Agent.
 *
 * The installer and the portable zip carry the JH Doc MCP server in
 * jhdoc-mcp/ beside the exe (scripts/build-jhdoc-mcp.mjs). It runs on the
 * user's own Node, started by Claude over stdio; the editor never starts it.
 * This section says whether the pieces are there, and registers the server:
 *
 *   - Claude Desktop: writes the "jhdoc" entry into claude_desktop_config.json,
 *     keeping every other key and their order, after a .bak copy.
 *   - Claude Code: shows the `claude mcp add` command to run.
 *
 * The config editing is pure (withJhDocServer / registeredRoot) so it is
 * tested without a file system.
 */
import { invoke } from '@tauri-apps/api/core';
import { t } from '../utils/I18n.js';
import { Toast } from './Toast.js';

/** The key the server is registered under (also the MCP server's own name). */
export const SERVER_KEY = 'jhdoc';

/** The entry Claude Desktop runs. */
export function serverEntry(server, root) {
    return { command: 'node', args: [server, '--root', root] };
}

/**
 * The config text with the jhdoc entry set. Other servers and settings are
 * kept as they are, in their order. Throws on text that is not a JSON object,
 * rather than overwrite a file Claude Desktop would also fail to read.
 */
export function withJhDocServer(text, { server, root }) {
    const trimmed = (text || '').trim();
    const conf = trimmed ? JSON.parse(trimmed) : {};
    if (!conf || typeof conf !== 'object' || Array.isArray(conf)) throw new Error('not a JSON object');
    const servers = conf.mcpServers && typeof conf.mcpServers === 'object' && !Array.isArray(conf.mcpServers)
        ? conf.mcpServers : {};
    conf.mcpServers = { ...servers, [SERVER_KEY]: serverEntry(server, root) };
    return JSON.stringify(conf, null, 2) + '\n';
}

/**
 * What the config currently registers: { server, root } (either may be null),
 * or null when there is no jhdoc entry or the text cannot be read.
 */
export function registeredEntry(text) {
    try {
        const entry = JSON.parse(text || '{}')?.mcpServers?.[SERVER_KEY];
        if (!entry || !Array.isArray(entry.args)) return null;
        const i = entry.args.indexOf('--root');
        const server = entry.args.find((a) => /server\.mjs$/i.test(String(a))) || null;
        return { server, root: i >= 0 ? entry.args[i + 1] || null : null };
    } catch (_) {
        return null;
    }
}

/** The command for Claude Code (user scope: every project sees it). */
export function claudeCodeCommand(server, root) {
    return `claude mcp add ${SERVER_KEY} --scope user -- node "${server}" --root "${root}"`;
}

async function readIfExists(path) {
    const { exists, readTextFile } = await import('@tauri-apps/plugin-fs');
    return (await exists(path)) ? readTextFile(path) : '';
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Draws the section into `el`. Safe to call again to refresh it. */
export async function renderJhDocMcpSettings(el) {
    if (!el) return;
    el.innerHTML = `<div class="settings-section-title">${t('JH Doc MCP server')}</div>
        <div class="settings-description">${t('Checking…')}</div>`;

    let info;
    try {
        info = await invoke('jhdoc_mcp_info');
    } catch (e) {
        el.querySelector('.settings-description').textContent = String(e);
        return;
    }
    let configText = '';
    let configError = null;
    if (info.desktopConfig) {
        try { configText = await readIfExists(info.desktopConfig); } catch (e) { configError = String(e); }
    }
    const current = registeredEntry(configText);
    const root = (current && current.root) || '';

    const nodeLine = info.nodeVersion
        ? (info.nodeOk ? `Node.js ${escapeHtml(info.nodeVersion)}`
            : `${t('Node.js {version} is too old. Install Node.js 20 or later.', { version: escapeHtml(info.nodeVersion) })}`)
        : t('Node.js was not found. Install Node.js 20 or later.');
    const desktopLine = !info.desktopConfig
        ? t('Claude Desktop was not found.')
        : current
            ? (current.server && info.server && current.server.toLowerCase() !== info.server.toLowerCase()
                ? t('Registered in Claude Desktop, but for a server in another place. Register again to use this one.')
                : t('Registered in Claude Desktop.'))
            : t('Not registered in Claude Desktop.');

    el.innerHTML = `
        <div class="settings-section-title">${t('JH Doc MCP server')}</div>
        <div class="settings-description" style="margin-bottom:12px;">
            ${t('Lets Claude create and edit JH Doc documents. Claude starts it with your own Node.js when it needs it; it opens no port and reads and writes only inside the work folder.')}
        </div>
        ${info.server ? `
        <div class="settings-description jhdoc-mcp-status" style="margin-bottom:12px; line-height:1.8;">
            <div>${t('Server')}: <code>${escapeHtml(info.server)}</code></div>
            <div>${nodeLine}</div>
            <div>${desktopLine}</div>
        </div>
        <div class="settings-option">
            <label for="jhdoc-mcp-root">${t('Work folder')}</label>
            <div style="display:flex; gap:6px; align-items:center;">
                <input type="text" id="jhdoc-mcp-root" style="width:300px !important;" value="${escapeHtml(root)}">
                <button type="button" class="secondary-btn" id="jhdoc-mcp-browse">${t('Browse…')}</button>
            </div>
        </div>
        <div class="settings-description" style="margin-bottom:12px;">
            ${t('Documents Claude makes go here, and it can open only the .jhdoc files inside it.')}
        </div>
        ${info.desktopConfig ? `
        <div class="settings-option">
            <label>Claude Desktop</label>
            <button type="button" class="primary-btn" id="jhdoc-mcp-register">${t('Register with Claude Desktop')}</button>
        </div>` : ''}
        <div class="settings-option" style="align-items:flex-start;">
            <label>Claude Code</label>
            <div style="display:flex; gap:6px; align-items:center;">
                <input type="text" id="jhdoc-mcp-code-cmd" readonly style="width:300px !important; font-family:var(--font-mono, monospace);">
                <button type="button" class="secondary-btn" id="jhdoc-mcp-copy">${t('Copy')}</button>
            </div>
        </div>
        <div class="settings-description" style="margin-bottom:20px;">
            ${t('Run this once in a terminal. Restart Claude Desktop or Claude Code after registering.')}
        </div>` : `
        <div class="settings-description" style="margin-bottom:20px;">
            ${t('This build does not include the MCP server. The installer and the portable version have it in the jhdoc-mcp folder beside the exe.')}
        </div>`}
    `;
    if (!info.server) return;

    const rootInput = el.querySelector('#jhdoc-mcp-root');
    const cmdInput = el.querySelector('#jhdoc-mcp-code-cmd');
    const syncCommand = () => {
        const r = rootInput.value.trim();
        cmdInput.value = r ? claudeCodeCommand(info.server, r) : t('Choose a work folder first.');
    };
    syncCommand();
    rootInput.addEventListener('input', syncCommand);

    el.querySelector('#jhdoc-mcp-browse').addEventListener('click', async () => {
        const { open } = await import('@tauri-apps/plugin-dialog');
        const dir = await open({ directory: true, defaultPath: rootInput.value.trim() || undefined });
        if (typeof dir === 'string') { rootInput.value = dir; syncCommand(); }
    });

    el.querySelector('#jhdoc-mcp-copy').addEventListener('click', async () => {
        if (!rootInput.value.trim()) { Toast.show(t('Choose a work folder first.'), 'warning'); return; }
        try {
            await navigator.clipboard.writeText(cmdInput.value);
        } catch (_) {
            const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
            await writeText(cmdInput.value);
        }
        Toast.show(t('Copied'), 'success');
    });

    el.querySelector('#jhdoc-mcp-register')?.addEventListener('click', async () => {
        const r = rootInput.value.trim();
        if (!r) { Toast.show(t('Choose a work folder first.'), 'warning'); return; }
        const fs = await import('@tauri-apps/plugin-fs');
        if (!(await fs.exists(r))) { Toast.show(t('The work folder does not exist.'), 'warning'); return; }
        if (configError) { Toast.show(configError, 'error'); return; }
        let next;
        try {
            next = withJhDocServer(configText, { server: info.server, root: r });
        } catch (_) {
            Toast.show(t('The Claude Desktop config file could not be read as JSON, so it was left as it is.'), 'error');
            return;
        }
        try {
            const path = info.desktopConfig;
            const dir = path.replace(/[\\/][^\\/]+$/, '');
            if (!(await fs.exists(dir))) await fs.mkdir(dir, { recursive: true });
            if (configText) await fs.writeTextFile(`${path}.bak`, configText);
            await fs.writeTextFile(path, next);
            Toast.show(t('Registered. Restart Claude Desktop to use it.'), 'success');
            renderJhDocMcpSettings(el);
        } catch (e) {
            Toast.show(String(e), 'error');
        }
    });
}
