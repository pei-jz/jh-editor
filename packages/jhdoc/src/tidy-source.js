// 原文 (YAML) 全体の書き方のゆれを直す。AI が文書を丸ごと書いたときに使う (エディタの新規作成)
import { stringify } from 'yaml';
import { parseSource } from './load.js';
import { tidyBlock } from './tidy.js';

/** @returns {{ text: string, fixed: string[] }} 直す所がなければ (読めないときも) 原文のまま */
export function tidySource(text, catalog) {
  let doc;
  try { doc = parseSource(text); } catch { return { text, fixed: [] }; } // 読めない理由は検証が知らせる
  if (!Array.isArray(doc?.body)) return { text, fixed: [] };
  const fixed = [];
  const body = doc.body.map((b) => { const t = tidyBlock(b, catalog); fixed.push(...t.fixed); return t.block; });
  return fixed.length ? { text: stringify({ ...doc, body }, { lineWidth: 0, flowCollectionPadding: false }), fixed } : { text, fixed };
}
