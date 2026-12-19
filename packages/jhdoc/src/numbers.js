// 番号 (仕様 5.7 と 14.2)。番号は描画のたびに計算し、データには書かない。
//
//   section       章番号 1 / 1.2 / 1.2.3 (numbered: false の章と、その中は番号なし)
//   caption       part.json で "caption": "figure" | "table" を宣言した部品に caption を書くと 図 n / 表 n
//   numberItems   part.json で宣言した部品 (procedure) の項目に 手順 n / 手順 1-2
//
// 文の中の [](#id) は、ここで作る refLabel に置き換わる。
import { walkBlocks } from './walk.js';

const CAPTION_NAMES = { figure: '図', table: '表' };

/** 章番号の見せ方 (スタイルの numbering) */
export function sectionLabel(number, depth, numbering) {
  if (!number || numbering === 'none') return '';
  if (numbering === 'chapter' && depth === 0) return `第 ${number} 章`;
  return number;
}

/**
 * @returns {{ map: Map<string, { kind: string, label: string, ref: string, title?: string, depth?: number }>, sections: object[] }}
 *   map: id → 番号。label は見出しに出す番号、ref は [](#id) で置き換わる文字
 *   sections: 目次の木 { id, title, label, depth, children }
 */
/** 題の中の参照 [文字](#id)・[](#id) を、ただの文字にする (題・目次・一覧ではリンクにしない)。指す先がなければ、空のかっこごと消す */
export function plainTitle(title, refOf = () => null) {
  return String(title ?? '').replace(/\^\[[^\]]*\]/g, '').replace(/\[([^\]]*)\]\(#([a-z0-9][a-z0-9-]*)\)/g, (_, text, id) => text || refOf(id) || '')
    .replace(/\s*[(（]\s*[)）]/g, '').trim();
}

export function computeNumbers(doc, catalog, { numbering = 'decimal' } = {}) {
  const map = new Map();
  const counters = { figure: 0, table: 0 };
  const sections = [];
  const hidden = new Set();
  const secStack = []; // { node, count }
  const rootCounter = { count: 0 };

  walkBlocks(doc, catalog, (b, { parent }) => {
    if (b.hidden || (parent && hidden.has(parent))) { hidden.add(b); return; }
    if (typeof b.id !== 'string') return;
    const part = catalog.parts.get(b.part);
    if (!part) return;

    if (b.part === 'section') {
      // 親の章を探す (section の中の section だけが入れ子になる)
      while (secStack.length && secStack[secStack.length - 1].block !== parent) secStack.pop();
      const parentEntry = secStack[secStack.length - 1];
      const depth = parentEntry ? parentEntry.depth + 1 : 0;
      const numbered = b.numbered !== false && (!parentEntry || parentEntry.number);
      let number = '';
      if (numbered) {
        const holder = parentEntry || rootCounter;
        holder.count = (holder.count || 0) + 1;
        number = parentEntry ? `${parentEntry.number}.${holder.count}` : String(holder.count);
      }
      const label = sectionLabel(number, depth, numbering);
      const node = { id: b.id, title: String(b.title ?? ''), label, depth, children: [] };
      (parentEntry ? parentEntry.node.children : sections).push(node);
      secStack.push({ block: b, node, depth, number, count: 0 });
      map.set(b.id, {
        kind: 'section', label, depth, title: node.title,
        ref: number && numbering !== 'none' ? (numbering === 'chapter' && depth === 0 ? label : `${number} 節`) : `「${node.title}」`,
      });
      return;
    }

    if (part.caption && b.caption) {
      const n = ++counters[part.caption];
      const label = `${CAPTION_NAMES[part.caption]} ${n}`;
      map.set(b.id, { kind: part.caption, label, ref: label });
    }

    if (part.numberItems && Array.isArray(b.items)) {
      const name = part.numberItems;
      const start = Number.isInteger(b.start) ? b.start : 1;
      const visit = (items, prefix) => items.forEach((it, i) => {
        if (!it || typeof it !== 'object') return;
        const no = prefix ? `${prefix}-${i + 1}` : String(start + i);
        if (typeof it.id === 'string') map.set(it.id, { kind: 'item', label: no, ref: `${name} ${no}` });
        if (Array.isArray(it.items)) visit(it.items, no);
      });
      visit(b.items, '');
    }
  });
  // 図表の番号が決まってから、章の題の中の参照を文字にする
  const tidy = (list) => list.forEach((n) => {
    if (n.title.includes('](#')) {
      const title = plainTitle(n.title, (id) => map.get(id)?.ref ?? null);
      const own = map.get(n.id);
      map.set(n.id, { ...own, title, ref: own.ref === `「${n.title}」` ? `「${title}」` : own.ref });
      n.title = title;
    }
    tidy(n.children);
  });
  tidy(sections);
  return { map, sections };
}
