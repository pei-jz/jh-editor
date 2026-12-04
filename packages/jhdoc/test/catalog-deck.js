// 部品カタログの見本 (各部品の sample.yaml) を 1 つのデッキにまとめる。テストと見た目の確認に使う
import fs from 'node:fs';
import path from 'node:path';
import { parseSource } from '../src/load.js';
import { CATALOG_DIR } from '../src/catalog.js';

export const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([a-z]:)/i, '$1')), 'fixtures');

/** 部品名 → sample.yaml のブロックの配列 */
export function readSamples(names) {
  const out = {};
  for (const name of names) {
    out[name] = parseSource(fs.readFileSync(path.join(CATALOG_DIR, 'parts', name, 'sample.yaml'), 'utf8'));
  }
  return out;
}

/** slide 以外の部品の見本を、部品ごとに 1 枚のスライドへ入れたデッキ */
export function catalogDeck(catalog) {
  const names = [...catalog.parts.keys()];
  const samples = readSamples(names);
  const body = [...samples.slide];
  for (const name of names) {
    if (name === 'slide') continue;
    body.push({ id: `slide-${name}`, part: 'slide', title: `部品: ${name}`, children: samples[name] });
  }
  return {
    jhdoc: 1,
    type: 'slides',
    catalog: 1,
    meta: { title: '部品カタログの見本', lang: 'ja' },
    theme: { base: 'default' },
    assets: { 'screen-1': 'sample-screen.png' },
    body,
  };
}
