// 重点: 急いでいる読み手に何が伝わるかを調べる。
//
// 文書には 3 段の重みがある。
//   1 要点 (meta.focus.points、3 つまで)   最初に読む。keypoints 部品が一番上に出す
//   2 章の一言 (section の lead)           拾い読みで目に入る。その章の結論
//   3 本文                                 根拠。細かい話は more 部品で折りたたむ
// skim() は、2 段目までと図の題・注意書きだけを集めたもの (拾い読みで目に入る所) と、重みが崩れている所を返す。
// 正しさや文章のうまさは見ない。数えられることだけを調べ、伝わるかどうかは読む側 (AI・人) が決める。
import { walkBlocks } from './walk.js';

export const MAX_POINTS = 3;
const POINT_CHARS = 50;
const LEAD_CHARS = 60;
const WALL_CHARS = 400; // 図や表をはさまずに続く文の目安
const SECTION_CHARS = 150; // これより短い章には一言を求めない
const BOLD_RATIO = 0.15;
const READ_PER_MIN = 500; // 日本語の黙読の目安 (文字/分)

// 読ませる文を持つ欄。図の中の短い名前・コマンド・実行結果は数えない
const PROSE = {
  text: ['text'], callout: ['text'], card: ['title', 'text'], list: ['items'], markdown: ['text'],
  glossary: ['items'], table: ['rows'], checklist: ['items'], timeline: ['items'],
};
const PROCEDURE_KEYS = ['title', 'text', 'caution', 'check'];
const FLOWING = new Set(['text', 'list', 'markdown']); // 続くと「文の壁」になる部品
const VISUAL = new Set(['diagram', 'er-diagram', 'seq-diagram', 'swimlane', 'flow', 'timeline', 'chart', 'stats', 'table', 'layers', 'compare', 'image', 'code', 'procedure', 'checklist', 'card', 'scene', 'tour', 'pages', 'tree', 'decision', 'math', 'calc']);

// 読まずに見て分かる形。表・カード・チェックリストは、中に文を書けばただの文章なので数えない
const FIGURE = new Set(['diagram', 'er-diagram', 'seq-diagram', 'swimlane', 'flow', 'timeline', 'chart', 'stats', 'layers', 'compare', 'image', 'scene', 'tour', 'tree', 'calc']);
const FIGURE_GAP = 1200; // 図がないまま続く文の目安 (表・カードの中の文も数える)。読むのに 2〜3 分
const CELL_CHARS = 30; // これより長いセルは、語ではなく文
const COUNTED = /\d+\s*(件|個|つ|項目|本|点|人|%|ファイル|モジュール)|[^\d.:]\s\d+(?=\s*(\(|（|\/|、|$))/; // 「指摘 8」「健全 6 件」のような数
const CODE_SPANS = 3; // 1 つの文章の中の `code` の目安

const strings = (v) => (typeof v === 'string' ? [v] : typeof v === 'number' ? [String(v)] : Array.isArray(v) ? v.flatMap(strings)
  : v && typeof v === 'object' ? Object.entries(v).filter(([k]) => k !== 'id').flatMap(([, x]) => strings(x)) : []);
const plain = (s) => String(s).replace(/\^\[(?:\[[^\]]*\]|[^\]])*\]/g, '').replace(/~~/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\{[^}]*\}/g, '$1').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

/**
 * 1 つの箱から枝を出して、件数を書いただけの図か。つながりも順番もないので、図で見せる意味がない
 * (図がないと言われて、警告を消すためだけに足されることが多い)
 */
function countsOnly(b) {
  if (b.part !== 'diagram' || b.steps || b.flows || (b.groups || []).length) return false;
  const nodes = b.nodes || [], edges = b.edges || [];
  if (nodes.length < 3 || edges.length !== nodes.length - 1 || nodes.some((n) => n.children)) return false;
  const root = edges[0].from, leaves = new Set(edges.map((e) => e.to));
  if (edges.some((e) => e.from !== root || e.label) || leaves.size !== edges.length || leaves.has(root)) return false;
  const counted = nodes.filter((n) => leaves.has(n.id) && COUNTED.test([n.label, n.sub, n.text].filter(Boolean).join(' ')));
  return counted.length * 2 > leaves.size;
}

/** ブロックが持つ読ませる文 (記法は残す) */
function proseOf(b) {
  if (b.part === 'procedure') {
    const steps = (list) => (list || []).flatMap((it) => [...PROCEDURE_KEYS.map((k) => it[k]).filter(Boolean), ...steps(it.items)]);
    return steps(b.items);
  }
  return (PROSE[b.part] || []).flatMap((k) => strings(b[k]));
}
const length = (list) => list.reduce((n, s) => n + plain(s).length, 0);

/**
 * @param {object} doc
 * @param {object} catalog
 * @returns {{ focus: object|null, skim: object[], seconds: number, minutes: number, weight: object, issues: object[] }}
 *   skim: 拾い読みで目に入る所を、出てくる順に。issues: { code, id?, message }
 */
export function skim(doc, catalog) {
  const focus = doc.meta?.focus || null;
  const points = focus?.points || [];
  const isDoc = doc.type === 'document';
  const issues = [];
  const add = (code, message, id) => issues.push({ code, ...(id ? { id } : {}), message });
  const seen = [];

  const all = []; // { b, top, folded, chars }
  const folded = new Set();
  const parents = new Map();
  const tops = new Map(); // ブロック → 一番上の章 (スライド)
  walkBlocks(doc, catalog, (b, { parent }) => {
    if (b.hidden) { folded.add(b); return; }
    if (parent && folded.has(parent)) folded.add(b);
    tops.set(b, parent ? tops.get(parent) : b);
    parents.set(b, parent);
    const prose = folded.has(b) ? [] : proseOf(b);
    if (b.part === 'more') folded.add(b); // 中のブロックは、開いた人だけが読む
    all.push({ b, top: tops.get(b), folded: folded.has(b) && b.part !== 'more', prose, chars: length(prose) });
  });
  const open = all.filter((x) => !x.folded);

  // ---- 拾い読みで目に入る所 -----------------------------------------------------
  seen.push({ kind: 'title', text: plain(doc.meta?.title || '') });
  if (doc.meta?.subtitle) seen.push({ kind: 'subtitle', text: plain(doc.meta.subtitle) });
  for (const { b } of open) {
    if (b.part === 'keypoints') points.forEach((p) => seen.push({ kind: 'point', text: plain(p.text), ...(p.at ? { at: p.at } : {}) }));
    else if (b.part === 'section') seen.push({ kind: 'section', id: b.id, text: plain(b.title), lead: b.lead ? plain(b.lead) : null });
    else if (b.part === 'slide') { if (b.title) seen.push({ kind: 'slide', id: b.id, text: plain(b.title) }); }
    else if (b.part === 'callout') seen.push({ kind: 'callout', id: b.id, text: plain(b.text).slice(0, 80) });
    else if (b.caption) seen.push({ kind: b.part, id: b.id, text: plain(b.caption) });
  }
  const seconds = Math.max(5, Math.round(length(seen.flatMap((s) => [s.text, s.lead || ''])) / READ_PER_MIN * 60));
  const total = open.reduce((n, x) => n + x.chars, 0);

  // ---- 要点 ------------------------------------------------------------------
  if (!points.length) add('no-points', '要点が決まっていません。読み手に残したいことを 3 つまで、set-doc の meta.focus に書いてください ({ reader, goal, points: [{ text, at }] })');
  else {
    if (!open.some((x) => x.b.part === 'keypoints')) add('no-keypoints', '要点が画面に出ていません。keypoints を文書の一番上 (スライドは表紙の次) に置いてください');
    points.forEach((p, i) => {
      if (plain(p.text).length > POINT_CHARS) add('long-point', `要点 ${i + 1} が長すぎます (${plain(p.text).length} 文字、目安 ${POINT_CHARS} 文字)。1 つのことだけを言い切ってください`);
      if (!p.at) add('no-proof', `要点 ${i + 1} に、根拠の場所 (at) がありません。説明している章か図の id を書いてください`);
    });
  }

  // ---- 章の一言 -----------------------------------------------------------------
  const groups = open.filter((x) => x.top === x.b && (x.b.part === 'section' || x.b.part === 'slide'));
  const charsIn = new Map(groups.map((g) => [g.b, open.filter((x) => x.top === g.b).reduce((n, x) => n + x.chars, 0)]));
  if (isDoc) {
    // 節も見る: 大きな章では、読み手は節の題で拾い読みする。中の字数は下の節の分も足す
    const inside = new Map();
    for (const x of open) for (let s = x.b; s; s = parents.get(s)) if (s.part === 'section') inside.set(s, (inside.get(s) || 0) + x.chars);
    for (const { b } of open) {
      if (b.part === 'section' && !b.lead && inside.get(b) > SECTION_CHARS) add('no-lead', `章「${b.title}」に一言 (lead) がありません。この章で分かることを 1 文で書いてください (題のくり返しではなく結論)`, b.id);
    }
    for (const { b } of open) if (b.part === 'section' && b.lead && plain(b.lead).length > LEAD_CHARS) add('long-lead', `「${b.title}」の一言が長すぎます (${plain(b.lead).length} 文字、目安 ${LEAD_CHARS} 文字)`, b.id);
  }

  // ---- 同じ題の図表: 拾い読みでは見分けが付かない ----------------------------------------
  const captions = new Map();
  for (const { b } of open) if (b.caption) captions.set(plain(b.caption), [...(captions.get(plain(b.caption)) || []), b.id]);
  for (const [c, list] of captions) if (list.length >= 3) add('same-caption', `同じ題「${c}」の図や表が ${list.length} 個あります (${list.join(', ')})。それぞれ何が分かるかを題にしてください`, list[0]);

  // ---- 文の壁: 図や表をはさまずに続く文 ---------------------------------------------
  let run = 0, first = null;
  const wall = () => { if (run > WALL_CHARS && first) add('wall', `文だけが ${run} 文字続いています (目安 ${WALL_CHARS} 文字)。言いたいことを図・表・短い箇条書きにするか、細かい話を more に入れてください`, first.id); run = 0; first = null; };
  for (const { b, chars } of open) {
    if (VISUAL.has(b.part) || b.part === 'section' || b.part === 'slide') wall();
    else if (FLOWING.has(b.part)) { run += chars; first = first || b; }
  }
  wall();

  // ---- 図として働いていない図 -------------------------------------------------------
  const isFigure = (b) => FIGURE.has(b.part) && !countsOnly(b);
  for (const { b } of open) {
    if (countsOnly(b)) add('count-diagram', `図「${plain(b.caption || b.id)}」は、件数を枝に分けて並べただけです。件数は stats (1〜4 個) か chart の hbar で見せてください。図 (diagram) は、どこからどこへ・どの順で・どこで起きるかを見せるときに使います`, b.id);
    if (b.part !== 'diagram' && b.part !== 'swimlane') continue;
    const bare = (b.nodes || []).filter((n) => !n.label && n.kind !== 'start' && n.kind !== 'end');
    if (bare.length) add('unnamed-box', `図「${plain(b.caption || b.id)}」の箱に名前 (label) がなく、id がそのまま出ます: ${bare.map((n) => n.id).join(', ')}`, b.id);
  }

  // ---- 手で書いた章番号: 自動の番号と二重になる -------------------------------------------
  if (isDoc && doc.theme?.style?.numbering !== 'none') {
    const typed = open.filter(({ b }) => b.part === 'section' && b.numbered !== false && /^\s*(第\s*\d+\s*[章節]|\d+(\.\d+)*\s*[.．、)）](\s+|(?=[^\x00-\x7F])))/.test(plain(b.title)));
    if (typed.length) add('numbered-title', `章の題に番号が書かれています (${typed.map((x) => x.b.id).join(', ')})。番号は自動で付くので「2 1. …」のように二重になります。題から番号を消してください`, typed[0].b.id);
  }

  // ---- 図がないまま続く: 表やカードに分けてあっても、文字を読ませ続けることは同じ -----------------
  if (isDoc) {
    let gap = 0, heads = [], at = null;
    const flat = () => {
      if (gap > FIGURE_GAP) {
        const span = heads.length > 1 ? `「${heads[0]}」から「${heads[heads.length - 1]}」まで` : heads.length ? `「${heads[0]}」で` : '';
        add('no-figure', `${span}、図がないまま文字が ${gap} 文字続いています (目安 ${FIGURE_GAP} 文字。表の中の文も数えています)。つながりは diagram、比べる数は chart、変える前後は compare、大事な数は stats で見せ、同じことを書いた文を消してください`, at);
      }
      gap = 0; heads = []; at = null;
    };
    for (const { b, chars } of open) {
      if (isFigure(b)) { flat(); continue; }
      if (b.part === 'section' && b.title) heads.push(plain(b.title));
      if (chars) { gap += chars; at = at || b.id; }
    }
    flat();
  }

  // ---- 文章の表: 見比べられない ------------------------------------------------------
  for (const { b } of open) {
    if (b.part !== 'table') continue;
    if (Math.max(0, ...(b.rows || []).map((r) => r.length)) < 3) continue; // 2 列の表は、名前と説明でよい
    const cells = (b.rows || []).flat().map((c) => plain(c ?? '').length);
    const long = cells.filter((n) => n > CELL_CHARS).length;
    if (long >= 3 && long / cells.length >= 0.25) add('wordy-table', `表「${plain(b.caption || b.id)}」は ${cells.length} 個のセルのうち ${long} 個が文です (${CELL_CHARS} 文字を超えています)。表は見比べるためのもの。セルは語か短い句にし、説明は more に入れてください`, b.id);
  }

  // ---- 文中の名前だらけ: ファイル名・行番号・設定名が文の流れを切る ------------------------------
  const coded = open.filter(({ b }) => ['text', 'callout', 'list'].includes(b.part))
    .filter(({ b, prose }) => (b.part === 'list' ? prose : [prose.join(' ')]).some((s) => (s.match(/`[^`]+`/g) || []).length > CODE_SPANS));
  if (coded.length) add('code-in-prose', `ファイル名や設定名 (\`code\`) が 1 つの文章に ${CODE_SPANS} 個より多く入っている所が ${coded.length} か所あります (${coded.map((x) => x.b.id).join(', ')})。文には何が起きるかだけを書き、場所の一覧は 2 列の table か more に移してください`, coded[0].b.id);

  // ---- 強調のしすぎ: どこも強いと、どこも目立たない ------------------------------------
  const callouts = open.filter((x) => x.b.part === 'callout');
  const limit = Math.max(3, groups.length);
  if (callouts.length > limit) add('too-many-callouts', `囲み (callout) が ${callouts.length} 個あります (目安 ${limit} 個まで)。読み飛ばすと困るものだけを残し、ほかは本文か more にしてください`, callouts[limit].b.id);
  const prose = open.flatMap((x) => x.prose);
  const bold = prose.reduce((n, s) => n + [...s.matchAll(/\*\*(.+?)\*\*/g)].reduce((m, x) => m + plain(x[1]).length, 0), 0);
  if (total > 300 && bold / total > BOLD_RATIO) add('too-much-bold', `太字が本文の ${Math.round(bold / total * 100)}% あります (目安 ${BOLD_RATIO * 100}% まで)。1 段落に 1 か所までにしてください`);

  // ---- 重みの偏り: 要点を支えていない長い章 --------------------------------------------
  const byId = new Map(all.map((x) => [x.b.id, x.b]));
  const proofs = new Set(points.map((p) => tops.get(byId.get(p.at))).filter(Boolean));
  if (proofs.size && groups.length > 2) {
    for (const { b } of groups) {
      const share = total ? charsIn.get(b) / total : 0;
      if (!proofs.has(b) && share > 0.3 && charsIn.get(b) > WALL_CHARS) add('heavy-side', `「${b.title}」は要点の根拠ではないのに、本文の ${Math.round(share * 100)}% を占めています。短くするか、more に入れるか、要点にしてください`, b.id);
    }
  }

  return {
    focus,
    skim: seen,
    seconds,
    minutes: Math.max(1, Math.round(total / READ_PER_MIN)),
    weight: {
      chars: total,
      folded: all.filter((x) => x.folded).reduce((n, x) => n + length(x.b.hidden ? [] : proseOf(x.b)), 0),
      visuals: open.filter((x) => VISUAL.has(x.b.part)).length,
      figures: open.filter((x) => FIGURE.has(x.b.part) && !countsOnly(x.b)).length,
      callouts: callouts.length,
      sections: groups.map((g) => ({ id: g.b.id, chars: charsIn.get(g.b), ...(proofs.has(g.b) ? { proof: true } : {}) })),
    },
    issues,
  };
}
