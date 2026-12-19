// 元データ (.jhdoc) の部分的な書き換え (仕様 11 章・12 章の patch_doc)。
//
// ブロック id を手がかりに、ブロックの追加・置き換え・移動・削除と、フィールドの値の書き換えを行う。
// YAML の原文は該当する範囲だけを差し替え、ほかの行 (コメント・並び・空行・書き方) は変えない。
//
// 安全のため、操作ごとに次の順で進める:
//   1. 元データ (JS のオブジェクト) に操作を当て、正しい結果を作る
//   2. 原文の該当範囲だけを差し替える
//   3. 差し替えた原文を読み直し、1 と同じになるか確かめる。違えば yaml の Document API で書き直す
//      (この場合は書式が一部変わるので、結果の reformatted に操作の番号を入れる)
// 全部の操作のあとに文書を検証し、誤りがあれば書き換えた原文を返さない。
//
// 操作:
//   { op: 'set', id, field: 'items.0.text', value }    値を書き換える (value: null でキーを消す)
//   { op: 'replace', id, block }                       ブロック全体を置き換える (block.id は id と同じ)
//   { op: 'insert', block, parent?, slot?, index? | before? | after? }   ブロックを足す (parent を省くと body)
//   { op: 'move', id, parent?, slot?, index? | before? | after? }        ブロックを移す
//   { op: 'delete', id }                               ブロックを消す
//   { op: 'set-doc', path: 'meta.title', value }       body 以外の値 (meta・theme など) を書き換える
//   { op: 'request', target, field?, quote?, text }   AI (と人) への頼みを足す (requests の末尾。id は req-N を付ける)。
//        quote はその欄の中で選んだ文言 (原文のまま)
//   { op: 'resolve-request', id, reply? }              頼みを済みにする (reply に何をしたかを書ける)
//   { op: 'delete-request', id }                       頼みを消す
//   { op: 'bump', version?, date?, author?, summary? } 版を上げる (仕様 16.1)。ほかの操作のあとに当て、
//        meta.version を進め、status を draft に戻し、改訂履歴の先頭に 1 行足す (summary を省くと差分から下書きを作る。
//        空の文字なら空のまま)
//
// final の文書の中身を変える patch は、bump を伴わなければ拒否する (仕様 16.2)。状態と承認の記録 (meta.status / meta.approvals) と、
// 頼み (requests) だけは変えてよい。
import { Document, parseDocument, stringify, visit, isMap, isSeq, isScalar, isPair } from 'yaml';
import { parseSource } from './load.js';
import { validate } from './validate.js';
import { diffDocs, diffSummary } from './diff.js';
import { withCustomParts } from './custom-parts.js';

export class PatchError extends Error {
  constructor(message, { index, errors } = {}) {
    super(message);
    this.index = index;
    this.errors = errors || [];
  }
}

const STRINGIFY = { lineWidth: 0, flowCollectionPadding: false };

// ---------------------------------------------------------------------------
// 元データ (JS) の上での操作
// ---------------------------------------------------------------------------
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** 'items.0.text' → ['items', 0, 'text'] */
export function parsePath(p) {
  if (Array.isArray(p)) return p;
  if (typeof p !== 'string' || !p) throw new PatchError('field (path) を書いてください');
  return p.split('.').map((k) => (/^\d+$/.test(k) ? Number(k) : k));
}

/** ブロックの場所を探す: { list (配列), index, block, parent (ブロック or null), slot } */
function findJs(doc, id, slots) {
  let found = null;
  const visit = (list, parent, slot) => {
    if (!Array.isArray(list) || found) return;
    list.forEach((b, i) => {
      if (found || !isObj(b)) return;
      if (b.id === id) { found = { list, index: i, block: b, parent, slot }; return; }
      for (const s of slots) visit(b[s], b, s);
    });
  };
  visit(doc.body, null, 'body');
  return found;
}

/** 移す先・足す先の配列と位置 */
function targetJs(doc, op, slots) {
  let list, parent = null, slot = 'body';
  if (op.parent) {
    const p = findJs(doc, op.parent, slots);
    if (!p) throw new PatchError(`親のブロックがありません: ${op.parent}`);
    parent = p.block;
    slot = op.slot || 'children';
    if (!slots.includes(slot)) throw new PatchError(`ブロックを入れられないキーです: ${slot}`);
    if (!Array.isArray(parent[slot])) parent[slot] = [];
    list = parent[slot];
  } else {
    if (!Array.isArray(doc.body)) doc.body = [];
    list = doc.body;
  }
  let index = list.length;
  if (op.before != null || op.after != null) {
    const ref = op.before ?? op.after;
    const i = list.findIndex((b) => isObj(b) && b.id === ref);
    if (i < 0) throw new PatchError(`${op.before != null ? 'before' : 'after'} のブロックが同じ場所にありません: ${ref}`);
    index = op.before != null ? i : i + 1;
  } else if (Number.isInteger(op.index)) {
    index = Math.max(0, Math.min(list.length, op.index));
  }
  return { list, index, parent, slot };
}

function setPath(obj, path, value) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    if (cur[k] == null) {
      if (value === null) return;
      cur[k] = typeof path[i + 1] === 'number' ? [] : {};
    }
    cur = cur[k];
    if (typeof cur !== 'object') throw new PatchError(`${path.slice(0, i + 1).join('.')} は値なので、その下には書けません`);
  }
  const last = path[path.length - 1];
  if (value === null) {
    if (Array.isArray(cur) && typeof last === 'number') cur.splice(last, 1);
    else delete cur[last];
  } else cur[last] = clone(value);
}

/**
 * 消したあとに空になったキーと値の組 (theme.style: {} など) を、上へたどって消す。
 * 並び (配列) は空でも意味があるので残す
 */
function pruneEmpty(obj, path) {
  for (let n = path.length - 1; n > 0; n--) {
    let parent = obj;
    for (let i = 0; i < n - 1; i++) parent = parent == null ? null : parent[path[i]];
    const k = path[n - 1];
    const v = parent == null ? null : parent[k];
    if (!isObj(v) || Object.keys(v).length) return;
    delete parent[k];
  }
}

/** 操作を JS の元データに当てる (新しいオブジェクトを返す) */
export function applyJs(docIn, op, slots) {
  const doc = clone(docIn);
  switch (op.op) {
    case 'set': {
      const f = findJs(doc, op.id, slots);
      if (!f) throw new PatchError(`ブロックがありません: ${op.id}`);
      const path = parsePath(op.field);
      if (['id', 'part'].includes(path[0]) && path.length === 1) throw new PatchError('id と part は set で変えられません (replace を使う)');
      setPath(f.block, path, op.value === undefined ? null : op.value);
      return doc;
    }
    case 'set-doc': {
      const path = parsePath(op.path);
      if (path[0] === 'body') throw new PatchError('body は set-doc で変えられません (ブロックの操作を使う)');
      setPath(doc, path, op.value === undefined ? null : op.value);
      if (op.value == null) pruneEmpty(doc, path);
      return doc;
    }
    case 'replace': {
      const f = findJs(doc, op.id, slots);
      if (!f) throw new PatchError(`ブロックがありません: ${op.id}`);
      if (!isObj(op.block) || op.block.id !== op.id) throw new PatchError('replace の block には同じ id を書いてください (id は変えない)');
      f.list[f.index] = clone(op.block);
      return doc;
    }
    case 'insert': {
      if (!isObj(op.block)) throw new PatchError('insert には block を書いてください');
      const t = targetJs(doc, op, slots);
      t.list.splice(t.index, 0, clone(op.block));
      return doc;
    }
    case 'delete': {
      const f = findJs(doc, op.id, slots);
      if (!f) throw new PatchError(`ブロックがありません: ${op.id}`);
      f.list.splice(f.index, 1);
      return doc;
    }
    case 'move': {
      const f = findJs(doc, op.id, slots);
      if (!f) throw new PatchError(`ブロックがありません: ${op.id}`);
      const [block] = f.list.splice(f.index, 1);
      if (op.parent === op.id) throw new PatchError('ブロックを自分の中には移せません');
      const t = targetJs(doc, op, slots);
      t.list.splice(t.index, 0, block);
      return doc;
    }
    case 'seq-insert': {
      // 内部用: 文書の配列 (meta.revisions など) の index に値を足す
      const path = parsePath(op.path);
      let cur = doc;
      for (const k of path.slice(0, -1)) { if (cur[k] == null) cur[k] = {}; cur = cur[k]; }
      const last = path[path.length - 1];
      if (!Array.isArray(cur[last])) cur[last] = [];
      cur[last].splice(Math.max(0, Math.min(cur[last].length, op.index ?? 0)), 0, clone(op.value));
      return doc;
    }
    default:
      throw new PatchError(`知らない操作です: ${op.op}`);
  }
}

// ---------------------------------------------------------------------------
// YAML の原文の差し替え
// ---------------------------------------------------------------------------
const lineStart = (src, pos) => src.lastIndexOf('\n', pos - 1) + 1;
function lineEndAfter(src, pos) {
  const i = src.indexOf('\n', pos);
  return i < 0 ? src.length : i + 1;
}
const column = (src, pos) => pos - lineStart(src, pos);
const spaces = (n) => ' '.repeat(n);

/** ブロック (YAML の map) を探す: { seq, index, node, parentMap } */
function findYaml(doc, id, slots) {
  let found = null;
  const visit = (seq, parentMap) => {
    if (!isSeq(seq) || found) return;
    seq.items.forEach((node, i) => {
      if (found || !isMap(node)) return;
      if (node.get('id') === id) { found = { seq, index: i, node, parentMap }; return; }
      for (const s of slots) visit(node.get(s, true), node);
    });
  };
  visit(doc.contents?.get?.('body', true), null);
  return found;
}

/** 列の要素 (ブロック) の原文の範囲 [行頭, 次の行頭)。'-' の位置も返す */
function itemSpan(src, node) {
  const start = lineStart(src, node.range[0]);
  const head = src.slice(start, node.range[0]);
  const dash = head.lastIndexOf('-');
  if (dash < 0 || head.slice(0, dash).trim()) return null; // '- ' で始まる行でなければ扱わない
  const end = lineEndAfter(src, Math.max(node.range[1] - 1, node.range[0]));
  return { start, end, indent: dash };
}

const ONE_LINE = new Set(['columns', 'labels', 'values']);
/** 値を YAML にする。表の行と、列・項目の名前・数値の並びは、手で書くときと同じく 1 行 ([a, b, 1]) にする */
function yamlOf(value) {
  const doc = new Document(value);
  visit(doc, {
    Seq(key, node, path) {
      const up = path[path.length - 1];
      const row = isSeq(up) || (isPair(up) && isScalar(up.key) && ONE_LINE.has(up.key.value));
      if (row && node.items.length && node.items.every((x) => isScalar(x) && !String(x.value ?? '').includes('\n')) && JSON.stringify(node.toJSON()).length <= 120) node.flow = true;
    },
  });
  return doc.toString(STRINGIFY).replace(/\n$/, '');
}

/** ブロックを、'-' の位置 indent の列の要素として書く */
function blockText(block, indent) {
  const lines = yamlOf(block).split('\n');
  return lines.map((l, i) => spaces(indent) + (i === 0 ? '- ' : '  ') + l).join('\n') + '\n';
}

/** 値を、キーの位置 keyIndent の map の値として書く (先頭の空白を含む。末尾の改行は含まない) */
function valueText(value, keyIndent) {
  if (value !== null && typeof value === 'object') {
    if (Array.isArray(value) && !value.length) return ' []';
    if (!Array.isArray(value) && !Object.keys(value).length) return ' {}';
    const body = yamlOf(value);
    return '\n' + body.split('\n').map((l) => spaces(keyIndent + 2) + l).join('\n');
  }
  const s = stringify(value, STRINGIFY).replace(/\n$/, '');
  if (!s.includes('\n')) return ' ' + s;
  // 複数行の文字 (| ブロック): 1 行目の記号のあと、行ごとに字下げする
  const [first, ...rest] = s.split('\n');
  return ' ' + first + '\n' + rest.map((l) => (l ? spaces(keyIndent + 2) + l.replace(/^ {2}/, '') : l)).join('\n');
}

const LONG_LINE = 240;
/**
 * 1 行に詰めて書かれたブロック (children: [ { id: …, children: [ … ] } ]) を、行を分けた書き方に開く。
 * 1 行が長いと、1 文字直しただけでもその行の全部が git の差分に出て、何が変わったか読めない。
 * 空の children: [] に足したときと、その形で書かれた前の文書を直したときに当たる。表の行のような短い 1 行はそのまま残す
 */
function unfoldBlocks(text, slots) {
  for (let guard = 0; guard < 200; guard++) {
    if (!text.split('\n').some((l) => l.length > LONG_LINE)) return text;
    const doc = parseDocument(text, { version: '1.2' });
    const isLong = (node) => lineEndAfter(text, node.range[0]) - lineStart(text, node.range[0]) > LONG_LINE;
    let edit = null;
    const visit = (seq, keyIndent) => { // keyIndent: この並びを値に持つキーの位置
      if (edit || !isSeq(seq)) return;
      if (seq.flow) {
        if (!seq.items.length || !isLong(seq)) return;
        const from = text.lastIndexOf(':', seq.range[0]) + 1;
        if (text.slice(from, seq.range[0]).trim()) return; // 間にコメントなどがあれば触らない
        edit = { from, to: seq.range[1], text: '\n' + seq.toJS(doc).map((v) => blockText(v, keyIndent + 2)).join('').replace(/\n$/, '') };
        return;
      }
      for (const node of seq.items) {
        if (edit || !isMap(node)) continue;
        if (node.flow) {
          const span = isLong(node) ? itemSpan(text, node) : null;
          if (!span || text.slice(node.range[1], span.end).trim()) continue;
          edit = { from: span.start, to: span.end, text: blockText(node.toJS(doc), span.indent) };
          return;
        }
        for (const p of node.items) if (slots.includes(p.key?.value)) visit(p.value, column(text, p.key.range[0]));
      }
    };
    const body = doc.contents?.items?.find((p) => p.key?.value === 'body');
    if (body) visit(body.value, column(text, body.key.range[0]));
    if (!edit) return text;
    text = text.slice(0, edit.from) + edit.text + text.slice(edit.to);
  }
  return text;
}

/** 流れの書き方 ({ } や [ ]) の中に置く値 */
function flowText(value) {
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string') {
    const plain = /^[^\s,[\]{}#&*!|>'"%@`:?-]([^,[\]{}#\n]*[^\s,[\]{}#\n])?$/.test(value) && !value.includes(': ')
      && !/^(true|false|null|~|[-+]?(\d|\.\d))/i.test(value);
    // 日付 (2026-12-05) は YAML 1.2 の core スキーマでは文字のままなので、引用符を付けない
    return plain || /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : JSON.stringify(value);
  }
  return String(value);
}

/** 流れの書き方の配列・組を書く。padded なら { a } / [ a ] のように内側に空白を入れる */
function flowCollText(value, padded) {
  const p = padded ? ' ' : '';
  if (Array.isArray(value)) return value.length ? `[${p}${value.map((v) => flowCollText(v, padded)).join(', ')}${p}]` : '[]';
  if (value !== null && typeof value === 'object') {
    const e = Object.entries(value);
    return e.length ? `{${p}${e.map(([k, v]) => `${k}: ${flowCollText(v, padded)}`).join(', ')}${p}}` : '{}';
  }
  return value === null ? 'null' : flowText(value);
}

/**
 * 古い値 a のノードを新しい値 b にする、原文の最小の書き換えを edits に積む ([from, to, text])。
 * 流れの書き方の配列・組はその範囲だけを書き直し、ブロックの書き方の配列は、前後の同じ要素を残して間の行だけを入れ替える
 * (表の行を 1 行足す・列を足すなどで、ほかの行の書き方を変えない)。書けなければ false
 */
function textEdits(src, node, a, b, edits) {
  if (same(a, b)) return true;
  if (!node || !node.range) return false;
  if ((isSeq(node) || isMap(node)) && node.flow) {
    if (b === null || typeof b !== 'object') return false;
    const old = src.slice(node.range[0], node.range[1]);
    edits.push([node.range[0], node.range[1], flowCollText(b, /^[{[] /.test(old))]);
    return true;
  }
  if (isScalar(node)) {
    if (b !== null && typeof b === 'object') return false;
    if (/^[|>]/.test(src.slice(node.range[0], node.range[0] + 1))) return false; // ブロックの文字 (|) は書き直しに任せる
    edits.push([node.range[0], node.range[1], b === null ? 'null' : flowText(b)]);
    return true;
  }
  if (isSeq(node) && Array.isArray(a) && Array.isArray(b)) {
    if (a.length === b.length) return a.every((x, i) => textEdits(src, node.items[i], x, b[i], edits));
    if (!a.length) return false;
    let head = 0;
    while (head < a.length && head < b.length && same(a[head], b[head])) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && same(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail++;
    const neighbor = node.items[Math.min(head, a.length - 1)];
    const nspan = itemSpan(src, neighbor);
    if (!nspan) return false;
    const flowItem = (isSeq(neighbor) || isMap(neighbor)) && neighbor.flow;
    const padded = flowItem && /^[{[] /.test(src.slice(neighbor.range[0], neighbor.range[1]));
    const piece = (v) => (v !== null && typeof v === 'object'
      ? (flowItem ? `${spaces(nspan.indent)}- ${flowCollText(v, padded)}
` : blockText(v, nspan.indent))
      : `${spaces(nspan.indent)}- ${v === null ? 'null' : flowText(v)}
`);
    const text = b.slice(head, b.length - tail).map(piece).join('');
    const gone = node.items.slice(head, a.length - tail);
    if (gone.length) {
      const first = itemSpan(src, gone[0]);
      const last = itemSpan(src, gone[gone.length - 1]);
      if (!first || !last) return false;
      edits.push([first.start, last.end, text]);
    } else {
      const at = head < a.length ? itemSpan(src, node.items[head]) : itemSpan(src, node.items[a.length - 1]);
      if (!at) return false;
      const pos = head < a.length ? at.start : at.end;
      edits.push([pos, pos, text]);
    }
    return true;
  }
  if (isMap(node) && a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k) => !(k in b))) return false;
    return ka.every((k) => textEdits(src, node.get(k, true), a[k], b[k], edits));
  }
  return false;
}

/** 原文の差し替えを試みる。できなければ null (Document API で書き直す) */
function spliceYaml(src, op, slots, expected) {
  const doc = parseDocument(src, { version: '1.2', uniqueKeys: true });
  if (doc.errors.length) return null;
  const replaceRange = (a, b, text) => src.slice(0, a) + text + src.slice(b);

  if (op.op === 'delete') {
    const f = findYaml(doc, op.id, slots);
    if (!f || f.seq.flow) return null;
    const span = itemSpan(src, f.node);
    if (!span) return null;
    return replaceRange(span.start, span.end, '');
  }

  if (op.op === 'replace') {
    const f = findYaml(doc, op.id, slots);
    if (!f || f.seq.flow) return null;
    const span = itemSpan(src, f.node);
    if (!span) return null;
    return replaceRange(span.start, span.end, blockText(op.block, span.indent));
  }

  if (op.op === 'insert' || op.op === 'move') {
    let text = src;
    // 移すときは、元の原文 (書き方・コメントを含む) をそのまま切り取り、字下げだけをずらして入れる
    let moved = null;
    if (op.op === 'move') {
      const f = findYaml(doc, op.id, slots);
      if (!f || f.seq.flow) return null;
      const span = itemSpan(src, f.node);
      if (!span) return null;
      moved = { text: src.slice(span.start, span.end), indent: span.indent };
      text = replaceRange(span.start, span.end, '');
    }
    const render = (indent) => {
      if (!moved) return blockText(op.block, indent);
      const delta = indent - moved.indent;
      if (!delta) return moved.text;
      return moved.text.split('\n').map((l) => (!l ? l : delta > 0 ? spaces(delta) + l : l.slice(Math.min(-delta, l.length - l.trimStart().length)))).join('\n');
    };
    const d2 = op.op === 'move' ? parseDocument(text, { version: '1.2' }) : doc;
    let seq, parentMap = null;
    if (op.parent) {
      const p = findYaml(d2, op.parent, slots);
      if (!p) return null;
      parentMap = p.node;
      seq = parentMap.get(op.slot || 'children', true);
    } else seq = d2.contents.get('body', true);
    // 空の列 (body: [] / children: []) は、行ごとに書く形に変える。[ ] のままだと、中身が全部 1 行に並ぶ
    if (isSeq(seq) && !seq.items.length && seq.range && !(parentMap && parentMap.flow) && /^\[\s*\]$/.test(text.slice(seq.range[0], seq.range[1]))) {
      const line = text.slice(lineStart(text, seq.range[0]), seq.range[0]);
      const end = lineEndAfter(text, seq.range[1] - 1), rest = text.slice(seq.range[1], end).trim();
      if (!rest && /^\s*(?:- )?\w+:\s*$/.test(line)) {
        return text.slice(0, seq.range[0]).replace(/[ \t]+$/, '') + '\n' + render(line.search(/\w/) + 2) + text.slice(end);
      }
    }
    if (seq && (!isSeq(seq) || seq.flow)) return null;
    const items = seq ? seq.items.filter(isMap) : [];
    let index = items.length;
    const ref = op.before ?? op.after;
    if (ref != null) {
      const i = items.findIndex((n) => n.get('id') === ref);
      if (i < 0) return null;
      index = op.before != null ? i : i + 1;
    } else if (Number.isInteger(op.index)) index = Math.max(0, Math.min(items.length, op.index));
    if (items.length) {
      const anchor = items[Math.min(index, items.length - 1)];
      const span = itemSpan(text, anchor);
      if (!span) return null;
      const at = index < items.length ? span.start : span.end;
      let piece = render(span.indent);
      // 並びが空行で区切られていれば、足したブロックも空行で区切る
      if (index >= items.length && text[at] === '\n') piece = '\n' + piece;
      else if (index < items.length && text.slice(Math.max(0, at - 2), at) === '\n\n') piece += '\n';
      return text.slice(0, at) + piece + text.slice(at);
    }
    if (!parentMap) return null; // 空の body は Document API に任せる
    if (parentMap.flow) return null;
    // 親に children のキーがない (または空): 親の map の最後に足す
    if (seq) return null; // children: [] のような空の列は Document API に任せる
    const firstKey = parentMap.items[0]?.key;
    if (!firstKey?.range) return null;
    const keyIndent = column(text, firstKey.range[0]);
    const lastPair = parentMap.items[parentMap.items.length - 1];
    const endNode = lastPair.value || lastPair.key;
    const at = lineEndAfter(text, Math.max(endNode.range[1] - 1, endNode.range[0]));
    const key = op.slot || 'children';
    return text.slice(0, at) + `${spaces(keyIndent)}${key}:\n` + render(keyIndent + 2) + text.slice(at);
  }

  if (op.op === 'seq-insert') {
    // 列の要素を足す。既にある要素の書き方 ({ } の 1 行か、ブロックか) に合わせる
    const seq = doc.contents.getIn(parsePath(op.path), true);
    if (!isSeq(seq) || seq.flow || !seq.items.length) return null;
    const index = Math.max(0, Math.min(seq.items.length, op.index ?? 0));
    const anchor = seq.items[Math.min(index, seq.items.length - 1)];
    const span = itemSpan(src, anchor);
    if (!span) return null;
    const flowItem = isMap(anchor) && anchor.flow;
    const piece = flowItem
      ? `${spaces(span.indent)}- { ${Object.entries(op.value).map(([k, v]) => `${k}: ${flowText(v)}`).join(', ')} }\n`
      : blockText(op.value, span.indent);
    const at = index < seq.items.length ? span.start : span.end;
    return src.slice(0, at) + piece + src.slice(at);
  }

  if (op.op === 'set' || op.op === 'set-doc') {
    let map;
    let path;
    if (op.op === 'set') {
      const f = findYaml(doc, op.id, slots);
      if (!f) return null;
      map = f.node;
      path = parsePath(op.field);
    } else {
      map = doc.contents;
      path = parsePath(op.path);
    }
    // 親のコレクションまでたどる (途中に流れの書き方があれば inFlow)
    let cur = map, inFlow = !!map.flow;
    for (let i = 0; i < path.length - 1; i++) {
      const next = cur.get(path[i], true);
      if (!next || !(isMap(next) || isSeq(next))) return null; // 途中が無い: Document API に任せる
      cur = next;
      inFlow = inFlow || !!cur.flow;
    }
    const last = path[path.length - 1];
    const value = op.value === undefined ? null : op.value;
    if (isSeq(cur)) {
      if (typeof last !== 'number') return null;
      if (value === null) {
        // 列の要素を消す (ブロックの書き方の列だけ。その要素の行をまるごと消す)
        const node = cur.items[last];
        if (!node || inFlow || !node.range) return null;
        const span = itemSpan(src, node);
        return span ? replaceRange(span.start, span.end, '') : null;
      }
      const node = cur.items[last];
      if (!node || !isScalar(node) || (value !== null && typeof value === 'object')) return null;
      return replaceRange(node.range[0], node.range[1], inFlow ? flowText(value) : valueText(value, column(src, node.range[0]) - 2).slice(1));
    }
    if (!isMap(cur)) return null;
    const pair = cur.items.find((p) => isPair(p) && isScalar(p.key) && p.key.value === last);
    if (value === null) {
      if (!pair) return src;
      if (inFlow || !pair.key.range) return null;
      const a = lineStart(src, pair.key.range[0]);
      if (src.slice(a, pair.key.range[0]).trim()) return null; // 同じ行にほかのキーがある
      const endNode = pair.value || pair.key;
      return replaceRange(a, lineEndAfter(src, Math.max(endNode.range[1] - 1, endNode.range[0])), '');
    }
    if (pair && pair.value && pair.key.range && value !== null && typeof value === 'object') {
      // 配列・組を丸ごと書く: 変わった所だけを書き換える
      const edits = [];
      if (textEdits(src, pair.value, pair.value.toJS(doc), value, edits)) {
        let out = src;
        for (const [from, to, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, from) + t + out.slice(to);
        return out;
      }
    }
    if (pair && pair.value && pair.key.range) {
      const v = pair.value;
      if (inFlow) {
        if (value !== null && typeof value === 'object') return null;
        return replaceRange(v.range[0], v.range[1], flowText(value));
      }
      const keyIndent = column(src, pair.key.range[0]);
      const keyEnd = pair.key.range[1];
      // 「key:」の直後から値の終わりまでを書き直す (ブロックの値・複数行の文字にも対応)
      const colon = src.indexOf(':', keyEnd);
      if (colon < 0) return null;
      const oldEnd = v.range[1];
      const endsWithNewline = src[oldEnd - 1] === '\n';
      let text = valueText(value, keyIndent);
      if (endsWithNewline && !text.endsWith('\n')) text += '\n';
      return replaceRange(colon + 1, oldEnd, text);
    }
    if (pair) return null;
    // キーが無い: map の最後に足す
    if (inFlow || cur.flow) {
      if (value !== null && typeof value === 'object') return null;
      const close = src.lastIndexOf('}', cur.range[1]);
      if (close < 0) return null;
      const before = src.slice(0, close).replace(/\s*$/, '');
      return before + `, ${last}: ${flowText(value)} ` + src.slice(close);
    }
    const firstKey = cur.items[0]?.key;
    if (!firstKey?.range) return null;
    const keyIndent = column(src, firstKey.range[0]);
    const lastPair = cur.items[cur.items.length - 1];
    const endNode = lastPair.value || lastPair.key;
    const at = lineEndAfter(src, Math.max(endNode.range[1] - 1, endNode.range[0]));
    const prefix = src[at - 1] === '\n' || at === 0 ? '' : '\n';
    return src.slice(0, at) + prefix + spaces(keyIndent) + last + ':' + valueText(value, keyIndent) + '\n' + src.slice(at);
  }
  return null;
}

// ---------------------------------------------------------------------------
// 頼み (requests)
// ---------------------------------------------------------------------------
const REQUEST_OPS = new Set(['request', 'resolve-request', 'delete-request']);

/** 頼みの操作を、文書の配列への操作 (seq-insert / set-doc) にする */
function requestSteps(doc, op, slots, i) {
  const fail = (m) => { throw new PatchError(`ops[${i}]: ${m}`, { index: i }); };
  const list = Array.isArray(doc.requests) ? doc.requests : null;
  if (op.op === 'request') {
    if (typeof op.target !== 'string' || !findJs(doc, op.target, slots)) fail(`頼みの対象のブロックがありません: ${op.target}`);
    const text = typeof op.text === 'string' ? op.text.trim() : '';
    if (!text) fail('頼みの text を書いてください');
    const used = new Set((list || []).map((q) => q && q.id));
    let n = (list || []).length + 1;
    while (used.has(`req-${n}`)) n++;
    const entry = { id: `req-${n}`, target: op.target, ...(op.field ? { field: String(op.field) } : {}),
      ...(op.field && typeof op.quote === 'string' && op.quote.trim() ? { quote: op.quote.trim() } : {}), text, status: 'open' };
    return list
      ? [{ op: 'seq-insert', path: 'requests', index: list.length, value: entry }]
      : [{ op: 'set-doc', path: 'requests', value: [entry] }];
  }
  const at = list ? list.findIndex((q) => q && q.id === op.id) : -1;
  if (at < 0) fail(`頼みがありません: ${op.id}`);
  if (op.op === 'delete-request') {
    return list.length === 1 ? [{ op: 'set-doc', path: 'requests', value: null }] : [{ op: 'set-doc', path: `requests.${at}`, value: null }];
  }
  const steps = [{ op: 'set-doc', path: `requests.${at}.status`, value: 'done' }];
  if (typeof op.reply === 'string' && op.reply.trim()) steps.push({ op: 'set-doc', path: `requests.${at}.reply`, value: op.reply.trim() });
  return steps;
}

/**
 * Document API で書き直す (差し替えで書けないとき)。
 * 元の木と新しい値を比べ、変わったノードだけを置き換える (変わっていない所の書式・コメントは保つ)。
 * 配列の長さが変わったときは、前後の同じ要素を残して、間だけを入れ替える
 */
function rewriteYaml(src, expected) {
  const doc = parseDocument(src, { version: '1.2' });
  const before = doc.toJS();
  const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  // 新しく作るノードは、隣の要素が流れの書き方 ([a, b] / { }) なら同じ書き方にする
  const make = (value, neighbor) => {
    const node = doc.createNode(value);
    if (neighbor && (isMap(neighbor) || isSeq(neighbor)) && neighbor.flow && (isMap(node) || isSeq(node))) node.flow = true;
    return node;
  };
  const update = (node, a, b, put) => {
    if (same(a, b)) return;
    if (isPlain(a) && isPlain(b) && isMap(node)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (b[k] === undefined) { node.delete(k); continue; }
        const child = node.get(k, true);
        if (a[k] === undefined || child == null) { node.set(k, make(b[k], node.items.find((p) => p.value && (isMap(p.value) || isSeq(p.value)))?.value)); continue; }
        update(child, a[k], b[k], (n) => node.set(k, n));
      }
      return;
    }
    if (Array.isArray(a) && Array.isArray(b) && isSeq(node)) {
      if (a.length === b.length) {
        a.forEach((x, i) => update(node.items[i], x, b[i], (n) => { node.items[i] = n; }));
        return;
      }
      let head = 0;
      while (head < a.length && head < b.length && same(a[head], b[head])) head++;
      let tail = 0;
      while (tail < a.length - head && tail < b.length - head && same(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail++;
      const neighbor = node.items[head] || node.items[head - 1];
      const fresh = b.slice(head, b.length - tail).map((v) => make(v, neighbor));
      node.items.splice(head, a.length - head - tail, ...fresh);
      return;
    }
    put(make(b, node));
  };
  update(doc.contents, before, expected, (n) => { doc.contents = n; });
  // 流れの書き方の { a } の内側の空白は、元の原文に合わせる
  const padded = (src.match(/[{[] [^\s}\]]/g) || []).length >= (src.match(/[{[][^\s}\]]/g) || []).length;
  return keepLines(src, doc.toString({ ...STRINGIFY, flowCollectionPadding: padded }), expected);
}

/**
 * 書き直した原文のうち、元の行と括弧の内側の空白だけが違う行を、元の行に戻す。
 * yaml は { } と [ ] の内側の空白を 1 つの設定でしか書けないので、{ id: a } と [a, b] が混ざった原文では、
 * 変えていない行まで書き方が変わってしまう (表の行がすべて [ a, b ] になる)。
 * 戻した結果の値が書きたい値と違えば (引用符の中の空白などで)、戻さずに返す
 */
function keepLines(src, out, expected) {
  const norm = (l) => l.replace(/([[{]) +/g, '$1').replace(/ +([\]}])/g, '$1');
  const orig = new Map();
  for (const l of src.split(/\r?\n/)) {
    const k = norm(l);
    if (!orig.has(k)) orig.set(k, l);
  }
  const kept = out.split('\n').map((l) => (orig.has(norm(l)) ? orig.get(norm(l)) : l)).join('\n');
  if (kept === out) return out;
  try {
    return same(parseDocument(kept, { version: '1.2' }).toJS(), expected) ? kept : out;
  } catch {
    return out;
  }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 次の版の番号: 1.1 → 1.2、1 → 2、無ければ 1.0 */
export function nextVersion(v) {
  if (typeof v !== 'string' || !/^\d+(\.\d+){0,2}$/.test(v)) return '1.0';
  const p = v.split('.').map(Number);
  p[p.length - 1] += 1;
  return p.join('.');
}

/** 改訂履歴の summary の下書き (差分から) */
function diffSummaryFor(before, after, catalog) {
  const d = diffDocs(before, after, catalog);
  if (!d.added.length && !d.changed.length && !d.removed.length && !d.meta.length) return '';
  return diffSummary(d, after, catalog);
}

/**
 * 原文に操作を当てる。
 * @param {string} src 元データの原文 (YAML)
 * @param {object[]} ops 操作の配列
 * @param {object} catalog loadCatalog() の結果 (スロットの名前と検証に使う)
 * @param {{ baseDir?: string, validate?: boolean }} [opts]
 * @returns {{ text: string, doc: object, reformatted: number[], warnings: object[] }}
 *   検証で誤りがあれば PatchError (errors に検証の誤り) を投げる
 */
export function patchSource(src, ops, catalog, { baseDir, themeDirs, partDirs = [], validate: check = true, today } = {}) {
  if (!Array.isArray(ops) || !ops.length) throw new PatchError('ops (操作の配列) を書いてください');
  catalog = withCustomParts(catalog, partDirs).catalog;
  const slots = ['children', ...new Set([...catalog.parts.values()].flatMap((p) => p.slots || []))];
  const crlf = /\r\n/.test(src);
  let text = src.replace(/\r\n/g, '\n');
  let current = parseSource(text);
  const original = current;
  const reformatted = [];

  // bump (版を上げる) は 1 つだけ。ほかの操作をすべて当てたあとに当てる (summary の下書きを差分から作るため)
  const bumps = ops.filter((op) => op && op.op === 'bump');
  if (bumps.length > 1) throw new PatchError('bump は 1 回の patch に 1 つだけ書けます');
  const work = ops.map((op, i) => ({ op, i })).filter(({ op }) => !op || op.op !== 'bump');
  // final の文書の中身は、版を上げなければ変えられない (仕様 16.2)。状態と承認の記録だけは変えてよい
  if (original.meta?.status === 'final' && !bumps.length) {
    const content = work.find(({ op }) => !(REQUEST_OPS.has(op?.op) || (op?.op === 'set-doc' && /^(meta\.(status|approvals)|requests)(\.|$)/.test(String(op.path)))));
    if (content) throw new PatchError(`ops[${content.i}]: final の文書の中身は、bump (版を上げる) と一緒でなければ変えられません`, { index: content.i });
  }
  if (bumps.length) {
    const b = bumps[0];
    work.push({ op: { ...b, op: '_bump' }, i: ops.indexOf(b) });
  }

  work.forEach(({ op: rawOp, i }) => {
    if (rawOp?.op === '_bump') {
      // 版を上げる: meta.version を進め、status を draft に戻し、改訂履歴の先頭に 1 行足す
      const meta = current.meta || {};
      const version = rawOp.version || nextVersion(meta.version);
      if (typeof version !== 'string' || !/^\d+(\.\d+){0,2}$/.test(version)) throw new PatchError(`ops[${i}]: version は 1 / 1.2 / 1.2.3 の形で書いてください`, { index: i });
      const date = rawOp.date || today || new Date().toISOString().slice(0, 10);
      const summary = rawOp.summary ?? (diffSummaryFor(original, current, catalog) || '版を上げた');
      const entry = { version, date, ...(rawOp.author ? { author: rawOp.author } : {}), summary };
      const steps = [
        { op: 'set-doc', path: 'meta.version', value: version },
        ...(meta.status && meta.status !== 'draft' ? [{ op: 'set-doc', path: 'meta.status', value: 'draft' }] : []),
        Array.isArray(meta.revisions) ? { op: 'seq-insert', path: 'meta.revisions', index: 0, value: entry } : { op: 'set-doc', path: 'meta.revisions', value: [entry] },
      ];
      for (const s of steps) apply(s, i);
      return;
    }
    if (REQUEST_OPS.has(rawOp?.op)) {
      for (const s of requestSteps(current, rawOp, slots, i)) apply(s, i);
      return;
    }
    apply(rawOp, i);
  });

  function apply(op, i) {
    let expected;
    try { expected = applyJs(current, op, slots); } catch (e) {
      if (e instanceof PatchError) { e.index = i; e.message = `ops[${i}]: ${e.message}`; }
      throw e;
    }
    let next = null;
    try { next = spliceYaml(text, op, slots, expected); } catch { next = null; }
    let ok = false;
    if (next != null) {
      try { ok = same(parseSource(next), expected); } catch { ok = false; }
    }
    if (!ok) {
      next = rewriteYaml(text, expected);
      reformatted.push(i);
      if (!same(parseSource(next), expected)) throw new PatchError(`ops[${i}]: 書き換えた結果を読み直すと内容が一致しません`, { index: i });
    }
    text = next;
    current = expected;
  }
  const before = text;
  text = unfoldBlocks(text, slots);
  if (text !== before && !reformatted.length) reformatted.push(0); // 長い 1 行を開いた
  if (!same(parseSource(text), current)) text = before;
  let warnings = [];
  if (check) {
    const r = validate(current, catalog, { baseDir, themeDirs, partDirs });
    if (!r.ok) throw new PatchError('書き換えた文書に誤りがあるので、書き込みませんでした', { errors: r.errors });
    warnings = r.warnings;
  }
  return { text: crlf ? text.replace(/\n/g, '\r\n') : text, doc: current, reformatted, warnings };
}
