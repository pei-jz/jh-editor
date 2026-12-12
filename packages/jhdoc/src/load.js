// 元データ (.jhdoc。前の名前 .jhdoc.yaml / .jhdoc.json も) を読む。
//
// YAML は「JSON に変換できる範囲」だけを受け付ける。アンカー・エイリアス・タグは拒否する (仕様 2 章)。
// 重複したキーも yaml パッケージの既定でエラーになる。
import { env } from './env.js';
import { parseDocument, visit, isAlias, isNode, isScalar } from 'yaml';
import { sourceFromHtml, applyEditsToDoc } from './container.js';

/** 読み込みの誤り。errors には検証と同じ形の誤りを入れる */
export class LoadError extends Error {
  constructor(errors) {
    super(errors.map((e) => e.message).join('\n'));
    this.errors = errors;
  }
}

function lineOf(src, offset) {
  if (offset == null) return undefined;
  let line = 1;
  for (let i = 0; i < offset && i < src.length; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

/**
 * 文字列から読む。
 * @param {string} src
 * @param {{ format?: 'yaml'|'json' }} [opts]
 * @returns {object} 元データ (JSON と同じ形)
 */
export function parseSource(src, { format = 'yaml' } = {}) {
  const text = String(src).charCodeAt(0) === 0xfeff ? String(src).slice(1) : String(src); // BOM を外す
  if (format === 'json') {
    try { return JSON.parse(text); } catch (e) {
      throw new LoadError([{ code: 'syntax', message: `JSON を読めません: ${e.message}` }]);
    }
  }
  const doc = parseDocument(text, { version: '1.2', schema: 'core', merge: false, uniqueKeys: true, prettyErrors: true });
  const errors = [];
  for (const e of doc.errors) {
    errors.push({ code: 'syntax', line: e.linePos?.[0]?.line, message: `YAML を読めません: ${e.message.split('\n')[0]}` });
  }
  if (!errors.length) {
    visit(doc, {
      Alias(_, node) {
        errors.push({ code: 'yaml-feature', line: lineOf(text, node.range?.[0]), message: `エイリアス (*${node.source}) は使えません。値をそのまま書いてください` });
      },
      Node(_, node) {
        if (!isNode(node) || isAlias(node)) return;
        if (node.anchor) errors.push({ code: 'yaml-feature', line: lineOf(text, node.range?.[0]), message: `アンカー (&${node.anchor}) は使えません` });
        if (node.tag) errors.push({ code: 'yaml-feature', line: lineOf(text, node.range?.[0]), message: `タグ (${node.tag}) は使えません` });
      },
    });
  }
  // キーは文字列だけ (JSON に変換できる範囲)
  if (!errors.length) {
    visit(doc, {
      Pair(_, pair) {
        if (!isScalar(pair.key) || typeof pair.key.value !== 'string') {
          errors.push({ code: 'yaml-feature', line: lineOf(text, pair.key?.range?.[0]), message: `キーは文字で書いてください: ${String(pair.key?.value ?? pair.key)}` });
        }
      },
    });
  }
  if (errors.length) throw new LoadError(errors);
  return doc.toJS({ maxAliasCount: 0 });
}

/** ファイルから読む。拡張子が .json なら JSON として、.html なら埋めた原文 (と、ブラウザで直した文言) を読む */
export function loadFile(file) {
  const src = env().readText(file);
  if (/\.html?$/i.test(file)) {
    const s = sourceFromHtml(src);
    if (!s) throw new LoadError([{ code: 'syntax', message: 'この HTML には JH Doc の原文が入っていません' }]);
    return applyEditsToDoc(parseSource(s.text, { format: s.format }), s.edits);
  }
  return parseSource(src, { format: /\.json$/i.test(file) ? 'json' : 'yaml' });
}
