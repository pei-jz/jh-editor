// 文書の検証。描画の前に、存在しない部品・型の誤り・壊れた参照を見つける (仕様 1 章の目標 5)。
//
// 誤りは { code, message, id?, part?, path? } の形で返す。id はいちばん近いブロックの id。
//   schema         文書の外枠 (jhdoc.schema.json) に合わない
//   unknown-part   カタログにない部品
//   part-data      部品のデータが部品のスキーマに合わない (余計なキー・型の誤りなど)
//   variant        部品にないバリエーション
//   children       子を持てない部品に children がある
//   placement      型の規則で、その場所に置けない部品
//   duplicate-id   ブロック id の重複
//   broken-ref     #id の参照先がない / 番号の付かないブロックを番号で参照している
//   asset          assets にない名前を参照している / ファイルがない
//   token          上書きできないトークン・使えない値
//   theme          テーマがない
//   unsupported    この段階ではまだ描画できない (document 型)
import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { PKG_ROOT } from './paths.js';
import { partDataSchema } from './catalog.js';
import { parseInline, collectRefs } from './inline.js';
import { checkTokens, builtinThemes } from './theme.js';

export const COMMON_KEYS = ['id', 'part', 'variant', 'step', 'hidden', 'note'];

let ajv = null;
let outerValidate = null;
let blockValidate = null;
const partValidators = new Map();

function getAjv() {
  if (ajv) return ajv;
  ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  // 部品のスキーマに書く編集用の印。検証には使わない
  ajv.addKeyword({ keyword: 'x-jh-edit', schemaType: 'string' });
  ajv.addKeyword({ keyword: 'x-jh-format', schemaType: 'string' });
  const schema = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'schema', 'jhdoc.schema.json'), 'utf8'));
  outerValidate = ajv.compile(schema);
  blockValidate = ajv.getSchema(`${schema.$id}#/$defs/block`);
  return ajv;
}

function partValidator(part) {
  if (!partValidators.has(part.name)) partValidators.set(part.name, getAjv().compile(partDataSchema(part)));
  return partValidators.get(part.name);
}

/** ajv の誤りを日本語の一文にする */
function ajvMessage(e) {
  const where = e.instancePath || '(最上位)';
  const p = e.params || {};
  switch (e.keyword) {
    case 'additionalProperties': return `${where}: 使えないキーがあります: ${p.additionalProperty}`;
    case 'required': return `${where}: 必須のキーがありません: ${p.missingProperty}`;
    case 'enum': return `${where}: 値は次のどれかにしてください: ${p.allowedValues.join(' / ')}`;
    case 'const': return `${where}: 値は ${JSON.stringify(p.allowedValue)} にしてください`;
    case 'type': return `${where}: 型が違います (${p.type} にしてください)`;
    case 'pattern': return `${where}: 形式が違います (${p.pattern})`;
    case 'not': return `${where}: 使えない値です`;
    case 'minimum': case 'maximum': return `${where}: ${e.keyword === 'minimum' ? '下限' : '上限'}は ${p.limit} です`;
    case 'minItems': return `${where}: ${p.limit} 個以上にしてください`;
    case 'maxItems': return `${where}: ${p.limit} 個以下にしてください`;
    case 'minLength': return `${where}: 空にできません`;
    case 'maxLength': return `${where}: ${p.limit} 文字以下にしてください`;
    default: return `${where}: ${e.message}`;
  }
}

/** JSON ポインタ (/body/1/children/0/title) から、いちばん近いブロックを探す */
function nearestBlock(doc, pointer) {
  const keys = pointer.split('/').slice(1).map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur = doc, found = null;
  for (const k of keys) {
    if (cur == null || typeof cur !== 'object') break;
    cur = cur[k];
    if (cur && typeof cur === 'object' && !Array.isArray(cur) && typeof cur.part === 'string' && 'id' in cur) found = cur;
  }
  return found;
}

/** 部品のスキーマに沿って、インライン記法の文字列を探す (参照の検査に使う) */
function eachMarkup(schema, value, root, cb, depth = 0) {
  if (!schema || depth > 50) return;
  if (schema.$ref && schema.$ref.startsWith('#/')) {
    const target = schema.$ref.slice(2).split('/').reduce((o, k) => (o ? o[k] : undefined), root);
    eachMarkup(target, value, root, cb, depth + 1);
    return;
  }
  if (schema['x-jh-format'] === 'inline-markup' && typeof value === 'string') cb(value);
  for (const alt of [...(schema.anyOf || []), ...(schema.oneOf || [])]) eachMarkup(alt, value, root, cb, depth + 1);
  if (Array.isArray(value) && schema.items) value.forEach((v) => eachMarkup(schema.items, v, root, cb, depth + 1));
  else if (value && typeof value === 'object' && schema.properties) {
    for (const [k, v] of Object.entries(value)) eachMarkup(schema.properties[k], v, root, cb, depth + 1);
  }
}

/**
 * 文書の中のブロックを順にたどる (children と、部品が宣言したスロット)。
 * @param {(block, info: { path, depth, parent, slot }) => void} fn
 */
export function walkBlocks(doc, catalog, fn) {
  const visit = (list, base, depth, parent) => {
    if (!Array.isArray(list)) return;
    list.forEach((b, i) => {
      const p = `${base}/${i}`;
      if (!b || typeof b !== 'object' || Array.isArray(b)) return;
      fn(b, { path: p, depth, parent });
      visit(b.children, `${p}/children`, depth + 1, b);
      const part = catalog.parts.get(b.part);
      for (const slot of part?.slots || []) visit(b[slot], `${p}/${slot}`, depth + 1, b);
    });
  };
  visit(doc.body, '/body', 0, null);
}

/**
 * 図表番号 (仕様 5.7)。caption を宣言した部品で、caption を書いたブロックに文書の順で番号を振る。
 * @returns {Map<string, string>} ブロック id → 「図 1」「表 2」
 */
export function numberBlocks(doc, catalog) {
  const counters = { figure: 0, table: 0 };
  const names = { figure: '図', table: '表' };
  const map = new Map();
  const hiddenUnder = new Set();
  walkBlocks(doc, catalog, (b, { parent }) => {
    if (b.hidden || (parent && hiddenUnder.has(parent))) { hiddenUnder.add(b); return; }
    const kind = catalog.parts.get(b.part)?.caption;
    if (kind && b.caption && typeof b.id === 'string') map.set(b.id, `${names[kind]} ${++counters[kind]}`);
  });
  return map;
}

/**
 * 文書を検証する。
 * @param {object} doc 元データ
 * @param {object} catalog loadCatalog() の結果
 * @param {{ baseDir?: string }} [opts] baseDir を渡すと assets のファイルがあるかも調べる
 * @returns {{ ok: boolean, errors: object[], warnings: object[] }}
 */
export function validate(doc, catalog, { baseDir } = {}) {
  getAjv();
  const errors = [];
  const warnings = [];
  const err = (code, message, extra = {}) => errors.push({ code, message, ...extra });

  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    err('schema', '文書の最上位はキーと値の組 (jhdoc: 1, type: ..., body: ...) にしてください');
    return { ok: false, errors, warnings };
  }

  // 1. 外枠
  if (!outerValidate(doc)) {
    for (const e of outerValidate.errors) {
      // トークンの値はこの後の checkTokens が理由付きで知らせる
      if (e.instancePath.startsWith('/theme/tokens/') && e.keyword === 'not') continue;
      const b = nearestBlock(doc, e.instancePath);
      err('schema', ajvMessage(e), { path: e.instancePath, ...(b ? { id: b.id, part: b.part } : {}) });
    }
  }
  if (doc.catalog != null && doc.catalog !== catalog.version) {
    err('schema', `部品カタログの版 ${doc.catalog} は読めません (このエンジンのカタログは ${catalog.version})`, { path: '/catalog' });
  }
  const typeRules = catalog.types[doc.type];
  if (doc.type === 'document') err('unsupported', 'document 型はまだ描画できません (この段階は slides 型だけ)', { path: '/type' });

  // 2. テーマとトークン
  const base = doc.theme?.base;
  if (typeof base === 'string' && !builtinThemes().includes(base)) {
    err('theme', `テーマがありません: ${base} (同梱: ${builtinThemes().join(' ')})`, { path: '/theme/base' });
  }
  if (doc.theme?.style) warnings.push({ code: 'unsupported', message: 'theme.style (スタイルの選択肢) はまだ描画に反映されません', path: '/theme/style' });
  if (doc.theme?.tokens && typeof doc.theme.tokens === 'object') {
    for (const m of checkTokens(doc.theme.tokens).errors) err('token', m, { path: '/theme/tokens' });
  }

  // 3. ブロック
  const ids = new Map();       // id → path
  const refs = [];             // { id, empty, from, path }
  const usedAssets = new Set();
  const assets = doc.assets && typeof doc.assets === 'object' ? doc.assets : {};

  walkBlocks(doc, catalog, (b, { path: p, depth, parent }) => {
    const where = { id: b.id, part: b.part, path: p };
    // スロットの中のブロックは外枠のスキーマが見ないので、ここで共通のキーを検証する
    if (!blockValidate(b)) {
      for (const e of blockValidate.errors) {
        const msg = ajvMessage({ ...e, instancePath: p + e.instancePath });
        if (!errors.some((x) => x.message === msg)) err('schema', msg, where);
      }
    }
    if (typeof b.id === 'string') {
      if (ids.has(b.id)) err('duplicate-id', `ブロック id が重複しています: ${b.id} (${ids.get(b.id)} と ${p})`, where);
      else ids.set(b.id, p);
    }
    if (typeof b.part !== 'string') return;
    const part = catalog.parts.get(b.part);
    if (!part) {
      err('unknown-part', `カタログにない部品です: ${b.part}${b.part.startsWith('x-') ? ' (x- の部品はまだ使えません)' : ''}`, where);
      return;
    }
    // 型ごとに置ける場所
    if (typeRules) {
      if (depth === 0 && typeRules.top && !typeRules.top.includes(b.part)) {
        err('placement', `${doc.type} の body の最上位に置けるのは ${typeRules.top.join(' / ')} だけです (${b.part})`, where);
      }
      if (depth > 0 && part.topOnly) err('placement', `${b.part} は body の最上位にだけ置けます (${parent?.id} の中)`, where);
      if ((typeRules.forbid || []).includes(b.part)) err('placement', `${doc.type} では ${b.part} を使えません`, where);
    }
    // バリエーション
    if (b.variant != null && !(part.variants || []).includes(b.variant)) {
      err('variant', part.variants?.length
        ? `${b.part} のバリエーションは ${part.variants.join(' / ')} のどれかです: ${b.variant}`
        : `${b.part} にはバリエーションがありません: ${b.variant}`, where);
    }
    // 子
    if (b.children != null && (!part.children || part.children === 'none')) err('children', `${b.part} は子 (children) を持てません`, where);
    if (part.children === 'required' && !(Array.isArray(b.children) && b.children.length)) err('children', `${b.part} には children が必要です`, where);
    // 部品のデータ
    const data = {};
    for (const [k, v] of Object.entries(b)) if (!COMMON_KEYS.includes(k)) data[k] = v;
    const v = partValidator(part);
    if (!v(data)) {
      for (const e of v.errors) err('part-data', `${b.part}: ${ajvMessage({ ...e, instancePath: p + e.instancePath })}`, where);
    }
    // インライン記法の中の参照
    const schema = partDataSchema(part);
    eachMarkup(schema, data, schema, (text) => {
      for (const r of collectRefs(parseInline(text))) refs.push({ ...r, from: b.id, path: p });
    });
    // 画像
    for (const key of part.assetKeys || []) {
      const name = data[key];
      if (typeof name !== 'string') continue;
      usedAssets.add(name);
      if (!Object.prototype.hasOwnProperty.call(assets, name)) err('asset', `assets にない名前です: ${name}`, where);
    }
  });

  // 4. 参照
  const numbers = numberBlocks(doc, catalog);
  for (const r of refs) {
    if (!ids.has(r.id)) err('broken-ref', `参照先のブロックがありません: #${r.id}`, { id: r.from, path: r.path });
    else if (r.empty && !numbers.has(r.id)) err('broken-ref', `番号の付かないブロックを番号で参照しています: [](#${r.id})。caption を付けるか、リンクの文字を書いてください`, { id: r.from, path: r.path });
  }

  // 5. assets のファイル
  for (const [name, rel] of Object.entries(assets)) {
    if (typeof rel !== 'string') continue;
    if (path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) { err('asset', `assets は文書からの相対パスで書いてください: ${name}`, { path: `/assets/${name}` }); continue; }
    if (!baseDir) continue;
    const exists = fs.existsSync(path.resolve(baseDir, rel));
    if (!exists && usedAssets.has(name)) err('asset', `assets のファイルがありません: ${name} (${rel})`, { path: `/assets/${name}` });
    else if (!exists) warnings.push({ code: 'asset', message: `assets のファイルがありません (使われていないので描画は続けます): ${name} (${rel})`, path: `/assets/${name}` });
  }
  for (const name of Object.keys(assets)) {
    if (!usedAssets.has(name)) warnings.push({ code: 'asset', message: `使われていない assets です: ${name}`, path: `/assets/${name}` });
  }

  return { ok: errors.length === 0, errors, warnings };
}
