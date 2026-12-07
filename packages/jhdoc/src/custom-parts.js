// 自作部品 (x-<名前>): ワークスペースの parts/<名前>.part.yaml。
//
// 同梱の部品を組み合わせた骨組み (template) と、そこへ差し込む値 (params) だけを書ける。
// HTML / CSS / JS は書けないので、出力の安全さと見た目の決まりは同梱の部品のまま保たれる。
//
//   name: decision                 # 文書からは part: x-decision で使う
//   label: 決定事項
//   use: 決めたことと理由を対で示す
//   params:
//     what: { label: 決めたこと, required: true }
//     why:  { label: 理由 }
//   template:                      # 同梱の部品だけ。{{what}} の所に値が入る
//     - id: box
//       part: card
//       variant: accent
//       title: "{{what}}"
//       body: "**理由**: {{why}}"
//
// 文書の側: { id: d1, part: x-decision, what: ..., why: ... }。値は文字だけ (インライン記法を書ける)。
// 描くときは骨組みのブロックに展開する (id は d1--box のように、使う側の id を頭に付ける)。
// 値がまるごと 1 つの {{名前}} の欄は、エディタの「文字を編集」からその値を直せる (customAliases)。
import { env } from './env.js';
import { parseSource } from './load.js';

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,30}$/;
const PARAM_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,30}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,30}$/;
const KEYS = ['name', 'label', 'use', 'params', 'template'];
const PARAM_KEYS = ['label', 'required'];
// 骨組みに入れられない部品 (章立て・スライド・目次は文書の側で組む。番号の付く図も入れない)
const FORBID = new Set(['section', 'slide', 'toc', 'revision-history', 'placeholder']);
export const ALIAS_SEP = '--';
const DROP = Symbol('drop');
const WHOLE_RE = /^\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}$/;
const ANY_RE = /\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g;

/** 骨組みの中の {{名前}} をすべて集める */
function placeholders(v, out = new Set()) {
  if (typeof v === 'string') for (const m of v.matchAll(ANY_RE)) out.add(m[1]);
  else if (Array.isArray(v)) v.forEach((x) => placeholders(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => placeholders(x, out));
  return out;
}

/** 自作部品の中身を調べる。@returns {string[]} 誤りの文 */
export function checkCustomPart(def, catalog) {
  const out = [];
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['自作部品はキーと値の組にしてください'];
  for (const k of Object.keys(def)) if (!KEYS.includes(k)) out.push(`使えないキーがあります: ${k} (HTML・CSS は書けません。template に同梱の部品を並べます)`);
  if (typeof def.name !== 'string' || !NAME_RE.test(def.name)) out.push('name は英小文字・数字・- で書いてください (文書からは x-<name> で使う)');
  if (def.label != null && typeof def.label !== 'string') out.push('label は文字にしてください');
  if (def.use != null && typeof def.use !== 'string') out.push('use は文字にしてください');
  const params = def.params == null ? {} : def.params;
  if (typeof params !== 'object' || Array.isArray(params)) out.push('params はキーと値の組にしてください');
  else for (const [k, p] of Object.entries(params)) {
    if (!PARAM_RE.test(k) || ['id', 'part', 'variant', 'step', 'hidden', 'note', 'children'].includes(k)) out.push(`params の名前に使えません: ${k}`);
    if (p != null && (typeof p !== 'object' || Array.isArray(p))) { out.push(`params.${k} はキーと値の組にしてください`); continue; }
    for (const pk of Object.keys(p || {})) if (!PARAM_KEYS.includes(pk)) out.push(`params.${k} に使えないキーがあります: ${pk} (label / required)`);
  }
  if (!Array.isArray(def.template) || !def.template.length) {
    out.push('template に同梱の部品のブロックを 1 つ以上書いてください');
    return out;
  }
  const ids = new Set();
  const visit = (list, where) => list.forEach((b, i) => {
    const at = `${where}[${i}]`;
    if (!b || typeof b !== 'object' || Array.isArray(b)) { out.push(`${at} はブロックにしてください`); return; }
    if (typeof b.id !== 'string' || !ID_RE.test(b.id)) out.push(`${at}: id は英小文字・数字・- で書いてください`);
    else if (ids.has(b.id)) out.push(`${at}: id が重複しています: ${b.id}`);
    else ids.add(b.id);
    if (typeof b.part !== 'string' || !catalog.parts.has(b.part) || catalog.parts.get(b.part).custom) out.push(`${at}: 同梱の部品だけを使えます: ${b.part}`);
    else if (FORBID.has(b.part)) out.push(`${at}: ${b.part} は自作部品の中に入れられません`);
    if (b.caption != null) out.push(`${at}: 自作部品の中の図・表には caption (番号) を付けられません`);
    if (Array.isArray(b.children)) visit(b.children, `${at}.children`);
  });
  visit(def.template, 'template');
  const declared = new Set(Object.keys(params && typeof params === 'object' ? params : {}));
  for (const n of placeholders(def.template)) if (!declared.has(n)) out.push(`template の {{${n}}} が params にありません`);
  return out;
}

/**
 * parts/ のフォルダから自作部品を読む (先のフォルダのものが優先)。
 * @returns {{ parts: Map<string, object>, errors: Array<{ file: string, message: string }> }}
 */
export function loadCustomParts(catalog, partDirs = []) {
  const { path, listDir, readText } = env();
  const parts = new Map();
  const errors = [];
  for (const dir of partDirs) {
    for (const f of listDir(dir)) {
      const m = /^([a-z0-9][a-z0-9-]*)\.part\.ya?ml$/.exec(f);
      if (!m || parts.has(`x-${m[1]}`)) continue;
      const file = path.join(dir, f);
      let def;
      try { def = parseSource(readText(file)); } catch (e) {
        errors.push({ file, message: `自作部品のファイルを読めません: ${String(e.message).split('\n')[0]}` });
        continue;
      }
      const errs = checkCustomPart(def, catalog);
      if (!errs.length && def.name !== m[1]) errs.push(`ファイル名と name が違います: ${def.name}`);
      if (errs.length) { for (const message of errs) errors.push({ file, message }); continue; }
      parts.set(`x-${def.name}`, makePart(def, file));
    }
  }
  return { parts, errors };
}

/** カタログに載せる形にする (同梱の部品と同じ形。描画は骨組みを展開して子として描く) */
function makePart(def, file) {
  const params = def.params || {};
  const properties = {};
  for (const k of Object.keys(params)) properties[k] = { type: 'string', 'x-jh-edit': 'inline', 'x-jh-format': 'inline-markup' };
  const part = {
    name: `x-${def.name}`,
    custom: true,
    file,
    label: def.label || def.name,
    params,
    template: def.template,
    children: 'none',
    variants: [],
    caption: null,
    css: '',
    check: null,
    guide: { use: def.use || def.label || '' },
    schema: { type: 'object', properties, required: Object.keys(params).filter((k) => params[k] && params[k].required), additionalProperties: false },
    render(b, ctx) {
      return ctx.el('div', { root: true, class: 'jh-xpart' }, ctx.children({ children: expandCustom(part, b) }));
    },
  };
  return part;
}

/**
 * 同梱のカタログに、自作部品を足したカタログ。partDirs が空なら同梱のカタログをそのまま返す
 * @returns {{ catalog: object, errors: Array<{ file: string, message: string }> }}
 */
export function withCustomParts(catalog, partDirs = []) {
  if (!partDirs || !partDirs.length || catalog.customLoaded) return { catalog, errors: [] };
  const { parts, errors } = loadCustomParts(catalog, partDirs);
  if (!parts.size) return { catalog, errors };
  return { catalog: { ...catalog, parts: new Map([...catalog.parts, ...parts]), customLoaded: true }, errors };
}

/** 自作部品の値の検証 (ajv と同じ形の errors を返す関数) */
export function customValidator(part) {
  const fn = (data) => {
    const errors = [];
    const params = part.params || {};
    for (const k of Object.keys(data || {})) {
      if (!Object.prototype.hasOwnProperty.call(params, k)) errors.push({ instancePath: '', keyword: 'additionalProperties', params: { additionalProperty: k } });
      else if (typeof data[k] !== 'string') errors.push({ instancePath: `/${k}`, keyword: 'type', params: { type: 'string' } });
    }
    for (const [k, p] of Object.entries(params)) {
      if (p && p.required && (data == null || data[k] == null || data[k] === '')) errors.push({ instancePath: '', keyword: 'required', params: { missingProperty: k } });
    }
    fn.errors = errors;
    return !errors.length;
  };
  return fn;
}

/**
 * 骨組みを展開する。aliases を渡すと、値がまるごと {{名前}} の欄を { 展開した id|欄 → 名前 } に入れる
 */
export function expandCustom(part, block, aliases = null) {
  const values = block || {};
  const prefix = `${block.id}${ALIAS_SEP}`;
  const sub = (v, blockId, field) => {
    if (typeof v === 'string') {
      const whole = WHOLE_RE.exec(v);
      if (whole) {
        if (aliases && blockId) aliases.set(`${blockId}|${field}`, whole[1]);
        const x = values[whole[1]];
        return typeof x === 'string' && x !== '' ? x : DROP;
      }
      return v.replace(ANY_RE, (_, n) => (typeof values[n] === 'string' ? values[n] : ''));
    }
    if (Array.isArray(v)) {
      const out = [];
      v.forEach((x, i) => {
        const r = sub(x, blockId, field ? `${field}.${i}` : String(i));
        if (r !== DROP) out.push(r);
      });
      return out;
    }
    if (v && typeof v === 'object') {
      const isBlock = typeof v.part === 'string' && typeof v.id === 'string';
      const id = isBlock ? prefix + v.id : blockId;
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (isBlock && k === 'id') { out.id = id; continue; }
        if (isBlock && k === 'children') { out.children = sub(x, null, null); continue; }
        const r = sub(x, id, isBlock ? k : `${field}.${k}`);
        if (r !== DROP) out[k] = r;
      }
      return out;
    }
    return v;
  };
  return sub(part.template, null, null);
}

/**
 * 文書の中の自作部品の、直せる欄の対応: '展開した id|欄' → { id: 使う側の id, field: 値の名前 }
 */
export function customAliases(doc, catalog) {
  const out = new Map();
  const visit = (list) => {
    if (!Array.isArray(list)) return;
    for (const b of list) {
      if (!b || typeof b !== 'object') continue;
      const part = catalog.parts.get(b.part);
      if (part && part.custom && typeof b.id === 'string') {
        const m = new Map();
        expandCustom(part, b, m);
        for (const [k, param] of m) out.set(k, { id: b.id, field: param });
      }
      visit(b.children);
      for (const s of (part && part.slots) || []) visit(b[s]);
    }
  };
  visit(doc && doc.body);
  return out;
}

// ---------------------------------------------------------------------------
// 部品ごとの既定 (theme.parts / 自作テーマの parts)
//   parts:
//     callout: { variant: info }
//     table: { ... }
// 書けるのは見た目の選択だけ: variant と、部品のスキーマで選択肢 (enum) か真偽 (boolean) のキー。
// ブロックに書いた値が優先する。文字の中身は既定にできない
// ---------------------------------------------------------------------------

/** 部品の既定にできるキーと、その値の選択肢 ({ key: values[] | 'boolean' }) */
export function defaultableKeys(part) {
  const out = {};
  if (part.variants && part.variants.length) out.variant = part.variants;
  const props = (part.schema && part.schema.properties) || {};
  for (const [k, s] of Object.entries(props)) {
    if (!s || typeof s !== 'object') continue;
    if (Array.isArray(s.enum)) out[k] = s.enum;
    else if (s.type === 'boolean') out[k] = 'boolean';
  }
  return out;
}

/** 部品の既定を調べる。@returns {string[]} 誤りの文 */
export function checkPartDefaults(defs, catalog) {
  const out = [];
  if (defs == null) return out;
  if (typeof defs !== 'object' || Array.isArray(defs)) return ['parts はキーと値の組にしてください'];
  for (const [name, d] of Object.entries(defs)) {
    const part = catalog.parts.get(name);
    if (!part) { out.push(`parts: カタログにない部品です: ${name}`); continue; }
    if (!d || typeof d !== 'object' || Array.isArray(d)) { out.push(`parts.${name} はキーと値の組にしてください`); continue; }
    const keys = defaultableKeys(part);
    for (const [k, v] of Object.entries(d)) {
      const allowed = keys[k];
      if (!allowed) { out.push(`parts.${name}.${k} は既定にできません (${Object.keys(keys).join(' / ') || 'この部品には既定にできるキーがありません'})`); continue; }
      if (allowed === 'boolean' ? typeof v !== 'boolean' : !allowed.includes(v)) {
        out.push(`parts.${name}.${k} は ${allowed === 'boolean' ? 'true / false' : allowed.join(' / ')} のどれかです`);
      }
    }
  }
  return out;
}

/** 部品の既定を当てた文書 (元の文書は変えない)。defs は { 部品: { キー: 値 } } */
export function applyPartDefaults(doc, catalog, defs) {
  if (!defs || typeof defs !== 'object' || !Object.keys(defs).length) return doc;
  const visit = (list) => (Array.isArray(list) ? list.map((b) => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return b;
    const d = defs[b.part];
    const part = catalog.parts.get(b.part);
    let out = b;
    if (d && typeof d === 'object' && part) {
      const keys = defaultableKeys(part);
      out = { ...b };
      // 誤った既定 (選択肢にない値) は当てない (誤りは checkPartDefaults が 1 回だけ知らせる)
      for (const [k, v] of Object.entries(d)) {
        const allowed = keys[k];
        const ok = allowed && (allowed === 'boolean' ? typeof v === 'boolean' : allowed.includes(v));
        if (ok && out[k] === undefined) out[k] = v;
      }
    }
    if (Array.isArray(b.children)) out = { ...out, children: visit(b.children) };
    for (const s of (part && part.slots) || []) if (Array.isArray(b[s])) out = { ...out, [s]: visit(b[s]) };
    return out;
  }) : list);
  return { ...doc, body: visit(doc.body) };
}

/** 文書に効く部品の既定 (自作テーマの parts → 文書の theme.parts の順に重ねる) */
export function resolvePartDefaults(doc, custom) {
  const out = {};
  for (const src of [custom && custom.parts, doc && doc.theme && doc.theme.parts]) {
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    for (const [name, d] of Object.entries(src)) {
      if (d && typeof d === 'object' && !Array.isArray(d)) out[name] = { ...(out[name] || {}), ...d };
    }
  }
  return out;
}
