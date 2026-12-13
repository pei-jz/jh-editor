import { describe, it, expect, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const { withJhDocServer, registeredEntry, claudeCodeCommand } = await import('../src/modules/ui/JhDocMcpSettings.js');

const SERVER = 'C:\\Program Files\\J.H Editor\\jhdoc-mcp\\server.mjs';
const ROOT = 'D:\\docs';

describe('registering the JH Doc MCP server with Claude Desktop', () => {
    it('writes a fresh config when there is none', () => {
        const out = JSON.parse(withJhDocServer('', { server: SERVER, root: ROOT }));
        expect(out).toEqual({ mcpServers: { jhdoc: { command: 'node', args: [SERVER, '--root', ROOT] } } });
    });

    it('keeps every other key, and their order', () => {
        const before = JSON.stringify({
            preferences: { sidebarMode: 'chat' },
            mcpServers: { other: { command: 'x', args: [] } },
            zLast: 1,
        });
        const text = withJhDocServer(before, { server: SERVER, root: ROOT });
        const out = JSON.parse(text);
        expect(Object.keys(out)).toEqual(['preferences', 'mcpServers', 'zLast']);
        expect(Object.keys(out.mcpServers)).toEqual(['other', 'jhdoc']);
        expect(out.preferences).toEqual({ sidebarMode: 'chat' });
    });

    it('replaces an older jhdoc entry instead of adding a second one', () => {
        const before = JSON.stringify({ mcpServers: { jhdoc: { command: 'node', args: ['C:/dev/server.mjs', '--root', 'C:/old'] } } });
        const out = JSON.parse(withJhDocServer(before, { server: SERVER, root: ROOT }));
        expect(out.mcpServers.jhdoc.args).toEqual([SERVER, '--root', ROOT]);
    });

    it('refuses a file that is not a JSON object, rather than overwrite it', () => {
        expect(() => withJhDocServer('{ broken', { server: SERVER, root: ROOT })).toThrow();
        expect(() => withJhDocServer('[1, 2]', { server: SERVER, root: ROOT })).toThrow();
    });

    it('reads back what is registered', () => {
        const text = withJhDocServer('', { server: SERVER, root: ROOT });
        expect(registeredEntry(text)).toEqual({ server: SERVER, root: ROOT });
        expect(registeredEntry('{}')).toBeNull();
        expect(registeredEntry('{ broken')).toBeNull();
    });
});

describe('the Claude Code command', () => {
    it('quotes both paths, which may hold spaces', () => {
        expect(claudeCodeCommand(SERVER, ROOT))
            .toBe(`claude mcp add jhdoc --scope user -- node "${SERVER}" --root "${ROOT}"`);
    });
});
