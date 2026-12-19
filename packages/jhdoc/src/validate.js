// 文書の検証。描画の前に、存在しない部品・型の誤り・壊れた参照を見つける (仕様 1 章の目標 5)。
//
// 誤りは { code, message, id?, part?, path? } の形で返す。id はいちばん近いブロックの id。
//   schema         文書の外枠 (jhdoc.schema.json) に合わない
//   unknown-part   カタログにない部品
//   part-data      部品のデータが部品のスキーマに合わない (余計なキー・型の誤りなど)
//   data           図の部品のデータの中の参照 (矢印の両端・steps・flows) が壊れている
//   variant        部品にないバリエーション
//   children       子を持てない部品に children がある
//   placement      型の規則で、その場所に置けない部品
//   duplicate-id   ブロック id (と、手順・チェック項目の id) の重複
//   broken-ref     #id の参照先がない / 番号の付かないブロックを番号で参照している
//   asset          assets にない名前を参照している / ファイルがない
//   token          上書きできないトークン・使えない値
//   theme          テーマがない
//   formal         版と改訂履歴の食い違い、承認のない final (仕様 16.1, 16.2)
//   placeholder    final の文書に未記入の場所が残っている
//   custom-part    自作部品 (parts/<名前>.part.yaml) の誤り
// 注意 (warnings) は描画を止めない: 使われていない assets、未記入の場所、章の組み立て (structure)、長すぎる文 (long)
import { env } from './env.js';
import { partDataSchema } from './schema-util.js';
import { tidyBlock, GONE_PARTS } from './tidy.js';
import { parseInline, collectRefs, mathErrors } from './inline.js';
import { checkTokens, builtinThemes, loadCustomTheme } from './theme.js';
import { walkBlocks, eachMarked } from './walk.js';
import { skim } from './focus.js';
import { computeNumbers } from './numbers.js';
import { resolveStyle } from './style.js';
import { withCustomParts, customValidator, expandCustom, checkPartDefaults, applyPartDefaults, resolvePartDefaults } from './custom-parts.js';

export { walkBlocks };
export const COMMON_KEYS = ['id', 'part', 'variant', 'step', 'hidden', 'note'];
// 長すぎる文の目安 (仕様 14.4 の long)。文字数で数える
const LONG_LIMITS = { text: 300, card: 120, callout: 120, procedure: 120 };

// スキーマの検証関数は環境から受け取る (Node ではその場で組み立て、エディタでは前もって作ったものを使う)
let outerValidate = null;
let blockValidate = null;

function getAjv() {
  const v = env().validators();
  outerValidate = v.outer;
  blockValidate = v.block;
  return v;
}

function partValidator(part) {
  return getAjv().part(part);
}

/**
 * 形式 (pattern) の誤りを、正規表現ではなく書き方の例で伝える。
 * 知らない形式だけ、正規表現をそのまま出す
 */
const PATTERN_HINTS = {
  '^\\d{4}-\\d{2}-\\d{2}$': '年-月-日 で書いてください (例: 2026-04-01)',
  '^\\d+(\\.\\d+){0,2}$': '数字と点で書いてください (例: 1 / 1.2 / 1.2.3)',
  '^[a-z0-9][a-z0-9-]{0,39}$': '英小文字・数字・ハイフンで 40 文字まで、先頭はハイフン以外にしてください (例: intro-2)',
  '^[a-z0-9-]+$': '英小文字・数字・ハイフンだけで書いてください (例: my-theme)',
  '^(x-)?[a-z0-9-]+$': '英小文字・数字・ハイフンだけで書いてください。自作部品は x- で始めます (例: x-decision)',
  '^\\d{1,4}(px|%)?$': '数字に px か % を付けて書いてください (例: 120px / 30%)',
  '^\\d+(-\\d+)?(,\\d+(-\\d+)?)*$': '行の番号を , と - で書いてください (例: 3 / 2-4 / 1,5-7)',
  '^\\d+(-\\d+)?(,\\d+(-\\d+)?)*(\\|\\d+(-\\d+)?(,\\d+(-\\d+)?)*)*$': '行の番号を , と - で書き、組ごとに | で区切ってください (例: 2-3|6)',
  '^[^|]+(\\|[^|]+)*$': '空でない文字を | で区切って書いてください (例: 入力|検証)',
};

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
    case 'pattern': return `${where}: 形式が違います。${PATTERN_HINTS[p.pattern] || `(${p.pattern})`}`;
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

/** ブロックの部品データ (共通キーを除いたもの) */
export function partData(b) {
  const data = {};
  for (const [k, v] of Object.entries(b)) if (!COMMON_KEYS.includes(k)) data[k] = v;
  return data;
}

/** 部品のデータの中で、assets の名前を書く場所 (x-jh-asset) の値を集める */
export function assetNames(part, data) {
  const schema = partDataSchema(part);
  const out = [];
  eachMarked(schema, data, schema, (s) => s['x-jh-asset'] === true, (v) => out.push(v));
  return out;
}

/** 部品のデータの中の文字の長さ (長すぎる文の目安に使う) */
function markupText(part, data) {
  const schema = partDataSchema(part);
  const out = [];
  eachMarked(schema, data, schema, (s) => s['x-jh-format'] === 'inline-markup', (v, _s, ptr) => out.push({ v, ptr }));
  return out;
}

/**
 * 文書を検証する。
 * @param {object} doc 元データ
 * @param {object} catalog loadCatalog() の結果
 * @param {{ baseDir?: string }} [opts] baseDir を渡すと assets のファイルがあるかも調べる
 * @returns {{ ok: boolean, errors: object[], warnings: object[] }}
 */
export function validate(doc, catalog, { baseDir, themeDirs = [], partDirs = [] } = {}) {
  getAjv();
  const errors = [];
  const warnings = [];
  const err = (code, message, extra = {}) => errors.push({ code, message, ...extra });
  const warn = (code, message, extra = {}) => warnings.push({ code, message, ...extra });
  // 自作部品 (parts/<名前>.part.yaml) をカタログに足す
  const withCustom = withCustomParts(catalog, partDirs);
  catalog = withCustom.catalog;
  for (const e of withCustom.errors) err('custom-part', `${env().path.basename(e.file)}: ${e.message}`);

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
  const assets = doc.assets && typeof doc.assets === 'object' ? doc.assets : {};
  const usedAssets = new Set();

  // 2. テーマとトークン、スタイルの選択肢
  const base = doc.theme?.base;
  let custom = null;
  if (typeof base === 'string' && !builtinThemes().includes(base)) {
    // 同梱テーマでなければ、ワークスペースの themes/<id>.theme.yaml を探す (仕様 6.2)
    const r = loadCustomTheme(base, themeDirs);
    if (r.errors.length) for (const m of r.errors) err('theme', `テーマ ${base}: ${m}`, { path: '/theme/base' });
    else if (!r.theme) err('theme', `テーマがありません: ${base} (同梱: ${builtinThemes().join(' ')}。自作テーマは themes/${base}.theme.yaml)`, { path: '/theme/base' });
    custom = r.theme;
  }
  // 部品ごとの既定 (自作テーマの parts → 文書の theme.parts)。当てた文書でブロックを検証する
  for (const m of checkPartDefaults(custom?.parts, catalog)) err('theme', `テーマ ${base}: ${m}`, { path: '/theme/base' });
  for (const m of checkPartDefaults(doc.theme?.parts, catalog)) err('theme', m, { path: '/theme/parts' });
  doc = applyPartDefaults(doc, catalog, resolvePartDefaults(doc, custom));
  if (doc.theme?.tokens && typeof doc.theme.tokens === 'object') {
    for (const m of checkTokens(doc.theme.tokens).errors) err('token', m, { path: '/theme/tokens' });
  }
  const coverImage = doc.theme?.style?.coverImage;
  if (typeof coverImage === 'string') {
    usedAssets.add(coverImage);
    if (!Object.prototype.hasOwnProperty.call(assets, coverImage)) err('asset', `assets にない名前です: ${coverImage}`, { path: '/theme/style/coverImage' });
  }
  if (doc.theme?.style?.cover === 'image' && !coverImage) err('theme', 'cover: image には coverImage (assets の名前) が必要です', { path: '/theme/style' });

  // 3. 版と承認 (仕様 16.1, 16.2)
  const meta = doc.meta && typeof doc.meta === 'object' ? doc.meta : {};
  const revs = Array.isArray(meta.revisions) ? meta.revisions : null;
  if (revs && revs.length && !meta.version) err('formal', 'revisions があるときは meta.version (文書の版) を書いてください', { path: '/meta/version' });
  if (revs && revs.length && meta.version && revs[0]?.version !== meta.version) {
    err('formal', `meta.version (${meta.version}) と、改訂履歴の先頭 (${revs[0]?.version}) が一致しません。新しい版を revisions の先頭に書いてください`, { path: '/meta/revisions/0' });
  }
  if (meta.status === 'final') {
    if (!meta.version) err('formal', 'final の文書には meta.version (文書の版) が必要です', { path: '/meta/status' });
    else if (!(meta.approvals || []).some((a) => a && a.version === meta.version)) {
      err('formal', `final の文書には、今の版 (${meta.version}) の承認が approvals に必要です`, { path: '/meta/approvals' });
    }
  }

  // 4. ブロック
  const ids = new Map();       // id → path
  const refs = [];             // { id, empty, from, path }
  const placeholders = [];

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
      err('unknown-part', `カタログにない部品です: ${b.part}${b.part.startsWith('x-') ? ` (自作部品は parts/${b.part.slice(2)}.part.yaml に置きます)` : GONE_PARTS[b.part] ? ` (代わりに ${GONE_PARTS[b.part]} を使います)` : ''}`, where);
      return;
    }
    // 型ごとに置ける場所
    if (typeRules) {
      if (depth === 0 && typeRules.top && !typeRules.top.includes(b.part)) {
        err('placement', `${doc.type} の body の最上位に置けるのは ${typeRules.top.join(' / ')} だけです (${b.part})`, where);
      }
      if (depth > 0 && part.topOnly) err('placement', `${b.part} は body の最上位にだけ置けます (${parent?.id} の中)`, where);
      if ((typeRules.forbid || []).includes(b.part)) err('placement', `${doc.type} では ${b.part} を使えません`, where);
      if (part.parents && depth > 0 && !part.parents.includes(parent?.part)) {
        err('placement', `${b.part} は body の最上位か、${part.parents.join(' / ')} の中にだけ置けます (${parent?.part} の中)`, where);
      }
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
    const data = partData(b);
    const v = part.custom ? customValidator(part) : partValidator(part);
    const dataOk = v(data);
    if (!dataOk) {
      // 名前の言い換え (desc → text など) は、正しい名前を添えて知らせる
      const fixes = part.custom ? [] : tidyBlock({ ...b, children: undefined }, catalog).fixed;
      const hint = (e) => {
        if (e.keyword !== 'additionalProperties') return '';
        const key = [...e.instancePath.split('/').slice(1), e.params.additionalProperty].join('.');
        if (key === 'data') return ' (data で包まず、ブロックに直接書きます)';
        const hit = fixes.find((f) => f.startsWith(`${b.id}: ${key} → `));
        return hit ? ` (${hit.split(' → ')[1]} と書きます)` : '';
      };
      for (const e of v.errors) err('part-data', `${b.part}: ${ajvMessage({ ...e, instancePath: p + e.instancePath })}${hint(e)}`, where);
    }
    // 自作部品: 値を入れて展開した骨組みが、同梱の部品として正しいか (文書の外への参照は外側で調べる)
    if (part.custom && dataOk) {
      const sub = validate({ jhdoc: 1, type: 'document', catalog: catalog.version, meta: { title: b.part }, ...(doc.assets ? { assets: doc.assets } : {}), body: expandCustom(part, b) }, catalog, { baseDir });
      for (const e of sub.errors) if (e.code !== 'broken-ref' && e.code !== 'asset') err(e.code, `${b.part}: ${e.message}`, where);
    }
    const schema = partDataSchema(part);
    // インライン記法の中の参照、長すぎる文
    for (const { v: text, ptr } of markupText(part, data)) {
      const nodes = parseInline(text);
      for (const r of collectRefs(nodes)) refs.push({ ...r, from: b.id, path: p });
      for (const m of mathErrors(nodes)) err('data', `${b.part}: 数式: ${m}`, where);
      const limit = LONG_LIMITS[b.part];
      if (limit && text.length > limit) warn('long', `${b.part} の文が長すぎます (${text.length} 文字、目安 ${limit} 文字)${ptr ? ` ${ptr}` : ''}`, where);
    }
    // 手順・チェック項目の id (x-jh-id) も文書全体で一意
    eachMarked(schema, data, schema, (s) => s['x-jh-id'] === true, (sub, _s, ptr) => {
      if (ids.has(sub)) err('duplicate-id', `id が重複しています: ${sub} (${ids.get(sub)} と ${p}${ptr})`, where);
      else ids.set(sub, `${p}${ptr}`);
    });
    // 画像
    for (const name of assetNames(part, data)) {
      usedAssets.add(name);
      if (!Object.prototype.hasOwnProperty.call(assets, name)) err('asset', `assets にない名前です: ${name}`, where);
    }
    // 図の部品の中の参照 (部品ごとの check.js)
    if (dataOk && part.check) {
      for (const m of part.check(data)) err('data', `${b.part}: ${m}`, where);
    }
    if (b.part === 'placeholder' && !b.hidden) placeholders.push(where);
  });

  // 5. 参照と番号
  const style = resolveStyle(doc, custom);
  const numbers = computeNumbers(doc, catalog, { numbering: style.numbering }).map;
  for (const r of refs) {
    if (!ids.has(r.id)) err('broken-ref', `参照先のブロックがありません: #${r.id}`, { id: r.from, path: r.path });
    else if (r.empty && !numbers.has(r.id)) err('broken-ref', `番号の付かないブロックを番号で参照しています: [](#${r.id})。caption を付けるか、リンクの文字を書いてください`, { id: r.from, path: r.path });
  }
  if (meta.status === 'final') {
    for (const w of placeholders) err('placeholder', 'final の文書に未記入の場所 (placeholder) が残っています', w);
  } else {
    for (const w of placeholders) warn('placeholder', '未記入の場所 (placeholder) が残っています', w);
  }
  // 6. AI (と人) への頼み (requests)。描画には出ないが、残っている頼みは注意に出す
  if (Array.isArray(doc.requests)) {
    const seen = new Set();
    doc.requests.forEach((q, i) => {
      if (!q || typeof q !== 'object') return;
      const p = `/requests/${i}`;
      if (seen.has(q.id)) err('duplicate-id', `頼みの id が重複しています: ${q.id}`, { path: p });
      seen.add(q.id);
      if (typeof q.target === 'string' && !ids.has(q.target)) {
        warn('request', `頼みの対象のブロックがありません: ${q.target} (${q.id})`, { path: p, request: q.id });
      } else if (q.status === 'open') {
        warn('request', `残っている頼み (${q.id}): ${q.quote ? `「${q.quote}」について: ` : ''}${q.text}`, { id: q.target, path: p, request: q.id, ...(q.field ? { field: q.field } : {}) });
      }
    });
  }
  if (doc.type === 'document') structureWarnings(doc, catalog, warn);
  // 題には記法を使えない。参照だけは文字にして出すが、指す先がなければ消えるので知らせる
  walkBlocks(doc, catalog, (b, { path: p }) => {
    if ((b.part !== 'section' && b.part !== 'slide') || b.hidden || typeof b.title !== 'string') return;
    for (const m of b.title.matchAll(/\[[^\]]*\]\(#([a-z0-9][a-z0-9-]*)\)/g)) warn('title', ids.has(m[1]) ? `題に参照が書かれています。参照は lead か本文に書いてください: ${m[0]}` : `題の参照の指す先がありません (描画では消えます): ${m[0]}`, { id: b.id, part: b.part, path: p });
  });
  // 要点の根拠は、文書にあるブロックを指す。重みの崩れは、要点を決めた文書でだけ注意にする (前からある文書を注意だらけにしない)
  (doc.meta?.focus?.points || []).forEach((p, i) => { if (p?.at && !ids.has(p.at)) err('ref', `要点 ${i + 1} の根拠 (at) のブロックがありません: ${p.at}`, { path: `/meta/focus/points/${i}/at` }); });
  if (doc.meta?.focus && !errors.length) for (const x of skim(doc, catalog).issues) warn('focus', x.message, x.id ? { id: x.id } : { path: '/meta/focus' });
  walkBlocks(doc, catalog, (b, { path: p }) => {
    if (b.part === 'revision-history' && !(revs && revs.length)) warn('formal', 'revision-history がありますが meta.revisions が空です', { id: b.id, part: b.part, path: p });
  });

  // 6. assets のファイル
  for (const [name, rel] of Object.entries(assets)) {
    if (typeof rel !== 'string') continue;
    if (env().path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) { err('asset', `assets は文書からの相対パスで書いてください: ${name}`, { path: `/assets/${name}` }); continue; }
    if (!baseDir) continue;
    const exists = env().exists(env().path.resolve(baseDir, rel));
    if (!exists && usedAssets.has(name)) err('asset', `assets のファイルがありません: ${name} (${rel})`, { path: `/assets/${name}` });
    else if (!exists) warn('asset', `assets のファイルがありません (使われていないので描画は続けます): ${name} (${rel})`, { path: `/assets/${name}` });
  }
  for (const name of Object.keys(assets)) {
    if (!usedAssets.has(name)) warn('asset', `使われていない assets です: ${name}`, { path: `/assets/${name}` });
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** 章の組み立ての注意 (仕様 14.4 の structure) */
function structureWarnings(doc, catalog, warn) {
  walkBlocks(doc, catalog, (b, { path: p, depth }) => {
    if (b.part !== 'section' || b.hidden) return;
    const kids = (Array.isArray(b.children) ? b.children : []).filter((c) => c && !c.hidden);
    const subs = kids.filter((c) => c.part === 'section');
    const where = { id: b.id, part: b.part, path: p };
    if (!kids.length || kids.length === subs.length && !subs.length) warn('structure', `章に本文がありません: ${b.title ?? b.id}`, where);
    if (subs.length === 1) warn('structure', `節が 1 つだけの階層です (${subs[0].id})。分けないか、2 つ以上にしてください`, where);
    if (depth >= 3) warn('structure', `章の深さが 4 以上です: ${b.title ?? b.id}`, where);
  });
}

/** 互換のため: 図表番号だけの Map (id → 「図 1」など) */
export function numberBlocks(doc, catalog) {
  const out = new Map();
  for (const [id, n] of computeNumbers(doc, catalog, { numbering: resolveStyle(doc).numbering }).map) out.set(id, n.ref);
  return out;
}
