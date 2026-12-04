// テーマとトークン (仕様 6 章)。
//
// テーマは themes/*.css (jh-presentation から移したもの) をそのまま使う。
// 文書から変えられるのはトークン (CSS 変数) だけ。上書きできる名前は default テーマの :root にある変数で、
// 値は種類 (色・フォント・長さ) ごとの形に限る。url( や ; } を含む値は CSS を差し込めるので拒否する。
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from './paths.js';

export const THEMES_DIR = path.join(PKG_ROOT, 'themes');

/** 同梱テーマの id の一覧 */
export function builtinThemes() {
  return fs.readdirSync(THEMES_DIR).filter((f) => f.endsWith('.css')).map((f) => f.slice(0, -4)).sort();
}

let tokenCache = null;
/** 上書きできるトークン名 → 種類 ('color' | 'font' | 'length') */
export function tokenKinds() {
  if (tokenCache) return tokenCache;
  const css = fs.readFileSync(path.join(THEMES_DIR, 'default.css'), 'utf8');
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

/** テーマ CSS (カスケードレイヤーに入れる)。default は全テーマの土台 */
export function themeCss(name) {
  const base = `@layer theme-base {\n${fs.readFileSync(path.join(THEMES_DIR, 'default.css'), 'utf8')}\n}`;
  if (!name || name === 'default') return base;
  if (!builtinThemes().includes(name)) throw new Error(`テーマがありません: ${name}`);
  return `${base}\n@layer theme {\n${fs.readFileSync(path.join(THEMES_DIR, name + '.css'), 'utf8')}\n}`;
}
