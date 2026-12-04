// 部品カタログの見本 (各部品の sample.yaml) を 1 つの資料にまとめる。テストと見た目の確認に使う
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

/** slides で使える部品の見本を、部品ごとに 1 枚のスライドへ入れたデッキ */
export function catalogDeck(catalog) {
  const forbid = catalog.types.slides.forbid || [];
  const names = [...catalog.parts.keys()].filter((n) => !forbid.includes(n));
  const samples = readSamples(names);
  const body = [...samples.slide];
  for (const name of names) {
    if (name === 'slide') continue;
    body.push({ id: `slide-${name}`, part: 'slide', title: `部品: ${name}`, children: samples[name] });
  }
  return {
    jhdoc: 1, type: 'slides', catalog: 1,
    meta: { title: '部品カタログの見本', lang: 'ja' },
    theme: { base: 'default' },
    assets: { 'screen-1': 'sample-screen.png' },
    body,
  };
}

/** document で使える部品の見本を、部品ごとに 1 つの章へ入れた文書 */
export function catalogDocument(catalog) {
  const forbid = catalog.types.document.forbid || [];
  const names = [...catalog.parts.keys()].filter((n) => !forbid.includes(n));
  const samples = readSamples(names);
  const top = ['toc', 'revision-history'];
  const body = top.flatMap((n) => samples[n]);
  body.push(...samples.section);
  for (const name of names) {
    if (top.includes(name) || name === 'section') continue;
    body.push({ id: `sec-${name}`, part: 'section', title: `部品: ${name}`, children: samples[name] });
  }
  return {
    jhdoc: 1, type: 'document', catalog: 1,
    meta: {
      title: '部品カタログの見本 (文書)', docNo: 'TEST-001', status: 'draft', version: '1.0',
      revisions: [{ version: '1.0', date: '2026-12-05', author: 'テスト', summary: '初版' }],
    },
    theme: { base: 'default' },
    assets: { 'screen-1': 'sample-screen.png' },
    body,
  };
}
