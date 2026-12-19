// 文書を、読むためだけの Markdown にする (元データ → Markdown)。
//
// 書き出した HTML の頭に入れる (render.js)。JH Editor も MCP も持たない AI に HTML を渡すと、先頭から長い CSS を読むことになり、
// 図は JS で描くので中身が分からない。頭の Markdown だけを読めば、画面と同じ内容が分かるようにする。
// 直すためのものではない (正は原文の YAML)。画面に出ないもの (hidden・note・requests) は入れない。
// 同じ入力からは必ず同じ文字列を返す。
import { parseInline } from './inline.js';
import { computeNumbers } from './numbers.js';
import { collectVars, formatNumber, STATUS_LABELS } from './body.js';
import { expandCustom } from './custom-parts.js';
import { compile, run } from './formula.js';
import { spansOf, isJoin } from './cells.js';
import { figureLines, chartAsTable, chartHead, chartValues } from './figure-lines.js';

const DECISIONS = { proposed: '提案中', accepted: '決定', rejected: '見送り', replaced: '差し替え済み' };
const join = (list) => list.filter(Boolean).join('\n\n');
const bullets = (list) => list.filter(Boolean).map((x) => `- ${x}`).join('\n');
const indent = (s, n) => s.split('\n').map((l) => (l ? ' '.repeat(n) + l : l)).join('\n');
/** 1 行にする (表の中・箇条書きの 1 項目) */
const oneLine = (s) => String(s ?? '').trim().replace(/\s*\n\s*/g, ' ');

function fence(code, lang = '') {
  const body = String(code ?? '').replace(/\n$/, '');
  const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
  const mark = '`'.repeat(longest + 1);
  return `${mark}${lang}\n${body}\n${mark}`;
}

function mdTable(head, rows, aligns = []) {
  const cell = (c) => oneLine(c).replace(/\|/g, '\\|');
  const width = Math.max(head.length, ...rows.map((r) => r.length));
  const line = (r) => `| ${Array.from({ length: width }, (_, i) => cell(r[i])).join(' | ')} |`;
  const rule = Array.from({ length: width }, (_, i) => (aligns[i] === 'right' ? '--:' : '---'));
  return [line(head), `| ${rule.join(' | ')} |`, ...rows.map(line)].join('\n');
}

/** 自由な HTML から文字だけを取り出す */
function htmlText(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->|<(style|script)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(?:br|\/(?:p|div|li|tr|h[1-6]|section|table|ul|ol))\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|lt|gt|quot|#39|amp);/g, (_, k) => ({ nbsp: ' ', lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' }[k]))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

const CALLOUTS = { warn: '注意', danger: '危険', success: '完了' };

/** 部品ごとの書き方。c は文書の値を引く道具 (下の makeTools) */
const PARTS = {
  section(b, c) {
    const n = c.numbers.get(b.id);
    return join([`${c.heading(n?.depth ?? 0)} ${[n?.label, n?.title ?? b.title].filter(Boolean).join(' ')}`, c.inline(b.lead), c.children(b)]);
  },
  slide(b, c) {
    const t = oneLine(b.title);
    return join([
      `## スライド ${c.slideNo.get(b)}${t ? `: ${t}` : ''}`, b.eyebrow, c.inline(b.subtitle), b.meta, c.children(b),
      b.notes ? `発表者ノート: ${b.notes.trim()}` : '',
    ]);
  },
  text: (b, c) => c.inline(b.text),
  markdown: (b, c) => String(b.text ?? '').trim().replace(/\[\]\(#([a-z0-9-]+)\)/g, (_, id) => c.ref(id)),
  html: (b) => join([b.title, htmlText(b.html)]),
  callout: (b, c) => `> ${[CALLOUTS[b.variant] ? `**${CALLOUTS[b.variant]}**` : '', b.title ? `**${b.title}**` : '', c.inline(b.text)].filter(Boolean).join(' ').replace(/\n/g, '\n> ')}`,
  card: (b, c) => join([b.title ? `**${b.title}**` : '', c.inline(b.text), c.children(b)]),
  list(b, c) {
    const walk = (items, ordered) => items.map((it, i) => {
      const o = it && typeof it === 'object' ? it : { text: it };
      const mark = ordered ? `${i + 1}. ` : '- ';
      return `${mark}${indent(c.inline(o.text), mark.length).trimStart()}${o.items?.length ? `\n${indent(walk(o.items, false), mark.length)}` : ''}`;
    }).join('\n');
    return walk(b.items || [], b.ordered);
  },
  table(b, c) {
    const cols = (b.columns || []).map((x) => (typeof x === 'string' ? { label: x } : x));
    const accent = new Set(b.accentRows || []);
    // つながったセルは、Markdown の表では表せないので、同じ中身をくり返す
    const raw = b.rows || [], spans = spansOf(raw, Math.max(1, cols.length, ...raw.map((r) => r.length)));
    cols.forEach((x, i) => { if (x.label === '<') cols[i] = { ...x, label: cols[i - 1]?.label ?? '' }; });
    const rows = raw.map((r, y) => r.map((w, x) => { const o = isJoin(w) ? spans.at(y, x) : null, v = o ? raw[o.r][o.c] : w; return typeof v === 'number' ? formatNumber(v) : c.inline(v); }));
    const marked = [...accent].filter((n) => rows[n - 1]).map((n) => `${n} 行目 (${rows[n - 1].slice(0, 2).map(oneLine).filter(Boolean).join(' / ')})`);
    return join([mdTable(cols.map((x) => c.inline(x.label)), rows, cols.map((x) => x.align)), marked.length ? `強調している行: ${marked.join('、')}` : '']);
  },
  stats: (b) => bullets((b.items || []).map((s) => `${s.label}: ${formatNumber(s.value)}${s.unit ? ` ${s.unit}` : ''}`)),
  flow: (b, c) => (b.items || []).map((x) => oneLine(c.inline(x))).join(' → '),
  timeline: (b, c) => bullets((b.items || []).map((t) => `${t.when != null ? `${t.when}: ` : ''}${t.label}${t.status === 'done' ? ' (済み)' : t.status === 'now' ? ' (今ここ)' : ''}${t.text ? ` — ${oneLine(c.inline(t.text))}` : ''}`)),
  glossary: (b, c) => bullets((b.items || []).map((g) => `**${g.label}**${g.reading ? ` (${g.reading})` : ''}: ${oneLine(c.inline(g.text))}`)),
  checklist: (b, c) => join([b.title ? `**${b.title}**` : '', (b.items || []).map((it) => {
    const about = [it.required ? '必須' : '', it.owner ? `担当: ${it.owner}` : '', it.due ? `期限: ${it.due}` : ''].filter(Boolean);
    return `- [ ] ${oneLine(c.inline(it.label))}${about.length ? ` (${about.join('、')})` : ''}${it.text ? ` — ${oneLine(c.inline(it.text))}` : ''}`;
  }).join('\n')]),
  code: (b, c) => join([
    b.title ? `**${b.title}**` : '', fence(c.vars(b.code), b.diff ? 'diff' : b.lang && b.lang !== 'text' ? b.lang : ''),
    b.expect ? `実行すると:\n\n${fence(c.vars(b.expect))}` : '', c.inline(b.expectNote),
  ]),
  procedure(b, c) {
    const step = (s) => {
      const runs = (s.run || []).map((r) => join([r.title, fence(c.vars(r.code), r.lang || b.lang || '')]));
      return join([
        `**手順 ${c.numbers.get(s.id)?.label ?? ''}: ${oneLine(c.inline(s.title))}**`, c.inline(s.text), s.caution ? `注意: ${c.inline(s.caution)}` : '', ...runs,
        s.expect ? `実行すると:\n\n${fence(c.vars(s.expect))}` : '', c.inline(s.expectNote), s.check ? `確認: ${c.inline(s.check)}` : '', ...(s.items || []).map(step),
      ]);
    };
    return join((b.items || []).map(step));
  },
  compare: (b, c) => join([`**${b.beforeLabel || '変える前'}**`, c.blocks(b.before), `**${b.afterLabel || '変えた後'}**`, c.blocks(b.after)]),
  tabs: (b, c) => join((b.children || []).filter((x) => !x.hidden).length ? (b.children || []).flatMap((x, i) => [`**${b.labels?.[i] ?? i + 1}** (切り替えの ${i + 1} つ目)`, c.blocks([x])]) : []),
  more: (b, c) => join([b.title ? `**${b.title}**` : '', c.children(b)]),
  columns: (b, c) => c.children(b),
  group: (b, c) => c.children(b),
  image: (b) => `(画像: ${oneLine(b.alt || b.asset)})`,
  placeholder: (b) => `(まだ書いていない: ${oneLine(b.intent)})`,
  vars: (b, c) => join([`**${b.title || '読む人が入れる値'}**`, bullets((b.items || []).map((v) => `${v.label || v.name}: ${v.default ?? ''}${v.text ? ` — ${oneLine(v.text)}` : ''}`)), '本文とコマンドの値は、上の値を入れて書いてある。']),
  'revision-history': (b, c) => join([`**${b.title || '改訂履歴'}**`, mdTable(['版', '日付', '作成者', '内容'], (c.meta.revisions || []).map((r) => [r.version, r.date, r.author, r.summary]))]),
  chart(b, c) {
    if (!chartAsTable(b)) return c.figure(b);
    const values = (b.series || []).map((s) => chartValues(b, s));
    return join([chartHead(b), mdTable(['', ...(b.series || []).map((s) => s.label)], (b.labels || []).map((l, i) => [l, ...values.map((v) => v[i] ?? '-')]), ['', ...values.map(() => 'right')])]);
  },
  quote: (b, c) => `> ${c.inline(b.text).replace(/\n/g, '\n> ')}${b.by || b.source ? `\n>\n> — ${[b.by, c.inline(b.source)].filter(Boolean).join('、')}` : ''}`,
  decision: (b, c) => join([`**決定: ${b.title}**${b.status ? ` (${DECISIONS[b.status]})` : ''}`, bullets([
    `決めたこと: ${oneLine(c.inline(b.text))}`, b.reason && `理由: ${oneLine(c.inline(b.reason))}`,
    ...(b.options || []).map((o) => `見送った案: ${o.label}${o.text ? ` — ${oneLine(c.inline(o.text))}` : ''}`), b.by && `決めた人: ${b.by}`, b.date && `日付: ${b.date}`,
  ])]),
  tree(b, c) {
    const walk = (items, depth) => items.flatMap((it) => {
      const o = typeof it === 'string' ? { label: it } : it;
      return [`${'  '.repeat(depth)}- ${o.label}${o.text ? ` — ${oneLine(c.inline(o.text))}` : ''}`, ...walk(o.items || [], depth + 1)];
    });
    return join([b.title ? `**${b.title}**` : '', walk(b.items || [], 0).join('\n')]);
  },
  math: (b, c) => join([`$$${b.tex}$$`, bullets((b.items || []).map((it) => `$${it.label}$: ${oneLine(c.inline(it.text))}`))]),
  approval: (b) => join([`**${b.title || '承認欄'}**`, mdTable((b.items || []).map((x) => x.label), [(b.items || []).map((x) => [x.name, x.date].filter(Boolean).join(' ') || '(未記入)')])]),
  attachment: (b, c) => join([`**${b.title || '添付'}**`, bullets((b.items || []).map((x) => `${x.label}${x.text ? ` — ${oneLine(c.inline(x.text))}` : ''} (この HTML に入っているファイル)`))]),
  tour: (b, c) => join([`(画像: ${oneLine(b.alt || b.asset)})`, (b.steps || []).map((s, i) => `${i + 1}. ${oneLine(c.inline(s.text))}`).join('\n')]),
  pages: (b, c) => join([b.title ? `**${b.title}**` : '', ...(b.children || []).filter((x) => x && !x.hidden).flatMap((x, i) => [`**${b.labels?.[i] ?? ''}** (${i + 1} ページ目)`, c.blocks([x])])]),
  calc(b) {
    const env = Object.fromEntries((b.inputs || []).map((x) => [x.id, x.value])), unit = (x) => (x.unit ? ` ${x.unit}` : '');
    const out = (b.outputs || []).map((o) => {
      const v = env[o.id] = run(compile(o.formula), env);
      return `${o.label} (${o.id}): ${Number.isFinite(v) ? formatNumber(Number(v.toFixed(o.digits ?? 0))) : '-'}${unit(o)} (式: ${o.formula})`;
    });
    return join([`**${b.title || '試算'}** (読む人が値を動かせる。結果は初めの値のときのもの)`, bullets([...(b.inputs || []).map((x) => `${x.label} (${x.id}): ${formatNumber(x.value)}${unit(x)} (${x.min}〜${x.max})`), ...out])]);
  },
  // 要点は文書の頭に書く。目次は見出しそのものから分かる
  keypoints: () => '',
  toc: () => '',
};
const FIGURE_PARTS = ['scene', 'diagram', 'seq-diagram', 'er-diagram', 'swimlane', 'layers'];
for (const name of FIGURE_PARTS) PARTS[name] = (b, c) => c.figure(b);

/** Markdown での書き方を持つ部品 (部品を足したときの抜けを、テストで見つけるため) */
export const MARKDOWN_PARTS = Object.keys(PARTS);

function makeTools(doc, catalog, numbering) {
  const numbers = computeNumbers(doc, catalog, { numbering }).map;
  const values = collectVars(doc, catalog);
  const ref = (id) => numbers.get(id)?.ref ?? `#${id}`;
  const notes = [];
  const inlineNodes = (nodes) => nodes.map((n) => {
    switch (n.t) {
      case 'text': return n.v;
      case 'br': return '\n';
      case 'code': return `\`${n.v}\``;
      case 'strong': return `**${inlineNodes(n.c)}**`;
      case 'em': return `*${inlineNodes(n.c)}*`;
      case 'strike': return `~~${inlineNodes(n.c)}~~`;
      case 'note': { // 同じ文の注は同じ番号
        const v = inlineNodes(n.c);
        if (!notes.includes(v)) notes.push(v);
        return `[^${notes.indexOf(v) + 1}]`;
      }
      case 'math': return `$${n.v}$`;
      case 'role': return inlineNodes(n.c);
      case 'var': return values.get(n.name) ?? `{{${n.name}}}`;
      case 'ref': return ref(n.id);
      case 'link': return n.id == null ? `[${inlineNodes(n.c)}](${n.href})` : `${inlineNodes(n.c)}${numbers.has(n.id) ? ` (${ref(n.id)})` : ''}`;
      default: return '';
    }
  }).join('');
  const c = {
    meta: doc.meta || {}, numbers, ref, notes,
    slideNo: new Map((doc.body || []).filter((b) => b && b.part === 'slide' && !b.hidden).map((b, i) => [b, i + 1])),
    heading: (depth) => '#'.repeat(Math.min(6, depth + 2)),
    inline: (s) => (s == null ? '' : inlineNodes(parseInline(String(s).trim()))),
    vars: (s) => String(s ?? '').replace(/\{\{([a-z][a-z0-9_-]{0,39})\}\}/g, (all, name) => values.get(name) ?? all),
    figure: (b) => bullets(figureLines(b.part, b)),
    children: (b) => c.blocks(b.children),
    blocks: (list) => join((Array.isArray(list) ? list : []).map(block)),
  };
  function block(b) {
    if (!b || b.hidden) return '';
    const part = catalog.parts.get(b.part);
    if (part?.custom) return c.blocks(expandCustom(part, b));
    const write = Object.prototype.hasOwnProperty.call(PARTS, b.part) ? PARTS[b.part] : null;
    const text = write ? write(b, c) : c.children(b);
    if (!b.caption) return text;
    return join([`**${[numbers.get(b.id)?.label, c.inline(b.caption)].filter(Boolean).join(': ')}**`, text]);
  }
  return c;
}

/**
 * @param {object} doc 部品の既定を当てた文書
 * @param {object} catalog 自作部品も足したカタログ
 * @param {{ numbering?: string, points?: boolean }} [opts] points: 画面に要点を出していない文書でも、要点を頭に書くか
 */
export function toMarkdown(doc, catalog, { numbering = 'decimal', points = true } = {}) {
  const c = makeTools(doc, catalog, numbering);
  const m = c.meta;
  const facts = [['状態', STATUS_LABELS[m.status]], ['担当', m.owner], ['期限', m.due], ['文書番号', m.docNo], ['版', m.version], ['日付', m.date], ['作成者', m.author],
    ...(m.approvals || []).filter((a) => a.version === m.version).map((a) => [a.role, `${a.name} (${a.date})`])];
  const shown = points ? m.focus?.points || [] : [];
  return `${join([
    `# ${m.title}`, m.subtitle, bullets(facts.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)),
    shown.length ? `## 要点\n\n${shown.map((p, i) => `${i + 1}. ${oneLine(c.inline(p.text))}${p.at && c.numbers.has(p.at) ? ` (根拠: ${c.ref(p.at)})` : ''}`).join('\n')}` : '',
    c.blocks(doc.body), c.notes.map((n, i) => `[^${i + 1}]: ${oneLine(n)}`).join('\n'),
  ])}\n`;
}
