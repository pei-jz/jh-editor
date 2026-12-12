// 書き方のゆれを、決まった形に直す (MCP の patch_doc が、書き込む前に AI の書いたブロックへ当てる)。
//
// 部品のデータの決まりは 1 つ: 題は title、並べる項目の名前は label、説明は text。図のデータも包まずにブロックへ直接書く。
// AI は似た名前 (desc・detail・name など) を書きがちなので、意味が 1 つに決まるものだけを直し、何を直したかを返す。
// 部品が知っているキーには触らない。決まらないものはそのまま残し、検証の誤りとして知らせる。
import { partDataSchema } from './schema-util.js';

// 正しい名前 → 書きがちな名前 (左から順に探す)
const ALIASES = {
  text: ['desc', 'description', 'detail', 'details', 'body', 'note', 'content', 'md', 'markdown', 'message', 'help', 'explanation'],
  label: ['name', 'title', 'term', 'what', 'heading'],
  title: ['label', 'heading', 'name'],
  lang: ['shell', 'language'],
  values: ['data'],
  on: ['flow', 'focus', 'edge', 'edges', 'at', 'show'],
  due: ['deadline'],
  owner: ['assignee'],
};
/** なくした部品と、代わりの書き方 (検証の誤りに添える) */
export const GONE_PARTS = {
  deflist: '2 列の table (columns は省ける)', quote: 'markdown の「> 」', stat: 'stats (items に 1 つ)', heading: 'section か card の title',
  command: 'code (lang: powershell など)', terminal: 'code (expect に結果)', 'system-map': 'diagram', stack3d: 'layers (view: 3d)', 'screen-layers': 'layers (view: screen)',
};

/** 使えないキー key が、props のどのキーの言い換えか。なければ null */
export function aliasOf(key, props) {
  if (!props || props[key]) return null;
  return Object.keys(ALIASES).find((k) => props[k] && ALIASES[k].includes(key)) || null;
}

const follow = (s, root) => (s && s.$ref ? s.$ref.slice(2).split('/').reduce((o, k) => (o ? o[k] : undefined), root) : s);

/** スキーマに沿って値をたどり、オブジェクトのキーを直した写しを返す */
function fix(schema0, value, root, path, fixed) {
  let schema = follow(schema0, root);
  if (!schema || value === null || typeof value !== 'object') return value;
  const alts = schema.anyOf || schema.oneOf;
  if (alts) schema = alts.map((a) => follow(a, root)).find((a) => a && a.type === (Array.isArray(value) ? 'array' : 'object')) || schema;
  if (Array.isArray(value)) return schema.items ? value.map((v, i) => fix(schema.items, v, root, `${path}.${i}`, fixed)) : value;
  const props = schema.properties;
  if (!props) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const real = aliasOf(k, props);
    const to = real && !(real in value) && !(real in out) ? real : k;
    if (to !== k) fixed.push(`${path ? path + '.' : ''}${k} → ${to}`);
    out[to] = props[to] ? fix(props[to], v, root, `${path ? path + '.' : ''}${to}`, fixed) : v;
  }
  return out;
}

const COMMON = ['id', 'part', 'variant', 'step', 'hidden', 'note', 'caption', 'children'];

/**
 * ブロック (と中のブロック) の書き方を直す。
 * @returns {{ block: object, fixed: string[] }} fixed: 直したことの一覧 (「b1: items.0.desc → text」の形)
 */
export function tidyBlock(block, catalog) {
  const fixed = [];
  const one = (b) => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return b;
    const part = catalog.parts.get(b.part);
    if (!part || part.custom) return b;
    const schema = partDataSchema(part), props = schema.properties || {}, notes = [];
    let src = b;
    if (b.data && typeof b.data === 'object' && !Array.isArray(b.data) && !props.data) {
      const { data, ...rest } = b;
      src = { ...rest, ...Object.fromEntries(Object.entries(data).filter(([k]) => !(k in rest))) };
      notes.push('data の中身をブロックに直接書く形にした');
    }
    const own = {}, common = {};
    for (const [k, v] of Object.entries(src)) (COMMON.includes(k) ? common : own)[k] = v; // 共通の note は書く人の覚え書きなので、説明とは見なさない
    const data = fix(schema, own, schema, '', notes);
    for (const n of notes) fixed.push(`${b.id}: ${n}`);
    const out = { ...common, ...data };
    for (const slot of ['children', ...(part.slots || [])]) if (Array.isArray(out[slot])) out[slot] = out[slot].map(one);
    return out;
  };
  return { block: one(block), fixed };
}
