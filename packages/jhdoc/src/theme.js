// テーマとトークン (仕様 6 章)。
//
// テーマは themes/*.css (jh-presentation から移したもの) をそのまま使う。
// 文書から変えられるのはトークン (CSS 変数) だけ。上書きできる名前は default テーマの :root にある変数で、
// 値は種類 (色・フォント・長さ) ごとの形に限る。url( や ; } を含む値は CSS を差し込めるので拒否する。
import { env } from './env.js';
import { parseSource } from './load.js';

/** 同梱テーマの id の一覧 */
export function builtinThemes() {
  return env().pkgList('themes').filter((f) => f.endsWith('.css')).map((f) => f.slice(0, -4)).sort();
}

/**
 * 選ぶ画面に出す同梱テーマ (出す順)。
 * dark は jh-dark、mono は jh-paper と役割が重なるので出さない。ただし、使っている文書が壊れないようにテーマ自体は残す
 */
const SELECTABLE = ['default', 'jh-light', 'jh-dark', 'jh-paper', 'jh-old-paper', 'jh-washi', 'jh-kakejiku', 'corporate', 'pop'];
const UNLISTED = ['dark', 'mono'];

/** 新しく選べる同梱テーマの id の一覧。SELECTABLE に書き忘れたテーマは最後に出す */
export function selectableThemes() {
  const all = builtinThemes();
  return [...SELECTABLE.filter((id) => all.includes(id)), ...all.filter((id) => !SELECTABLE.includes(id) && !UNLISTED.includes(id))];
}

let tokenCache = null;
/** 上書きできるトークン名 → 種類 ('color' | 'font' | 'length') */
export function tokenKinds() {
  if (tokenCache) return tokenCache;
  const css = env().pkgText('themes', 'default.css');
  const root = (/:root\s*\{([\s\S]*?)\}/.exec(css) || [])[1] || '';
  const kinds = {};
  for (const m of root.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const [, name, value] = m;
    if (name.startsWith('font-')) kinds[name] = 'font';
    else if (/^-?\d+(\.\d+)?px$/.test(value.trim())) kinds[name] = 'length';
    else kinds[name] = 'color';
  }
  tokenCache = kinds;
  return kinds;
}

// 仕様の名前と、テーマの変数名の違いを埋める
export const TOKEN_ALIASES = { 'font-body': 'font-sans' };

const COLOR_RE = /^(#[0-9a-f]{3}|#[0-9a-f]{4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\(\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*(,\s*(0|1|0?\.\d+|\d{1,3}%)\s*)?\))$/i;
// フォント名の並び: 引用符で囲んだ名前か、文字・数字・空白・- の名前を , で区切る
const FONT_ITEM = String.raw`(?:"[^"\\;{}<>]+"|'[^'\\;{}<>]+'|[\p{L}\p{N}][\p{L}\p{N} _-]*)`;
const FONT_RE = new RegExp(`^\\s*${FONT_ITEM}(\\s*,\\s*${FONT_ITEM})*\\s*$`, 'u');
const LENGTH_RE = /^\d+(\.\d+)?(px|em|rem|%)?$/;
const DANGEROUS = /url\(|expression\(|[;{}<>\\]|\/\*|@import/i;

/**
 * トークンを検証して、出力する CSS 変数の一覧にする。
 * @returns {{ vars: Array<[string, string]>, errors: string[] }}
 */
export function checkTokens(tokens) {
  const kinds = tokenKinds();
  const vars = [];
  const errors = [];
  for (const [rawName, rawValue] of Object.entries(tokens || {})) {
    const name = TOKEN_ALIASES[rawName] || rawName;
    const value = String(rawValue);
    const kind = kinds[name];
    if (!kind) { errors.push(`上書きできないトークンです: ${rawName} (使えるもの: ${Object.keys(kinds).concat(Object.keys(TOKEN_ALIASES)).sort().join(' ')})`); continue; }
    if (DANGEROUS.test(value)) { errors.push(`トークン ${rawName} の値に使えない文字があります: ${value}`); continue; }
    const ok = kind === 'color' ? COLOR_RE.test(value.trim()) : kind === 'font' ? FONT_RE.test(value) : LENGTH_RE.test(value.trim());
    if (!ok) {
      const want = { color: '色 (#rgb / #rrggbb / rgb() / rgba())', font: 'フォント名の並び', length: '長さ (例: 16px)' }[kind];
      errors.push(`トークン ${rawName} の値は${want}で書いてください: ${value}`);
      continue;
    }
    vars.push([name, value.trim()]);
  }
  return { vars, errors };
}

// ---------------------------------------------------------------------------
// 自作テーマ (仕様 6.2): themes/<id>.theme.yaml。CSS は書けず、同梱テーマの上にスタイルの選択肢とトークンを重ねる
//   { id, label, base, style?, tokens?, parts?, logo?, assets? }  (parts: 部品ごとの既定。中身は検証で調べる)
// ---------------------------------------------------------------------------
const CUSTOM_KEYS = ['id', 'label', 'base', 'style', 'tokens', 'parts', 'logo', 'assets'];
export const STYLE_VALUES = {
  heading: ['plain', 'underline', 'band', 'bar', 'numbered-box'], card: ['flat', 'shadow', 'outline', 'tint'],
  table: ['lined', 'striped', 'grid', 'minimal'], density: ['compact', 'normal', 'relaxed'], radius: ['none', 'small', 'large'],
  cover: ['classic', 'band', 'split', 'image', 'minimal'], numbering: ['decimal', 'chapter', 'none'], width: ['narrow', 'normal', 'wide'],
};
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LOGO_TYPES = { '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** 自作テーマの中身を調べる。@returns {string[]} 誤りの文 */
export function checkCustomTheme(t, { dir } = {}) {
  const { path, exists } = env();
  const out = [];
  if (!t || typeof t !== 'object' || Array.isArray(t)) return ['テーマはキーと値の組にしてください'];
  for (const k of Object.keys(t)) if (!CUSTOM_KEYS.includes(k)) out.push(`使えないキーがあります: ${k} (CSS は書けません。style と tokens で変えます)`);
  if (typeof t.id !== 'string' || !NAME_RE.test(t.id)) out.push('id は英小文字・数字・- で書いてください');
  else if (builtinThemes().includes(t.id)) out.push(`同梱テーマと同じ id は使えません: ${t.id}`);
  if (t.label != null && typeof t.label !== 'string') out.push('label は文字にしてください');
  if (!builtinThemes().includes(t.base)) out.push(`base は同梱テーマのどれかです: ${builtinThemes().join(' / ')}`);
  if (t.style != null) {
    if (typeof t.style !== 'object' || Array.isArray(t.style)) out.push('style はキーと値の組にしてください');
    else for (const [k, v] of Object.entries(t.style)) {
      if (!STYLE_VALUES[k]) out.push(`style に使えないキーがあります: ${k}`);
      else if (!STYLE_VALUES[k].includes(v)) out.push(`style.${k} は ${STYLE_VALUES[k].join(' / ')} のどれかです`);
    }
  }
  if (t.parts != null && (typeof t.parts !== 'object' || Array.isArray(t.parts))) out.push('parts はキーと値の組にしてください (部品ごとの既定)');
  if (t.tokens != null) {
    if (typeof t.tokens !== 'object' || Array.isArray(t.tokens)) out.push('tokens はキーと値の組にしてください');
    else out.push(...checkTokens(t.tokens).errors);
  }
  if (t.assets != null) {
    if (typeof t.assets !== 'object' || Array.isArray(t.assets)) out.push('assets はキーと値の組にしてください');
    else for (const [k, v] of Object.entries(t.assets)) {
      if (!NAME_RE.test(k)) out.push(`assets の名前は英小文字・数字・- で書いてください: ${k}`);
      if (typeof v !== 'string' || path.isAbsolute(v) || /^[a-z]+:/i.test(v)) out.push(`assets はテーマのファイルからの相対パスで書いてください: ${k}`);
      else if (!LOGO_TYPES[path.extname(v).toLowerCase()]) out.push(`assets に使えない画像の形式です: ${v}`);
      else if (dir && !exists(path.resolve(dir, v))) out.push(`assets のファイルがありません: ${v}`);
    }
  }
  if (t.logo != null && !(t.assets && Object.prototype.hasOwnProperty.call(t.assets, t.logo))) out.push(`logo は assets の名前にしてください: ${t.logo}`);
  return out;
}

/**
 * 自作テーマを探して読む。themeDirs のフォルダの <id>.theme.yaml (先に見つかったもの)
 * @returns {{ theme: object|null, file?: string, errors: string[] }}
 */
export function loadCustomTheme(id, themeDirs = []) {
  if (typeof id !== 'string' || !NAME_RE.test(id)) return { theme: null, errors: [] };
  const { path, exists, readText } = env();
  for (const dir of themeDirs) {
    const file = path.join(dir, `${id}.theme.yaml`);
    if (!exists(file)) continue;
    let t;
    try { t = parseSource(readText(file)); } catch (e) {
      return { theme: null, file, errors: [`テーマのファイルを読めません: ${e.message.split('\n')[0]}`] };
    }
    const errors = checkCustomTheme(t, { dir: path.dirname(file) });
    if (!errors.length && t.id !== id) errors.push(`ファイル名とテーマの id が違います: ${t.id}`);
    return { theme: errors.length ? null : { ...t, dir: path.dirname(file), file }, file, errors };
  }
  return { theme: null, errors: [] };
}

/** 自作テーマのロゴを data URI にする (無ければ '') */
export function customThemeLogo(theme) {
  if (!theme || !theme.logo) return '';
  const { path, readBase64 } = env();
  const f = path.resolve(theme.dir, theme.assets[theme.logo]);
  return `data:${LOGO_TYPES[path.extname(f).toLowerCase()]};base64,${readBase64(f)}`;
}

/** テーマ CSS (カスケードレイヤーに入れる)。default は全テーマの土台 */
export function themeCss(name, read = (...p) => env().pkgText(...p)) {
  const base = `@layer theme-base {\n${read('themes', 'default.css')}\n}`;
  if (!name || name === 'default') return base;
  if (!builtinThemes().includes(name)) throw new Error(`テーマがありません: ${name}`);
  return `${base}\n@layer theme {\n${read('themes', name + '.css')}\n}`;
}
