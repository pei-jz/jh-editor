// ブラウザで本文を描く (render の draw: 'client')。HTML にはデータだけが入っていて、開いたときにここで描く。
//
// 束 (env-node.js の clientBundle) は、このモジュールと全部の部品の render.js を 1 つの script にしたもの。
// 実行部品 (components.js・diagrams.js など) より先に動き、描いた本文を置いてから、実行部品が図などを描き足す。
//
// データの読み方は 2 通り。
//   読んだデータ (script#jhdoc-source の JSON) があれば、それから描く (1 ファイルの HTML。束に YAML を読む処理を入れない)
//   なければ原文の YAML (script#jhdoc-yaml) を読み、ブラウザで直した記録 (script#jhdoc-edits) を当てて描く
//   (engine: shared。YAML を読む処理は共有のファイルに入るので、HTML ごとには増えない。client-yaml.js から parseYaml を渡す)
// 読んだ文書は window.JhDocSource に置き、ブラウザで直す仕組み (jhdoc-edit.js) が元の値を引くのに使う
import { renderBodyMarkup } from './body.js';
import { applyEditsToDoc, decodeScriptText } from './container.js';

function readJson(id) {
  const el = document.getElementById(id);
  if (!el) return null;
  try { return JSON.parse(el.textContent); } catch (e) { return null; }
}

/** 原文を読んだ文書 (直した記録を当てたもの)。読めなければ null */
function readSource(parseYaml) {
  // JSON。ブラウザで直して保存したものは、直した値がもう当たっている
  const json = readJson('jhdoc-source');
  if (json) return json;
  const y = document.getElementById('jhdoc-yaml');
  if (!y || !parseYaml) return null;
  try { return applyEditsToDoc(parseYaml(decodeScriptText(y.textContent.replace(/^\n/, ''))), readJson('jhdoc-edits') || []); } catch (e) {
    console.error('[jhdoc] 原文を読めません', e);
    return null;
  }
}

/**
 * @param {Map<string, object>} parts 部品の名前 → { render, caption, numberItems, slots, uses, ... }
 * @param {{ parseYaml?: (text: string) => object }} [opts] 原文の YAML を読む関数 (YAML だけの HTML を描く束で渡す)
 */
export function boot(parts, { parseYaml = null } = {}) {
  const root = document.getElementById('jh-client-root');
  if (!root) return;
  const conf = readJson('jhdoc-client') || {};
  const source = readSource(parseYaml);
  if (source) window.JhDocSource = { doc: source };
  // 部品の既定 (theme.parts) を当てた文書 (conf.doc) があればそれで描く。直した記録はそちらにも当てる
  const doc = conf.doc ? applyEditsToDoc(conf.doc, readJson('jhdoc-edits') || []) : source;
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
