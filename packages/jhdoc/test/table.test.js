// 表: 短い語だけの列が、長い文の列に押されて 1〜2 文字ずつに折れないこと
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { loadCatalog, render } from '../src/index.js';

const short = async (columns, rows) => {
  const doc = { jhdoc: 1, type: 'document', catalog: 1, meta: { title: 'x' }, theme: { base: 'default' }, body: [{ id: 't', part: 'table', columns, rows }] };
  const d = new JSDOM(render(doc, await loadCatalog()).html).window.document;
  return [...d.querySelectorAll('tbody tr:first-child > *')].map((x) => x.classList.contains('is-short'));
};
const long = '`packages/jhdoc/src/paths.js` は、どこからも読まれていないので消してよい';

describe('表の列', () => {
  it('短い語だけの列は折らない。長い列と、幅を決めた列はそのまま', async () => {
    expect(await short(['分類', '何が', { label: '担当', width: '20%' }], [['確かめてから', long, '開発'], ['残すべき', 'そのまま', '企画']])).toEqual([true, false, false]);
  });

  it('短い列が多いときは、幅を取りすぎない所まで', async () => {
    const r = await short(['一', '二', '三', '四'], [['八文字の言葉です', '八文字の言葉です', '八文字の言葉です', '八文字の言葉です']]);
    expect(r.filter(Boolean)).toHaveLength(2);
  });
});
