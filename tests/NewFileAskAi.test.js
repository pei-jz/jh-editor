// 新規作成の画面から AI に頼む流れ: 資料を読み、依頼し、誤りを直させて、新しいタブに渡すまで (AI は代役)
import { describe, it, expect, vi, afterEach } from 'vitest';

const asked = [];
const entry = { status: [], result: null, error: null, onAbort() {}, setStatus(s) { this.status.push(s); }, setResult(r) { this.result = r; }, setError(e) { this.error = e; } };
let replies = [];
vi.mock('../src/modules/ai/AIAgent.js', () => ({ default: { runSingleShot: async ({ prompt }) => { asked.push(prompt); const r = replies.shift(); if (r instanceof Error) throw r; return r; } } }));
vi.mock('../src/modules/ai/AgentConnection.js', () => ({ aiClientBundled: true }));
vi.mock('../src/modules/ai/JhAiActivityPanel.js', () => ({ activityPanel: { addTask: () => entry } }));
vi.mock('../src/modules/utils/AiPrefs.js', () => ({ aiEnabled: () => true }));
vi.mock('../src/modules/utils/FileSystem.js', async (orig) => ({ ...(await orig()), readFileText: async (p) => `${p} の中身` }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: async () => ['C:/w/note.md'] }));
const { NewFileModal } = await import('../src/modules/ui/NewFileModal.js');

const $ = (q) => document.querySelector(`#new-file-overlay ${q}`);
const btn = (text) => [...document.querySelectorAll('#new-file-overlay .nf-jh button')].find((b) => b.textContent === text);
const yaml = (part) => '```yaml\njhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: 手順 }\nbody:\n  - { id: s, part: section, title: 章, children: [{ id: t, part: ' + part + ', text: 本文 }] }\n```';

async function ask() {
    let picked = null;
    NewFileModal.show((ext, text) => { picked = { ext, text }; }, { initial: 'jhdoc' });
    await vi.waitFor(() => expect(btn('Have AI write it').hidden).toBe(false), { timeout: 10000 });
    btn('Choose files…').click();
    await vi.waitFor(() => expect($('.nf-jh-file')).not.toBeNull());
    const r = $('.nf-jh-request');
    r.value = 'リリースの手順';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    return () => picked;
}

describe('新規作成から AI に頼む', () => {
    afterEach(() => { asked.length = 0; entry.status = []; entry.result = entry.error = null; });
    it('画面はすぐ閉じ、書けたら新しいタブに渡す。誤りは直させる', async () => {
        replies = [yaml('txet'), yaml('text')];
        const picked = await ask();
        expect(document.getElementById('new-file-overlay')).toBeNull();
        await vi.waitFor(() => expect(picked()).not.toBeNull(), { timeout: 15000 });
        expect(asked).toHaveLength(2);
        expect(asked[0]).toContain('C:/w/note.md の中身');
        expect(asked[1]).toContain('txet');
        expect(picked().ext).toBe('jhdoc');
        expect(picked().text).toContain('part: text');
        expect(entry.result.summary).toBe('Opened in a new tab');
    }, 30000);
    it('AI が失敗したら、タブは開かず、失敗を伝える', async () => {
        replies = [new Error('接続できません')];
        const picked = await ask();
        await vi.waitFor(() => expect(entry.error).toBe('接続できません'), { timeout: 15000 });
        expect(picked()).toBeNull();
    }, 30000);
});
