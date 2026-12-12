// @vitest-environment node
// 書き方のゆれを直す (tidy.js)。決まらないものには触らない
import { describe, it, expect, beforeAll } from 'vitest';
import { loadCatalog, tidyBlock, validate } from '../src/index.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });
const doc = (block) => ({ jhdoc: 1, type: 'document', catalog: 1, meta: { title: 'T' }, body: [block] });

describe('tidyBlock', () => {
  it('data の包みを外し、似た名前を決まった名前に直して、何を直したかを返す', () => {
    const { block, fixed } = tidyBlock({ id: 'd', part: 'diagram', caption: '図', data: { nodes: [{ id: 'a', name: 'A', detail: '説明' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }], steps: [{ flow: ['a->b'], note: '送る' }] } }, catalog);
    expect(block).toEqual({ id: 'd', part: 'diagram', caption: '図', nodes: [{ id: 'a', label: 'A', text: '説明' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }], steps: [{ on: ['a->b'], text: '送る' }] });
    expect(fixed).toContain('d: nodes.0.detail → text');
    expect(validate(doc(block), catalog).errors).toEqual([]);
  });

  it('グラフの name / data、中のブロック・下位の手順も直す', () => {
    expect(tidyBlock({ id: 'c', part: 'chart', labels: ['a'], series: [{ name: 'X', data: [1] }] }, catalog).block.series).toEqual([{ label: 'X', values: [1] }]);
    const b = tidyBlock({
      id: 'm', part: 'more', title: 'x', children: [
        { id: 'g', part: 'glossary', items: [{ term: '版', desc: '文書の版' }] },
        { id: 'p', part: 'procedure', items: [{ title: 'a', items: [{ title: 'b', body: 'c', run: [{ code: 'x', shell: 'cmd' }] }] }] },
      ],
    }, catalog).block;
    expect(b.children[0].items).toEqual([{ label: '版', text: '文書の版' }]);
    expect(b.children[1].items[0].items[0]).toEqual({ title: 'b', text: 'c', run: [{ code: 'x', lang: 'cmd' }] });
  });

  it('正しい名前があれば触らず、共通の note (覚え書き) や知らない部品もそのまま', () => {
    const same = [
      { id: 'a', part: 'card', title: 'x', text: 'y', note: '覚え' },
      { id: 'b', part: 'card', title: 'x', text: 'y', body: 'z' },
      { id: 'c', part: 'nope', desc: 1 },
    ];
    for (const b of same) expect(tidyBlock(b, catalog)).toEqual({ block: b, fixed: [] });
  });

  it('検証の誤りには、正しい名前を添える', () => {
    const messages = (b) => validate(doc(b), catalog).errors.map((e) => e.message).join('\n');
    expect(messages({ id: 'a', part: 'card', title: 'x', body: 'y' })).toContain('body (text と書きます)');
    expect(messages({ id: 'a', part: 'chart', data: {} })).toContain('data で包まず');
  });
});
