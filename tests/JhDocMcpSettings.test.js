import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a) => invoke(...a) }));
const open = vi.fn();
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: (...a) => open(...a) }));

const { State } = await import('../src/modules/core/Store.js');
const { CLIENTS, slashed, renderJhDocMcpSettings } = await import('../src/modules/ui/JhDocMcpSettings.js');

const EXE = 'C:\\Program Files\\J.H Editor\\jhdoc-mcp\\jhdoc.exe';
const PLAIN = 'C:/Program Files/J.H Editor/jhdoc-mcp/jhdoc.exe';
const text = (id, root = 'D:\\my docs') => CLIENTS.find((c) => c.id === id).text(EXE, root);

describe('the text that registers the JH Doc MCP server', () => {
    it('is valid JSON for Claude Desktop', () => {
        expect(JSON.parse(text('claude-desktop'))).toEqual({
            mcpServers: { jhdoc: { command: PLAIN, args: ['mcp', '--root', 'D:/my docs'] } },
        });
    });

    it('quotes both paths for Claude Code', () => {
        expect(text('claude-code')).toBe(`claude mcp add jhdoc --scope user -- "${PLAIN}" mcp --root "D:/my docs"`);
    });

    it('is a TOML table for GPT (Codex / ChatGPT)', () => {
        expect(text('gpt')).toBe(`[mcp_servers.jhdoc]\ncommand = "${PLAIN}"\nargs = ["mcp", "--root", "D:/my docs"]`);
    });

    it('leaves no backslash, so a trailing one cannot eat the closing quote', () => {
        expect(slashed('D:\\docs\\')).toBe('D:/docs');
        expect(slashed('D:\\')).toBe('D:/');
        for (const c of CLIENTS) expect(c.text(EXE, 'D:\\docs\\')).not.toContain('\\');
    });
});

describe('the settings section', () => {
    beforeEach(() => {
        localStorage.clear();
        State.currentDir = '.';
        document.body.innerHTML = '<div id="s"></div>';
        invoke.mockResolvedValue({ exe: EXE, desktopConfig: null });
    });
    const el = () => document.getElementById('s');
    const pick = (id, value, type) => {
        const x = el().querySelector(id);
        x.value = value;
        x.dispatchEvent(new Event(type));
    };

    it('follows the folder and the app, and remembers both', async () => {
        await renderJhDocMcpSettings(el());
        expect(el().querySelector('#jhdoc-mcp-copy').hidden).toBe(true);
        pick('#jhdoc-mcp-root', 'D:\\docs', 'input');
        pick('#jhdoc-mcp-client', 'gpt', 'change');
        expect(el().querySelector('#jhdoc-mcp-text').textContent).toContain('[mcp_servers.jhdoc]');
        await renderJhDocMcpSettings(el());
        expect(el().querySelector('#jhdoc-mcp-client').value).toBe('gpt');
        expect(el().querySelector('#jhdoc-mcp-text').textContent).toContain('"D:/docs"');
    });

    it('shows what to add before a folder is chosen, but not to copy', async () => {
        await renderJhDocMcpSettings(el());
        for (const c of CLIENTS) {
            pick('#jhdoc-mcp-client', c.id, 'change');
            expect(el().querySelector('#jhdoc-mcp-text').textContent, c.id).toContain(PLAIN);
            expect(el().querySelector('#jhdoc-mcp-text').textContent, c.id).toContain('<Work folder>');
        }
        expect(el().querySelector('#jhdoc-mcp-copy').hidden).toBe(true);
        expect(el().querySelector('#jhdoc-mcp-need').hidden).toBe(false);
        pick('#jhdoc-mcp-root', 'D:\\docs', 'input');
        expect(el().querySelector('#jhdoc-mcp-copy').hidden).toBe(false);
        expect(el().querySelector('#jhdoc-mcp-need').hidden).toBe(true);
        expect(el().querySelector('#jhdoc-mcp-text').textContent).not.toContain('<');
    });

    it('starts from the folder open in the editor, without remembering it', async () => {
        State.currentDir = 'D:\\work';
        await renderJhDocMcpSettings(el());
        expect(el().querySelector('#jhdoc-mcp-text').textContent).toContain('"D:/work"');
        State.currentDir = 'D:\\other';
        await renderJhDocMcpSettings(el());
        expect(el().querySelector('#jhdoc-mcp-root').value).toBe('D:\\other');
        pick('#jhdoc-mcp-root', 'D:\\docs', 'input');
        await renderJhDocMcpSettings(el());
        expect(el().querySelector('#jhdoc-mcp-root').value).toBe('D:\\docs');
    });

    it('takes the folder picked with Browse, and keeps the old one when cancelled', async () => {
        await renderJhDocMcpSettings(el());
        const browse = async (picked) => {
            open.mockResolvedValue(picked);
            el().querySelector('#jhdoc-mcp-browse').click();
            await new Promise((r) => setTimeout(r, 0));
            return el().querySelector('#jhdoc-mcp-root').value;
        };
        expect(await browse('D:\\picked')).toBe('D:\\picked');
        expect(el().querySelector('#jhdoc-mcp-text').textContent).toContain('"D:/picked"');
        expect(await browse(null)).toBe('D:\\picked');
        expect(localStorage.getItem('settings_jhdocMcpRoot')).toBe('D:\\picked');
    });

    it('says where Claude Desktop keeps its config: the place found, or the usual one', async () => {
        const where = () => el().querySelector('#jhdoc-mcp-where').textContent;
        await renderJhDocMcpSettings(el());
        expect(where()).toContain('%APPDATA%\\Claude\\claude_desktop_config.json');
        invoke.mockResolvedValue({ exe: EXE, desktopConfig: '%LOCALAPPDATA%\\Packages\\Claude_x\\claude_desktop_config.json' });
        await renderJhDocMcpSettings(el());
        expect(where()).toContain('%LOCALAPPDATA%\\Packages\\Claude_x');
    });

    it('says so when this build has no exe, and asks for nothing else to be installed', async () => {
        await renderJhDocMcpSettings(el());
        expect(el().textContent).not.toContain('Node');
        invoke.mockResolvedValue({ exe: null, desktopConfig: null });
        await renderJhDocMcpSettings(el());
        expect(el().textContent).toContain('does not include the MCP server');
        expect(el().querySelector('#jhdoc-mcp-text')).toBe(null);
        invoke.mockRejectedValue(new Error('no backend'));
        await renderJhDocMcpSettings(el());
        expect(el().textContent).toContain('no backend');
    });

    it('never touches another app\'s files', () => {
        expect(readFileSync('src/modules/ui/JhDocMcpSettings.js', 'utf8')).not.toContain('plugin-fs');
    });
});
