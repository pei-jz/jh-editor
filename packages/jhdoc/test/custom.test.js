// @vitest-environment node
// 自作部品 (parts/<名前>.part.yaml) と、部品ごとの既定 (theme.parts) のテスト
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCatalog, validate, render, parseSource } from '../src/index.js';
import { patchSource } from '../src/patch.js';
import { withCustomParts, customAliases, checkPartDefaults, defaultableKeys } from '../src/custom-parts.js';

let catalog, dir, partDirs, themeDirs;
const DECISION = `name: decision
label: 決定事項
use: 決めたことと理由を対で示す
params:
  what: { label: 決めたこと, required: true }
  why: { label: 理由 }
template:
  - id: box
    part: card
    variant: accent
    title: "{{what}}"
    body: "{{why}}"
  - id: note
    part: text
    text: "決定: {{what}}"
`;

beforeAll(async () => {
  catalog = await loadCatalog();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-custom-'));
  fs.mkdirSync(path.join(dir, 'parts'));
  fs.mkdirSync(path.join(dir, 'themes'));
  fs.writeFileSync(path.join(dir, 'parts', 'decision.part.yaml'), DECISION);
  fs.writeFileSync(path.join(dir, 'themes', 'acme.theme.yaml'), 'id: acme\nbase: corporate\nparts:\n  callout: { variant: success }\n');
  partDirs = [path.join(dir, 'parts')];
  themeDirs = [path.join(dir, 'themes')];
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const SRC = `jhdoc: 1
type: document
catalog: 1
meta:
  title: 題
theme:
  base: acme
body:
  - id: s1
    part: section
    title: 章
    children:
      - { id: d1, part: x-decision, what: YAML に持つ, why: 人と AI が同じものを直せる }
      - { id: d2, part: x-decision, what: CSS は書かせない }
      - { id: c1, part: callout, text: 既定 }
      - { id: c2, part: callout, variant: warn, text: 書いた値 }
`;
const opts = () => ({ baseDir: dir, themeDirs, partDirs });

describe('自作部品', () => {
  it('同梱の部品に展開して描き、使う側の id を頭に付ける', () => {
    const doc = parseSource(SRC);
    expect(validate(doc, catalog, opts()).errors).toEqual([]);
    const { html } = render(doc, catalog, opts());
    expect(html).toContain('data-jh-id="d1" data-jh-part="x-decision" class="jh-xpart"');
    expect(html).toContain('data-jh-id="d1--box" data-jh-part="card" class="card is-accent"');
    expect(html).toContain('決定: YAML に持つ');
    // 値がない欄 (d2 の why) は描かない
    expect(html).not.toMatch(/data-jh-id="d2--box" data-jh-field="body"/);
  });

  it('値がまるごと {{名前}} の欄は、使う側の値として直せる', () => {
    const doc = parseSource(SRC);
    const full = withCustomParts(catalog, partDirs).catalog;
    const a = customAliases(doc, full);
    expect(a.get('d1--box|title')).toEqual({ id: 'd1', field: 'what' });
    expect(a.get('d1--box|body')).toEqual({ id: 'd1', field: 'why' });
    expect(a.has('d1--note|text')).toBe(false); // 文の一部に差し込んだ欄は直接は直さない
  });

  it('値の誤り・骨組みの誤りを知らせる', () => {
    const bad = parseSource(SRC.replace('what: CSS は書かせない', 'whatt: x'));
    const codes = validate(bad, catalog, opts()).errors.map((e) => e.code);
    expect(codes).toContain('part-data');
    fs.writeFileSync(path.join(dir, 'parts', 'broken.part.yaml'), 'name: broken\nstyle: red\ntemplate:\n  - { id: a, part: section, title: "{{x}}" }\n');
    try {
      const msgs = validate(parseSource(SRC), catalog, opts()).errors.filter((e) => e.code === 'custom-part').map((e) => e.message);
      expect(msgs.some((m) => m.includes('使えないキー') && m.includes('style'))).toBe(true);
      expect(msgs.some((m) => m.includes('section は自作部品の中に入れられません'))).toBe(true);
      expect(msgs.some((m) => m.includes('{{x}} が params にありません'))).toBe(true);
    } finally {
      fs.rmSync(path.join(dir, 'parts', 'broken.part.yaml'));
    }
  });

  it('展開した骨組みが同梱の部品の決まりに合わなければ誤りにする', () => {
    const long = 'あ'.repeat(60); // card の title は 40 文字まで
    const doc = parseSource(SRC.replace('what: YAML に持つ', `what: ${long}`));
    expect(validate(doc, catalog, opts()).errors.some((e) => e.id === 'd1' && e.message.startsWith('x-decision:'))).toBe(true);
  });

  it('parts/ がなければ x- の部品は「カタログにない」と案内する', () => {
    const errs = validate(parseSource(SRC), catalog, { baseDir: dir, themeDirs }).errors;
    expect(errs.find((e) => e.id === 'd1').message).toContain('parts/decision.part.yaml');
  });

  it('patch も自作部品を知っている (値を直して、検証を通す)', () => {
    const r = patchSource(SRC, [{ op: 'set', id: 'd2', field: 'why', value: '安全のため' }], catalog, opts());
    expect(parseSource(r.text).body[0].children[1].why).toBe('安全のため');
  });
});

describe('部品ごとの既定 (theme.parts)', () => {
  it('自作テーマの parts を当て、ブロックに書いた値が優先する。元データには入れない', () => {
    const { html } = render(parseSource(SRC), catalog, opts());
    expect(html).toContain('data-jh-id="c1" data-jh-part="callout" class="callout is-success"');
    expect(html).toContain('data-jh-id="c2" data-jh-part="callout" class="callout is-warn"');
    const source = JSON.parse(/<script type="application\/jhdoc\+json" id="jhdoc-source">([\s\S]*?)<\/script>/.exec(html)[1]);
    expect(source.body[0].children[2].variant).toBeUndefined();
  });

  it('文書の theme.parts は自作テーマの上に重なる', () => {
    const doc = parseSource(SRC.replace('  base: acme\n', '  base: acme\n  parts:\n    callout: { variant: danger }\n'));
    expect(render(doc, catalog, opts()).html).toContain('class="callout is-danger"');
  });

  it('既定にできるのは見た目の選択だけで、誤りは 1 回だけ知らせる', () => {
    expect(defaultableKeys(catalog.parts.get('card'))).toMatchObject({ variant: ['accent', 'dim'] });
    expect(checkPartDefaults({ card: { title: 'x' }, nope: {} }, catalog)).toEqual([
      expect.stringContaining('parts.card.title は既定にできません'),
      'parts: カタログにない部品です: nope',
    ]);
    const doc = parseSource(SRC.replace('  base: acme\n', '  base: acme\n  parts:\n    callout: { variant: pink }\n'));
    const errs = validate(doc, catalog, opts()).errors;
    expect(errs.map((e) => e.code)).toEqual(['theme']);
  });
});
