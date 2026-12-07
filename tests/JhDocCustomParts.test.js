import { describe, it, expect, vi } from 'vitest';

/*
   Custom parts in the editor: the workspace's parts/<name>.part.yaml files are
   read through Tauri (read_dir / file_stats / read_file) before each build, so
   they are served here from an in-memory folder.
*/
const FILES = {
    'C:/ws/parts/decision.part.yaml': `name: decision
label: 決定事項
use: 決めたことと理由を対で示す
params:
  what: { label: 決めたこと, required: true }
  why: { label: 理由 }
template:
  - { id: box, part: card, variant: accent, title: "{{what}}", body: "{{why}}" }
`,
};
vi.mock('@tauri-apps/api/core', () => ({
    invoke: async (cmd, args) => {
        const p = String(args.path).split(String.fromCharCode(92)).join('/');
        if (cmd === 'read_dir') {
            const names = Object.keys(FILES).filter((f) => f.startsWith(p + '/')).map((f) => f.slice(p.length + 1)).filter((n) => !n.includes('/'));
            if (!names.length) throw new Error('no dir');
            return names.map((name) => ({ name, is_directory: false }));
        }
        if (cmd === 'file_stats') {
            if (!(p in FILES)) throw new Error('missing');
            return { mtime: 1, size: FILES[p].length };
        }
        if (cmd === 'read_file') return Array.from(new TextEncoder().encode(FILES[p]));
        throw new Error(`unexpected ${cmd}`);
    },
}));

const { buildDoc, partChoices, newBlockFor, applyOps } = await import('../src/modules/utils/JhDocHost.js');

const SRC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: T
body:
  - id: s1
    part: section
    title: A
    children:
      - { id: d1, part: x-decision, what: YAML に持つ, why: 同じものを直せる }
`;

describe('custom parts in the editor', () => {
    it('reads parts/ above the document and renders the custom part', async () => {
        const r = await buildDoc(SRC, 'C:/ws/docs/a.jhdoc.yaml');
        expect(r.errors).toEqual([]);
        expect(r.html).toContain('data-jh-id="d1--box" data-jh-part="card"');
        expect(r.aliases.get('d1--box|title')).toEqual({ id: 'd1', field: 'what' });
    });

    it('offers the custom part in the picker and starts it with its value names', async () => {
        const r = await buildDoc(SRC, 'C:/ws/docs/a.jhdoc.yaml');
        const { parts } = await partChoices(r.doc, 'd1', r.catalog);
        const mine = parts.find((p) => p.name === 'x-decision');
        expect(mine.use).toContain('決定事項');
        const block = await newBlockFor('x-decision', r.doc, r.catalog);
        expect(block).toEqual({ id: 'decision-1', part: 'x-decision', what: '(決めたこと)', why: '(理由)' });
        const w = await applyOps(SRC, [{ op: 'insert', parent: 's1', slot: 'children', after: 'd1', block }], 'C:/ws/docs/a.jhdoc.yaml');
        expect(w.error).toBeUndefined();
    });

    it('rewrites the value behind an edited field of the custom part', async () => {
        const w = await applyOps(SRC, [{ op: 'set', id: 'd1', field: 'what', value: 'データは YAML' }], 'C:/ws/docs/a.jhdoc.yaml');
        expect(w.text).toBe(SRC.replace('what: YAML に持つ', 'what: データは YAML'));
    });
});
