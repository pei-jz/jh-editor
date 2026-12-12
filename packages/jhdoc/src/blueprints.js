// 資料の種類ごとのひな形 (仕様 15 章)。
//
//   blueprints/<id>.yaml   { id, label, type, style?, use, rules[], body[] }
//
// 同梱のひな形 (packages/jhdoc/blueprints) と、ワークスペースの blueprints/ を読む。同じ id はワークスペースが優先する
// (組織の書式を 1 つ作れば、AI はそれに沿って書く)。ひな形から作った文書は、ひな形とのつながりを持たない。
import { env } from './env.js';
import { parseSource, LoadError } from './load.js';
import { validate } from './validate.js';
import { STYLE_KEYS } from './style.js';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KEYS = ['id', 'label', 'type', 'style', 'use', 'rules', 'body'];

/**
 * ひな形の形を調べる (文書としての検証は checkBlueprint で行う)
 * @returns {string[]} 誤りの文
 */
function shapeErrors(bp) {
  const out = [];
  if (!bp || typeof bp !== 'object' || Array.isArray(bp)) return ['ひな形はキーと値の組にしてください'];
  for (const k of Object.keys(bp)) if (!KEYS.includes(k) && k !== 'source' && k !== 'file') out.push(`使えないキーがあります: ${k}`); // source / file は一覧に付けた情報
  if (typeof bp.id !== 'string' || !ID_RE.test(bp.id)) out.push('id は英小文字・数字・- で書いてください');
  if (typeof bp.label !== 'string' || !bp.label) out.push('label が必要です');
  if (!['slides', 'document'].includes(bp.type)) out.push('type は slides か document です');
  if (typeof bp.use !== 'string' || !bp.use) out.push('use (何に使うか) が必要です');
  if (!Array.isArray(bp.rules) || !bp.rules.every((r) => typeof r === 'string')) out.push('rules は文字の配列にしてください');
  if (!Array.isArray(bp.body) || !bp.body.length) out.push('body (骨組み) が必要です');
  if (bp.style != null) {
    if (typeof bp.style !== 'object') out.push('style はキーと値の組にしてください');
    else for (const k of Object.keys(bp.style)) if (!STYLE_KEYS.includes(k)) out.push(`style に使えないキーがあります: ${k}`);
  }
  return out;
}

/** フォルダの中のひな形を読む (読めないものは errors に入れて飛ばす)。dir が null なら同梱のひな形 */
function readDir(dir, source) {
  const { path, listDir, readText, pkgList, pkgText, pkgPath } = env();
  const list = [], errors = [];
  const names = dir == null ? pkgList('blueprints') : listDir(dir);
  for (const f of names.filter((n) => /\.ya?ml$/i.test(n))) {
    const file = dir == null ? pkgPath('blueprints', f) : path.join(dir, f);
    try {
      const bp = parseSource(dir == null ? pkgText('blueprints', f) : readText(file));
      const errs = shapeErrors(bp);
      if (errs.length) { errors.push({ file, message: errs.join(' / ') }); continue; }
      list.push({ ...bp, source, file });
    } catch (e) {
      errors.push({ file, message: e instanceof LoadError ? e.message : String(e.message || e) });
    }
  }
  return { list, errors };
}

/**
 * ひな形の一覧。
 * @param {{ dirs?: string[] }} [opts] ワークスペースの blueprints/ フォルダ (同じ id は後のものが優先)
 * @returns {{ blueprints: object[], errors: object[] }}
 */
export function listBlueprints({ dirs = [] } = {}) {
  const byId = new Map();
  const errors = [];
  for (const [dir, source] of [[null, 'builtin'], ...dirs.map((d) => [d, 'workspace'])]) {
    const r = readDir(dir, source);
    errors.push(...r.errors);
    for (const bp of r.list) byId.set(bp.id, bp);
  }
  return { blueprints: [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), errors };
}

export function findBlueprint(id, opts) {
  return listBlueprints(opts).blueprints.find((b) => b.id === id) || null;
}

/**
 * ひな形から文書を作る。
 * @param {object} bp ひな形
 * @param {{ title: string, subtitle?: string, docNo?: string, author?: string, owner?: string, due?: string, theme?: string, date?: string }} info
 *   date は改訂履歴の初版の日付 (省略すると今日。作るときの値なので、描画の決定性には関わらない)
 */
export function docFromBlueprint(bp, info) {
  const body = JSON.parse(JSON.stringify(bp.body));
  // スライドの表紙の題は、文書の題に置き換える
  for (const b of body) {
    if (b.part === 'slide' && b.layout === 'title') {
      b.title = info.title;
      if (info.subtitle) b.subtitle = info.subtitle; else delete b.subtitle;
    }
  }
  const meta = { title: info.title };
  if (info.subtitle) meta.subtitle = info.subtitle;
  if (info.docNo) meta.docNo = info.docNo;
  if (info.author) meta.author = info.author;
  if (info.owner) meta.owner = info.owner;
  if (info.due) meta.due = info.due;
  meta.lang = 'ja';
  meta.status = 'draft';
  if (body.some((b) => b.part === 'revision-history')) {
    const date = info.date || new Date().toISOString().slice(0, 10);
    meta.version = '0.1';
    meta.revisions = [{ version: '0.1', date, ...(info.author ? { author: info.author } : {}), summary: `初版 (ひな形 ${bp.id} から作成)` }];
  }
  const theme = { base: info.theme || 'default' };
  if (bp.style && Object.keys(bp.style).length) theme.style = { ...bp.style };
  return { jhdoc: 1, type: bp.type, catalog: 1, meta, theme, body };
}

/** ひな形から作った文書が検証を通るか (placeholder の注意は残る) */
export function checkBlueprint(bp, catalog) {
  const shape = shapeErrors(bp);
  if (shape.length) return { ok: false, errors: shape.map((message) => ({ code: 'blueprint', message })), warnings: [] };
  return validate(docFromBlueprint(bp, { title: bp.label, date: '2026-01-01' }), catalog);
}
