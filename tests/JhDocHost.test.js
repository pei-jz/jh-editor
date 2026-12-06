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
    ancestorDirs, bytesToBase64, buildDoc,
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
        expect(isJhDocFile({ path: 'C:/a/b.jhdoc.yaml' })).toBe(true);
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
