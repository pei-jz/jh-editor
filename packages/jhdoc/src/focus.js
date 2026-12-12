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
  text: ['text'], callout: ['text'], quote: ['text'], card: ['title', 'body'], list: ['items'], markdown: ['md'],
  deflist: ['items'], glossary: ['items'], table: ['rows'], checklist: ['items'], timeline: ['items'],
};
const PROCEDURE_KEYS = ['title', 'body', 'caution', 'check'];
const FLOWING = new Set(['text', 'list', 'markdown', 'quote']); // 続くと「文の壁」になる部品
const VISUAL = new Set(['diagram', 'system-map', 'er-diagram', 'seq-diagram', 'swimlane', 'flow', 'timeline', 'chart', 'stats', 'stat', 'table', 'layers', 'stack3d', 'screen-layers', 'compare', 'image', 'terminal', 'procedure', 'checklist', 'card', 'deflist']);

const strings = (v) => (typeof v === 'string' ? [v] : typeof v === 'number' ? [String(v)] : Array.isArray(v) ? v.flatMap(strings)
  : v && typeof v === 'object' ? Object.entries(v).filter(([k]) => k !== 'id').flatMap(([, x]) => strings(x)) : []);
const plain = (s) => String(s).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\{[^}]*\}/g, '$1').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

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
      callouts: callouts.length,
      sections: groups.map((g) => ({ id: g.b.id, chars: charsIn.get(g.b), ...(proofs.has(g.b) ? { proof: true } : {}) })),
    },
    issues,
  };
}
