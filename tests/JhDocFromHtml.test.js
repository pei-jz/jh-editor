import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { buildDoc, hasJhDocSource, yamlFromHtml, jhdocNameForHtml, adoptJhDocHtml, jhdocHtmlForSave } from '../src/modules/utils/JhDocHost.js';
import { sourceFromHtml, yamlScript, engineModeOf } from '../packages/jhdoc/src/container.js';

/*
   書き出した HTML に埋め込んだ元データ (script#jhdoc-source) から、.jhdoc.yaml の原文に戻す。
   戻した原文をもう一度描くと、同じ文書になる (頼みは書き出すときに外れる)。
*/
const SRC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 戻す確認
theme:
  base: jh-paper
body:
  - id: t1
    part: text
    text: "**太字** と \`code\` と </script> の文字"
  - id: tb
    part: table
    columns: [項目, 値]
    rows:
      - [a, 1]
requests:
  - { id: req-1, target: t1, text: 直して, status: open }
`;

describe('editing an exported HTML as JH Doc', () => {
    it('gets the document back from the HTML, without the requests', async () => {
        const r = await buildDoc(SRC, null);
        expect(r.html).toBeTruthy();
        expect(hasJhDocSource(r.html)).toBe(true);
        const yaml = await yamlFromHtml(r.html, 'report.html');
        expect(yaml.split('\n')[0]).toMatch(/^# JH Doc \(document\)。書き出した HTML report\.html/);
        const back = parse(yaml);
        const { requests, ...want } = parse(SRC);
        expect(requests).toHaveLength(1);
        expect(back).toEqual(want);
        // 戻した原文も、そのまま描ける
        const again = await buildDoc(yaml, null);
        expect(again.errors).toEqual([]);
        expect(yaml).toContain('[a, 1]');
    });

    it('says no for HTML that has no JH Doc data', async () => {
        expect(hasJhDocSource('<html><body>x</body></html>')).toBe(false);
        expect(await yamlFromHtml('<html></html>')).toBeNull();
        expect(await yamlFromHtml('<script type="application/jhdoc+json" id="jhdoc-source">{broken</script>')).toBeNull();
    });

    it('names the document after the HTML', () => {
        expect(jhdocNameForHtml('C:/work/report.html')).toBe('report.jhdoc.yaml');
        expect(jhdocNameForHtml('deck.HTM')).toBe('deck.jhdoc.yaml');
        expect(jhdocNameForHtml('')).toBe('document.jhdoc.yaml');
    });
});

describe('an HTML file kept as the JH Doc itself', () => {
    it('opens as its YAML source, with the edits made in the browser applied', async () => {
        const r = await buildDoc(SRC, null, { sourceText: SRC });
        const edits = '<script type="application/json" id="jhdoc-edits">[{"op":"set","id":"t1","field":"text","value":"直した"}]</script>\n';
        const html = r.html.replace('<script type="application/jhdoc+json"', `${edits}<script type="application/jhdoc+json"`);
        const file = { path: 'C:/w/report.html', content: html };
        expect(await adoptJhDocHtml(file, file.path)).toBe(1);
        expect(file.jhdocHtml.disk).toBe(html);
        expect(file.content).toContain('requests:');
        expect(parse(file.content).body[0].text).toBe('直した');
    });

    it('leaves other files alone', async () => {
        const plain = { path: 'C:/w/page.html', content: '<html></html>' };
        expect(await adoptJhDocHtml(plain, plain.path)).toBeNull();
        expect(plain.jhdocHtml).toBeUndefined();
        const yaml = { path: 'C:/w/doc.jhdoc.yaml', content: SRC };
        expect(await adoptJhDocHtml(yaml, yaml.path)).toBeNull();
    });

    it('saves the page drawn again with the source inside, or only the source when it cannot be drawn', async () => {
        const next = SRC.replace('直して', '短くして');
        const ok = await jhdocHtmlForSave(next, null, '');
        expect(ok.stale).toBe(false);
        expect(sourceFromHtml(ok.html).text).toBe(next);
        const broken = await jhdocHtmlForSave('jhdoc: 1\nbody: [', null, ok.html);
        expect(broken.stale).toBe(true);
        expect(sourceFromHtml(broken.html).text).toBe('jhdoc: 1\nbody: [');
        expect(broken.html).toContain('戻す確認');
    });

    it('opens a page that holds only the YAML, and saves it as one file that still draws in the browser', async () => {
        // draw: client + engine: shared の HTML (原文の YAML と枠だけ。読んだ JSON も本文もない)
        const edits = [{ op: 'set', id: 't1', field: 'text', value: '直した' }];
        const html = '<!DOCTYPE html><html><body class="jh-doc">\n<div id="jh-client-root"></div>\n'
            + `<script type="application/json" id="jhdoc-edits">${JSON.stringify(edits)}</script>\n${yamlScript(SRC)}\n`
            + '<script src="jhdoc-engine/jhdoc-doc-client-0123abcd.js"></script></body></html>';
        const file = { path: 'C:/w/data-only.html', content: html };
        expect(await adoptJhDocHtml(file, file.path)).toBe(1);
        expect(parse(file.content).body[0].text).toBe('直した');

        const saved = await jhdocHtmlForSave(file.content, null, html);
        expect(saved.stale).toBe(false);
        // エディタは jhdoc-engine/ を書けないので、仕組みと読んだ JSON を埋めた 1 ファイルになる (描き方は保つ)
        expect(engineModeOf(saved.html)).toEqual({ engine: 'inline', draw: 'client' });
        expect(saved.html).toContain('id="jhdoc-source"');
        expect(saved.html).not.toContain('id="jhdoc-edits">[');
        expect(sourceFromHtml(saved.html).text).toBe(file.content);
    });
});
