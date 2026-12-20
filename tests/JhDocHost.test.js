import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { loadCatalog } from '../packages/jhdoc/src/catalog.js';
import { render as nodeRender, validate as nodeValidate } from '../packages/jhdoc/src/index.js';
import { catalogDeck, catalogDocument, FIXTURES } from '../packages/jhdoc/test/catalog-deck.js';
import * as web from '../packages/jhdoc/src/web.js';
import { files, modules } from 'virtual:jhdoc-bundle';
import * as validators from 'virtual:jhdoc-validators';
import {
    isJhDocFile, blockRanges, pointerRange, problemRange, minimalChange, fieldValue, findBlock,
    ancestorDirs, bytesToBase64, buildDoc, applyOps, blockSlots, moveOp, partChoices, newBlockFor,
} from '../src/modules/utils/JhDocHost.js';
import { withBridge, BRIDGE_TAG } from '../src/modules/utils/JhDocBridge.js';
import { viewSwitchTarget, isJhDocName, currentViewLabel } from '../src/modules/utils/ViewSwitch.js';

/*
   JH Doc View draws documents with the engine's browser build: package files
   and schema validators are embedded at build time (packages/jhdoc/vite-plugin.js)
   instead of being read from disk and compiled with eval. Whatever the editor
   shows has to be the same HTML the CLI and the MCP server write, so the two
   builds are rendered side by side here.
*/

const SAMPLE = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 試し
  status: draft
  version: "0.1"
theme:
  base: default
body:
  - id: intro
    part: section
    title: はじめに
    children:
      - id: intro-text
        part: text
        text: "**太字** と本文"
      - id: steps
        part: list
        items:
          - text: 一つ目
          - text: 二つ目
`;

describe('engine in the editor (web build)', () => {
    let nodeCatalog;
    beforeAll(async () => { nodeCatalog = await loadCatalog(); });

    function webCatalog() {
        const store = web.createFileStore();
        store.putBase64(path.join(FIXTURES, 'sample-screen.png'), fs.readFileSync(path.join(FIXTURES, 'sample-screen.png')).toString('base64'));
        return web.createWebCatalog({ files, modules, validators, store });
    }

    for (const [name, make] of [['slides', catalogDeck], ['document', catalogDocument]]) {
        it(`renders the catalog ${name} byte for byte like Node`, async () => {
            const doc = make(nodeCatalog);
            await loadCatalog(); // back to the Node environment
            const expected = nodeRender(doc, nodeCatalog, { baseDir: FIXTURES }).html;
            const catalog = webCatalog();
            const actual = web.render(doc, catalog, { baseDir: FIXTURES }).html;
            expect(actual.length).toBeGreaterThan(10000);
            expect(actual === expected).toBe(true);
        });
    }

    it('reports the same validation errors as Node (precompiled validators)', async () => {
        const bad = web.parseSource(SAMPLE.replace('part: list', 'part: list\n        extra: 1').replace('version: "0.1"', 'version: 1'));
        await loadCatalog();
        const expected = nodeValidate(bad, nodeCatalog).errors;
        const actual = web.validate(bad, webCatalog()).errors;
        expect(expected.length).toBeGreaterThan(0);
        expect(actual).toEqual(expected);
    });

    it('patches the source in place with the web build', () => {
        const catalog = webCatalog();
        const { text } = web.patchSource(SAMPLE, [{ op: 'set', id: 'steps', field: 'items.1.text', value: '二つ目を直した' }], catalog);
        expect(text).toBe(SAMPLE.replace('- text: 二つ目', '- text: 二つ目を直した'));
    });

    it('lists the built-in blueprints from the embedded files', () => {
        webCatalog();
        const { blueprints, errors } = web.listBlueprints();
        expect(errors).toEqual([]);
        expect(blueprints.map((b) => b.id)).toContain('design-doc');
    });
});

describe('JhDocHost', () => {
    it('knows a JH Doc by its name', () => {
        expect(isJhDocFile({ path: 'C:/a/b.jhdoc' })).toBe(true);
        expect(isJhDocFile({ path: 'C:/a/b.jhdoc.yaml' })).toBe(true); // 前の名前
        expect(isJhDocFile({ path: 'C:/a/jhdoc' })).toBe(false);
        expect(isJhDocFile({ name: 'x.JHDOC.yml' })).toBe(true);
        expect(isJhDocFile({ path: 'C:/a/b.yaml' })).toBe(false);
        expect(isJhDocName({ path: 'd.jhdoc.json' })).toBe(true);
    });

    it('builds a document without touching the disk', async () => {
        const r = await buildDoc(SAMPLE, null);
        expect(r.errors).toEqual([]);
        expect(r.html).toContain('data-jh-id="intro-text"');
        expect(r.html).toContain('<strong>太字</strong>');
    });

    it('returns errors instead of HTML for a broken document', async () => {
        const r = await buildDoc(SAMPLE.replace('part: text', 'part: nothing-like-this'), null);
        expect(r.html).toBe(null);
        expect(r.errors.some((e) => e.id === 'intro-text')).toBe(true);
        const y = await buildDoc('body: [', null);
        expect(y.errors[0].code).toBe('syntax');
    });

    it('finds each block in the source', () => {
        const ranges = blockRanges(SAMPLE);
        const r = ranges.get('steps');
        expect(SAMPLE.slice(r.from, r.from + 9)).toBe('id: steps');
        expect(ranges.has('intro')).toBe(true);
        expect(blockRanges('not: [valid').size).toBe(0);
    });

    it('places a problem on its block, its path or its line', () => {
        const byId = problemRange(SAMPLE, { id: 'intro-text', message: 'x' });
        expect(SAMPLE.slice(byId.from, byId.to)).toBe('id: intro-text');
        const byPath = pointerRange(SAMPLE, '/meta/version');
        expect(SAMPLE.slice(byPath.from, byPath.to)).toBe('version: "0.1"');
        const byLine = problemRange(SAMPLE, { line: 3, message: 'x' });
        expect(SAMPLE.slice(byLine.from, byLine.to)).toBe('catalog: 1');
    });

    it('turns a rewrite into the smallest change', () => {
        expect(minimalChange('abcdef', 'abXYef')).toEqual({ from: 2, to: 4, insert: 'XY' });
        expect(minimalChange('same', 'same')).toBe(null);
        expect(minimalChange('aa', 'aaa')).toEqual({ from: 2, to: 2, insert: 'a' });
    });

    it('reads a field of a block by its dotted path', () => {
        const doc = web.parseSource(SAMPLE);
        const block = findBlock(doc, 'steps');
        expect(fieldValue(block, 'items.1.text')).toBe('二つ目');
        expect(fieldValue(findBlock(doc, 'intro-text'), 'text')).toBe('**太字** と本文');
        expect(findBlock(doc, 'missing')).toBe(null);
    });

    it('walks up from the document folder to look for themes', () => {
        expect(ancestorDirs('C:\\work\\docs\\a.jhdoc.yaml')).toEqual(['C:/work/docs', 'C:/work', 'C:']);
        expect(ancestorDirs('/home/u/a.jhdoc.yaml')).toEqual(['/home/u', '/home']);
    });

    it('encodes bytes as base64', () => {
        expect(bytesToBase64(new Uint8Array([104, 105]))).toBe('aGk=');
    });
});

describe('JhDocBridge', () => {
    it('adds the bridge before </body> only', () => {
        const out = withBridge('<html><body><p>x</p></body></html>');
        expect(out.indexOf(BRIDGE_TAG)).toBeLessThan(out.indexOf('</body>'));
        expect(out.startsWith('<html><body><p>x</p>')).toBe(true);
    });
});

describe('view switch for JH Doc', () => {
    it('offers the document from the text and leaves the way back to the view', () => {
        expect(viewSwitchTarget({ path: 'a.jhdoc.yaml', viewMode: 'text' })).toEqual({ to: 'jhdoc', label: 'JH Doc View' });
        expect(viewSwitchTarget({ path: 'a.jhdoc.yaml', viewMode: 'jhdoc' })).toBe(null);
        // a .jhdoc.json is a JH Doc, not a JSON tree
        expect(viewSwitchTarget({ path: 'a.jhdoc.json', viewMode: 'text' }).to).toBe('jhdoc');
        expect(currentViewLabel({ path: 'a.jhdoc.yaml', viewMode: 'jhdoc' })).toBe('JH Doc View');
    });
});

describe('problem placement for part errors', () => {
    it('points an unknown part at its part: line', () => {
        const src = SAMPLE.replace('part: list', 'part: lisst');
        const r = problemRange(src, { code: 'unknown-part', id: 'steps', message: 'x' });
        expect(src.slice(r.from, r.to)).toBe('part: lisst');
    });
});

describe('builds that overlap', () => {
    it('run one after another, so one cannot empty the other\'s files', async () => {
        const order = [];
        const a = buildDoc(SAMPLE, null).then(() => order.push('a'));
        const b = buildDoc(SAMPLE.replace('試し', '試し 2'), null).then(() => order.push('b'));
        await Promise.all([a, b]);
        expect(order).toEqual(['a', 'b']);
    });
});

/*
   Block handles in Edit text mode: move up / down inside the same parent, add a
   part after a block (only parts allowed there), and start the new block from the
   part's sample with ids that do not collide with the document's.
*/
describe('block handles', () => {
    let catalog;
    beforeAll(async () => { catalog = await loadCatalog(); });
    const DOC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: T
body:
  - id: s1
    part: section
    title: A
    children:
      - { id: t1, part: text, text: one }
      - { id: t2, part: text, text: two }
  - id: s2
    part: section
    title: B
    children:
      - { id: t3, part: text, text: three }
`;

    it('moves a block within its parent and stops at the ends', () => {
        const doc = web.parseSource(DOC);
        const slots = blockSlots(catalog);
        expect(moveOp(doc, 't2', -1, slots)).toEqual({ op: 'move', id: 't2', parent: 's1', slot: 'children', before: 't1' });
        expect(moveOp(doc, 't1', 1, slots)).toEqual({ op: 'move', id: 't1', parent: 's1', slot: 'children', after: 't2' });
        expect(moveOp(doc, 's1', 1, slots)).toEqual({ op: 'move', id: 's1', after: 's2' });
        expect(moveOp(doc, 't1', -1, slots)).toBeNull();
        expect(moveOp(doc, 't3', 1, slots)).toBeNull();
    });

    it('offers only the parts that fit the place', async () => {
        const doc = web.parseSource(DOC);
        const inSection = (await partChoices(doc, 't1')).parts.map((p) => p.name);
        expect(inSection).toContain('card');
        expect(inSection).toContain('section');
        expect(inSection).not.toContain('slide');
        const slides = web.parseSource(['jhdoc: 1', 'type: slides', 'catalog: 1', 'meta: { title: T }', 'body:', '  - { id: c, part: slide, layout: title, title: T }', ''].join(String.fromCharCode(10)));
        // a slide takes another slide after it, and every other part inside it
        const onSlide = (await partChoices(slides, 'c')).parts;
        expect(onSlide.filter((p) => !p.into).map((p) => p.name)).toEqual(['slide']);
        expect(onSlide.filter((p) => p.into).map((p) => p.name)).toEqual(expect.arrayContaining(['text', 'card', 'chart', 'columns']));
        expect(onSlide.some((p) => p.name === 'section' || p.name === 'toc')).toBe(false);
    });

    it('adds a slide with a body to write in, not another cover', async () => {
        const slides = web.parseSource(['jhdoc: 1', 'type: slides', 'catalog: 1', 'meta: { title: T }', 'body:', '  - { id: c, part: slide, layout: title, title: T }', ''].join(String.fromCharCode(10)));
        const block = await newBlockFor('slide', slides);
        expect(block.layout).toBeUndefined();
        expect(block.notes).toBeUndefined();
        expect(block.children.map((c) => c.part)).toEqual(['text']);
    });

    it('adds a sample block with fresh ids that passes validation', async () => {
        const doc = web.parseSource(DOC);
        const a = await newBlockFor('swimlane', doc);
        expect(a.part).toBe('swimlane');
        expect(JSON.stringify(a)).not.toContain('sample');
        const r1 = await applyOps(DOC, [{ op: 'insert', block: a, parent: 's1', slot: 'children', after: 't1' }], null);
        expect(r1.error).toBeUndefined();
        // the same part twice: the second copy gets other ids
        const b = await newBlockFor('swimlane', web.parseSource(r1.text));
        expect(b.id).not.toBe(a.id);
        const r2 = await applyOps(r1.text, [{ op: 'insert', block: b, parent: 's1', slot: 'children', after: a.id }], null);
        expect(r2.error).toBeUndefined();
        // a section starts without the nested sections of its sample
        const sec = await newBlockFor('section', doc);
        expect(sec.children.every((c) => c.part !== 'section')).toBe(true);
    });

    it('inserts every offered part twice from its sample without errors', async () => {
        let src = DOC;
        const failed = [];
        for (const { name } of (await partChoices(web.parseSource(DOC), 't1')).parts) {
            for (let n = 0; n < 2; n++) {
                const block = await newBlockFor(name, web.parseSource(src));
                // ファイルの要る部品は、画面がファイルを選んでもらって登録してから足す (JhDocView._newBlock)
                if (['image', 'tour', 'attachment'].includes(name)) continue;
                const r = await applyOps(src, [{ op: 'insert', block, parent: 's2', slot: 'children', after: 't3' }], null);
                if (r.error) failed.push(`${name}: ${r.error}`);
                else src = r.text;
            }
        }
        expect(failed).toEqual([]);
    }, 20000); // 部品ごとに 2 回、検証つきで差し込むので、部品が増えるほど時間がかかる

    it('lets the preview send block actions and receive request marks', () => {
        const html = withBridge('<html><body></body></html>');
        expect(html).toContain("type: 'block-action'");
        expect(html).toContain("d.type === 'requests'");
    });
});

/*
   Values outside the blocks (the cover's title, document number, date and author,
   and the revision history's date, author and summary) carry data-jh-doc with
   their path, so Edit text mode can change them with set-doc. The version is
   left out: it has to agree with the revision history, and bump moves it.
*/
describe('editing the cover and the revision history', () => {
    const DOC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 題
  subtitle: 副題
  docNo: D-1
  author: A
  date: 2026-12-07
  version: "0.2"
  revisions:
    - { version: "0.2", date: 2026-12-07, author: A, summary: 直した }
    - { version: "0.1", date: 2026-12-01, summary: 初版 }
body:
  - { id: history, part: revision-history }
  - id: t
    part: table
    columns: [名前, 数]
    rows:
      - [a, 12]
      - [b, null]
`;

    it('marks the cover and the revision rows with their paths, but not the version', async () => {
        const { html } = await buildDoc(DOC, null);
        for (const p of ['meta.title', 'meta.subtitle', 'meta.docNo', 'meta.date', 'meta.author',
            'meta.revisions.0.summary', 'meta.revisions.1.date', 'meta.revisions.0.author']) {
            expect(html).toContain(`data-jh-doc="${p}"`);
        }
        expect(html).not.toContain('data-jh-doc="meta.version"');
        expect(html).not.toMatch(/data-jh-doc="meta\.revisions\.\d+\.version"/);
        expect(html).toContain('data-jh-field="rows.1.1"');
    });

    it('rewrites a revision summary and the title in place', async () => {
        const r = await applyOps(DOC, [
            { op: 'set-doc', path: 'meta.revisions.1.summary', value: '最初の版' },
            { op: 'set-doc', path: 'meta.title', value: '新しい題' },
        ], null);
        expect(r.error).toBeUndefined();
        expect(r.text).toBe(DOC.replace('summary: 初版', 'summary: 最初の版').replace('title: 題', 'title: 新しい題'));
    });

    it('turns a number cell back into a number and fills an empty cell', async () => {
        const r = await applyOps(DOC, [
            { op: 'set', id: 't', field: 'rows.0.1', value: 15 },
            { op: 'set', id: 't', field: 'rows.1.1', value: '未定' },
        ], null);
        expect(r.error).toBeUndefined();
        const doc = web.parseSource(r.text);
        expect(doc.body[1].rows).toEqual([['a', 15], ['b', '未定']]);
    });

    it('lets the bridge pick up values outside the blocks', () => {
        const html = withBridge('<html><body></body></html>');
        expect(html).toContain("[data-jh-field],[data-jh-doc]");
    });

    it('adds cover values the document did not have yet', async () => {
        const SRC = 'jhdoc: 1\ntype: document\ncatalog: 1\nmeta:\n  title: 題\nbody:\n  - { id: p, part: text, text: x }\n';
        const r = await applyOps(SRC, [
            { op: 'set-doc', path: 'meta.subtitle', value: '副題' },
            { op: 'set-doc', path: 'meta.date', value: '2026-12-08' },
        ], null);
        expect(r.error).toBeUndefined();
        expect(web.parseSource(r.text).meta).toEqual({ title: '題', subtitle: '副題', date: '2026-12-08' });
        expect(r.text.startsWith('jhdoc: 1\ntype: document\ncatalog: 1\nmeta:\n  title: 題\n')).toBe(true);
        const { html } = await buildDoc(r.text, null);
        expect(html).toContain('data-jh-doc="meta.subtitle"');
        expect(html).toContain('data-jh-doc="meta.date"');
    });

    it('explains a wrong date with an example instead of the pattern', async () => {
        const r = await applyOps('jhdoc: 1\ntype: document\ncatalog: 1\nmeta:\n  title: 題\nbody: []\n', [{ op: 'set-doc', path: 'meta.date', value: '2026/12/8' }], null);
        expect(r.error).toContain('年-月-日');
        expect(r.error).not.toContain('\\d');
    });

    it('lets the code body be edited over several lines and keeps its | block', async () => {
        const SRC = 'jhdoc: 1\ntype: document\ncatalog: 1\nmeta:\n  title: 題\nbody:\n  - id: c1\n    part: code\n    lang: js\n    code: |\n      const a = 1;\n      console.log(a);\n';
        const { html } = await buildDoc(SRC, null);
        expect(html).toMatch(/data-jh-id="c1" data-jh-field="code" data-jh-multi=""/);
        const r = await applyOps(SRC, [{ op: 'set', id: 'c1', field: 'code', value: 'const a = 1;\nconsole.log(a);\na += 1;\n' }], null);
        expect(r.text).toBe(SRC + '      a += 1;\n');
        const bridge = withBridge('<html><body></body></html>');
        expect(bridge).toContain("multi: el.hasAttribute('data-jh-multi')");
    });

    it('offers the missing cover values on the cover', () => {
        const html = withBridge('<html><body></body></html>');
        expect(html).toContain("var COVER = ['meta.subtitle', 'meta.docNo', 'meta.date', 'meta.author'];");
        expect(html).toContain("closest('.jh-cover')");
        expect(html).toContain('dropTemp(pending)');
    });
});

describe('editing without a mode', () => {
    it('shows the edit outline only on hover and offers row / column buttons for tables', () => {
        const html = withBridge('<html><body></body></html>');
        expect(html).toContain("html.jh-host-edit [data-jh-field]:hover");
        expect(html).not.toContain('html.jh-host-edit [data-jh-field],html.jh-host-edit [data-jh-doc]{outline');
        expect(html).toContain("['row-add', 'Row+']");
        expect(html).toContain('cell: lastCell');
    });
});
