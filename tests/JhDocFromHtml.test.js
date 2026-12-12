import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { buildDoc, hasJhDocSource, yamlFromHtml, jhdocNameForHtml, mergeHtmlEdits, jhdocTextFromHtml, jhdocPathsForHtml, buildExport, exportState, exportPath } from '../src/modules/utils/JhDocHost.js';
import { sourceFromHtml } from '../packages/jhdoc/src/container.js';

/*
   書き出した HTML に埋め込んだ元データ (script#jhdoc-source) から、.jhdoc の原文に戻す。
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
        expect(jhdocNameForHtml('C:/work/report.html')).toBe('report.jhdoc');
        expect(jhdocNameForHtml('deck.HTM')).toBe('deck.jhdoc');
        expect(jhdocNameForHtml('')).toBe('document.jhdoc');
    });
});

describe('an HTML file kept as the JH Doc itself', () => {
    it('finds the document an HTML was exported from, by the name written in it first', () => {
        const html = '<meta name="jhdoc-file" content="計画 &amp; 案.jhdoc">';
        expect(jhdocPathsForHtml('C:\\w\\out.html', html)).toEqual(['C:/w/計画 & 案.jhdoc', 'C:/w/out.jhdoc', 'C:/w/out.jhdoc.yaml', 'C:/w/out.jhdoc.yml']);
        // 別のフォルダを指す名前は使わない
        expect(jhdocPathsForHtml('C:/w/out.html', '<meta name="jhdoc-file" content="../x.jhdoc">')[0]).toBe('C:/w/out.jhdoc');
        expect(exportPath('C:/w/計画.jhdoc', 'html')).toBe('C:/w/計画.html');
        expect(exportPath('C:/w/old.jhdoc.yaml', 'pdf')).toBe('C:/w/old.pdf');
    });

    /** ブラウザで文言を直して保存した HTML (jhdoc-edit.js が書くのと同じ形) */
    const edited = (html, edits) => html.replace('<script type="text/x-jhdoc-yaml"', `<script type="application/json" id="jhdoc-edits">${JSON.stringify(edits)}</script>\n<script type="text/x-jhdoc-yaml"`);

    it('exports one compact file that knows its document, and tells when it is out of date', async () => {
        const r = await buildExport(SRC, 'C:/w/報告.jhdoc');
        expect(r.html).toContain('<meta name="jhdoc-file" content="報告.jhdoc">');
        expect(r.html).not.toMatch(/<script src=|<link rel="stylesheet"/);
        expect(sourceFromHtml(r.html).text).toBe(SRC);
        expect(r.html.length).toBeLessThan((await buildDoc(SRC, null, { sourceText: SRC })).html.length * 0.8);
        expect(exportState(SRC.replace(/\n/g, '\r\n'), r.html)).toEqual({ stale: false, edits: 0 });
        expect(exportState(SRC + '# x\n', r.html).stale).toBe(true);
        expect(exportState(SRC, '<html></html>')).toBeNull();
    });

    it('brings browser edits into the document, but never over a later change', async () => {
        const { html } = await buildExport(SRC, 'C:/w/a.jhdoc');
        const page = edited(html, [{ op: 'set', id: 't1', field: 'text', value: 'ブラウザで直した' }, { op: 'set-doc', path: 'meta.title', value: '新しい題' }]);
        const a = await mergeHtmlEdits(SRC, page);
        expect(a.applied).toBe(2);
        expect(parse(a.text).body[0].text).toBe('ブラウザで直した');
        expect(a.text).toContain('requests:');
        // もう一度取り込んでも変わらない
        expect(await mergeHtmlEdits(a.text, page)).toEqual({ text: a.text, applied: 0, skipped: [] });
        // 書き出したあとで題を変えた文書: 題は文書の方を残す
        const later = SRC.replace('戻す確認', 'あとで変えた題');
        const b = await mergeHtmlEdits(later, page);
        expect(b.applied).toBe(1);
        expect(b.skipped).toHaveLength(1);
        expect(parse(b.text).meta.title).toBe('あとで変えた題');
        // 元の文書がないときは、HTML の中の原文に当てて開く
        const own = await jhdocTextFromHtml(page, 'C:/w/a.html');
        expect(own.edits).toBe(2);
        expect(parse(own.text).meta.title).toBe('新しい題');
    });
});
