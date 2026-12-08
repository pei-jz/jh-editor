import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { buildDoc, hasJhDocSource, yamlFromHtml, jhdocNameForHtml } from '../src/modules/utils/JhDocHost.js';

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
