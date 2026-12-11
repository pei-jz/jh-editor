// ブラウザで本文を描く (render の draw: 'client')。HTML にはデータだけが入っていて、開いたときにここで描く。
//
// 束 (env-node.js の clientBundle) は、このモジュールと全部の部品の render.js を 1 つの script にしたもの。
// 実行部品 (components.js・diagrams.js など) より先に動き、描いた本文を置いてから、実行部品が図などを描き足す。
import { renderBodyMarkup } from './body.js';
import { applyEditsToDoc } from './container.js';

function readJson(id) {
  const el = document.getElementById(id);
  if (!el) return null;
  try { return JSON.parse(el.textContent); } catch (e) { return null; }
}

/**
 * @param {Map<string, object>} parts 部品の名前 → { render, caption, numberItems, slots, uses, ... }
 */
export function boot(parts) {
  const root = document.getElementById('jh-client-root');
  if (!root) return;
  const conf = readJson('jhdoc-client') || {};
  // 元データ (jhdoc-source)。ブラウザで直して保存した文書は、直した値がもう当たっている (jhdoc-edit.js)。
  // 部品の既定を当てた文書 (conf.doc) には当たっていないので、直しの記録 (jhdoc-edits) をここで当てる
  let doc = conf.doc ? applyEditsToDoc(conf.doc, readJson('jhdoc-edits') || []) : readJson('jhdoc-source');
  if (!doc) { root.textContent = '資料のデータを読めません'; return; }
  try {
    const { html } = renderBodyMarkup(doc, { parts }, { style: conf.style || {}, logo: conf.logo || '' });
    root.insertAdjacentHTML('beforebegin', html);
    root.remove();
  } catch (e) {
    console.error('[jhdoc] 本文を描けません', e);
    root.textContent = '本文を描けません: ' + (e && e.message ? e.message : e);
  }
}
