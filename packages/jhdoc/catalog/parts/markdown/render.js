// markdown 部品 (自由なブロック): 決まった部品で書けない内容を Markdown で書く。
// HTML は ctx.el / ctx.inline などでだけ作る (文字列はすべてエスケープされる)。生の HTML は文字のまま出る。
// 同じ入力からは必ず同じ文字列を返す (時刻・乱数を使わない)。
//
// 読む書き方 (ブロック): 見出し (#)・段落・箇条書き (- * + / 1.)・入れ子・チェック ([ ] [x])・引用 (>)・
// コード (```)・表 (| a | b |)・区切り線 (---)。文の中はインライン記法 (仕様 9 章) と同じ。
// 本文はまるごと 1 つの欄 (data-jh-multi): エディタではクリックすると原文に戻って直せる。

const FENCE = /^ {0,3}(```+|~~~+)\s*([\w-]*)\s*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

const indentOf = (s) => s.replace(/\t/g, '    ').match(/^ */)[0].length;
const isBlank = (s) => !s.trim();

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let buf = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { buf += '|'; i++; continue; }
    if (s[i] === '|') { cells.push(buf.trim()); buf = ''; continue; }
    buf += s[i];
  }
  cells.push(buf.trim());
  return cells;
}

/** 行の並び → ブロックの木 */
function parseBlocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[1][0] === '`' ? '`' : '~'}{${fence[1].length},}\\s*$`);
      const body = [];
      i++;
      while (i < lines.length && !close.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push({ t: 'code', lang: fence[2], text: body.join('\n') });
      continue;
    }

    const h = HEADING.exec(line);
    if (h) { out.push({ t: 'h', level: h[1].length, text: h[2] }); i++; continue; }

    if (HR.test(line)) { out.push({ t: 'hr' }); i++; continue; }

    if (QUOTE.test(line)) {
      const body = [];
      while (i < lines.length && !isBlank(lines[i]) && QUOTE.test(lines[i])) body.push(QUOTE.exec(lines[i++])[1]);
      out.push({ t: 'quote', children: parseBlocks(body) });
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : null));
      const rows = [];
      i += 2;
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) rows.push(splitRow(lines[i++]));
      out.push({ t: 'table', head, align, rows });
      continue;
    }

    if (ITEM.test(line)) {
      const r = parseList(lines, i);
      out.push(r.node);
      i = r.next;
      continue;
    }

    // 段落: 空行か、ほかのブロックの始まりまで
    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && !FENCE.test(lines[i]) && !HEADING.test(lines[i])
      && !HR.test(lines[i]) && !QUOTE.test(lines[i]) && !(para.length && ITEM.test(lines[i]))) {
      para.push(lines[i++].trim());
    }
    out.push({ t: 'p', text: para.join('\n') });
  }
  return out;
}

/** 箇条書き: 同じ深さの項目を集め、深い行は項目の中身 (入れ子) にする */
function parseList(lines, start) {
  const first = ITEM.exec(lines[start]);
  const base = indentOf(first[1]);
  const ordered = /\d/.test(first[2]);
  const node = { t: ordered ? 'ol' : 'ul', start: ordered ? parseInt(first[2], 10) : null, items: [] };
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || indentOf(m[1]) !== base || /\d/.test(m[2]) !== ordered) break;
    let text = m[3];
    let check = null;
    const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
    if (task) { check = task[1] !== ' '; text = task[2]; }
    const body = [];
    i++;
    // 続きの行: 項目より深い行 (入れ子の箇条書き・続きの文)。空行のあとも深ければ続き
    while (i < lines.length) {
      const l = lines[i];
      if (isBlank(l)) {
        if (i + 1 < lines.length && !isBlank(lines[i + 1]) && indentOf(lines[i + 1]) > base) { body.push(''); i++; continue; }
        break;
      }
      if (indentOf(l) <= base) break;
      body.push(l);
      i++;
    }
    const inner = body.length ? parseBlocks(dedent(body)) : [];
    // 続きの文 (入れ子でない段落) は項目の文につなげる
    while (inner.length && inner[0].t === 'p') text += `\n${inner.shift().text}`;
    node.items.push({ text, check, children: inner });
    while (i < lines.length && isBlank(lines[i]) && i + 1 < lines.length && ITEM.test(lines[i + 1]) && indentOf(ITEM.exec(lines[i + 1])[1]) === base) i++;
  }
  return { node, next: i };
}

function dedent(lines) {
  const n = Math.min(...lines.filter((l) => !isBlank(l)).map(indentOf));
  return lines.map((l) => l.replace(/\t/g, '    ').slice(n));
}

function renderTree(nodes, ctx) {
  return nodes.map((n) => {
    switch (n.t) {
      case 'h': return ctx.el(`h${Math.min(6, n.level + 2)}`, { class: ['md-h', `md-h${n.level}`] }, ctx.inline(n.text));
      case 'p': return ctx.el('p', {}, ctx.inline(n.text));
      case 'hr': return ctx.el('hr', {});
      case 'quote': return ctx.el('blockquote', {}, renderTree(n.children, ctx));
      case 'code': return ctx.el('pre', { class: 'md-code' }, ctx.el('code', { 'data-lang': n.lang || null }, ctx.text(n.text)));
      case 'table':
        return ctx.el('div', { class: 'md-table-wrap' }, ctx.el('table', { class: 'md-table' }, [
          ctx.el('thead', {}, ctx.el('tr', {}, n.head.map((c, j) => ctx.el('th', { class: n.align[j] && `is-${n.align[j]}` }, ctx.inline(c))))),
          ctx.el('tbody', {}, n.rows.map((r) => ctx.el('tr', {}, n.head.map((_, j) => ctx.el('td', { class: n.align[j] && `is-${n.align[j]}` }, ctx.inline(r[j] ?? '')))))),
        ]));
      case 'ul':
      case 'ol':
        return ctx.el(n.t, { start: n.t === 'ol' && n.start !== 1 ? String(n.start) : null, class: null },
          n.items.map((it) => ctx.el('li', { class: it.check == null ? null : it.check ? 'md-task is-done' : 'md-task' }, [
            it.check == null ? null : ctx.el('span', { class: 'md-box', 'aria-hidden': 'true' }, it.check ? '✓' : ''),
            ctx.inline(it.text),
            renderTree(it.children, ctx),
          ])));
      default: return null;
    }
  });
}

export default function render(b, ctx) {
  const lines = String(b.md || '').replace(/\r\n?/g, '\n').split('\n');
  return ctx.el('div', { root: true, class: 'jh-md' },
    ctx.el('div', { class: 'md-body', field: 'md', 'data-jh-multi': '', 'data-jh-free': '' }, renderTree(parseBlocks(lines), ctx)));
}
