// 本文を描く (元データ → 本文の HTML)。サーバー (render.js) とブラウザ (client.js) の両方で動く。
//
// ファイルを読まない・検証しない・時刻や乱数を使わない。同じ入力からは必ず同じ文字列を返す。
// ブラウザ用の束に入るので、ajv や yaml を使うモジュールを import しない。
import { isSafe, escapeHtml, element, trusted, scriptJson } from './html.js';
import { inlineToHtml } from './inline.js';
import { mathToHtml } from './math.js';
import { walkBlocks } from './walk.js';
import { computeNumbers } from './numbers.js';
import { figureLines } from './figure-lines.js';

export const STATUS_LABELS = { draft: '下書き', review: 'レビュー中', final: '確定' };

/** 数値を 3 桁区切りで書く (components.js のカウントアップの最終値と同じ書き方) */
export function formatNumber(v) {
  const n = Number(v);
  const decimals = (String(n).split('.')[1] || '').length;
  const p = n.toFixed(decimals).split('.');
  p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return p.join('.');
}

// 図の中の文字を、検索・読み上げで見つかる見えない一覧にする (仕様 17 章)。図は JS で描くので、そのままでは見つからない
const FIGURE_TEXT_KEYS = ['label', 'sub', 'name', 'text'];
const NOT_DATA = ['id', 'part', 'variant', 'step', 'hidden', 'note', 'caption'];
const FIGURE_TEXT_LISTS = ['labels', 'participants'];
export function figureText(data) {
  const out = [];
  const seen = new Set();
  const add = (s) => {
    const t = String(s).replace(/\s+/g, ' ').trim();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  };
  const walk = (v, key) => {
    if (Array.isArray(v)) {
      if (FIGURE_TEXT_LISTS.includes(key)) v.forEach((x) => typeof x === 'string' && add(x));
      else v.forEach((x) => walk(x, key));
      return;
    }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'string' && FIGURE_TEXT_KEYS.includes(k)) add(x);
        else if (k === 'columns' && Array.isArray(x)) x.forEach((c) => add(typeof c === 'string' ? c.trim().split(/\s+/)[0] : c?.name ?? ''));
        else walk(x, k);
      }
    }
  };
  walk(data, '');
  return out;
}

/**
 * 部品の render.js に渡す道具。部品はこれを通してしか HTML を作れない。
 */
function makeContext(state, block) {
  const slides = state.doc.type === 'slides';
  const ctx = {
    block,
    doc: state.doc,
    /** スタイルの選択肢 (テーマの既定 + 文書の指定) */
    style: state.style,
    /** 要素を作る。attrs.root: true でブロックの印 (data-jh-id・ステップ) を付ける。attrs.field でフィールドの印を付ける */
    el(tag, attrs = {}, children) {
      const a = { ...attrs };
      if (a.root) {
        delete a.root;
        const cls = [].concat(a.class || []);
        if (block.step != null && slides) cls.push('step');
        a.class = cls;
        const out = element(tag, a, children); // data-jh-id は下で先頭に 1 つだけ付ける
        // data-jh-id と data-step は element の後ろではなく先頭に入れる (属性の並びを一定にするため)
        const change = state.changes?.get(block.id);
        const extra = ` data-jh-id="${escapeHtml(block.id)}" data-jh-part="${escapeHtml(block.part)}"`
          + (block.step != null && slides ? ` data-step="${Number(block.step)}"` : '')
          + (change ? ` data-jh-change="${change}"` : '')
          + (state.points?.has(block.id) ? ` data-jh-point="${state.points.get(block.id)}"` : ''); // 要点の根拠
        return trusted(out.html.replace(/^<([a-z0-9]+)/, `<$1${extra}`));
      }
      return element(tag, a, children, { blockId: block.id });
    },
    /** ただの文字 (エスケープする) */
    text(s) { return trusted(escapeHtml(s ?? '')); },
    /** 改行を <br> にする文字 */
    lines(s) { return trusted(escapeHtml(s ?? '').replace(/\r?\n/g, '<br>')); },
    /** インライン記法 (仕様 9 章) */
    inline(s) { return trusted(inlineToHtml(s ?? '', (id) => state.numbers.get(id)?.ref ?? null, (name) => state.vars?.get(name) ?? null, state.notes ? (html) => noteMark(state, html) : null)); },
    /** 数式 (1 行を使う) */
    math(s, { block: wide = true } = {}) { try { return mathToHtml(s, { block: wide }); } catch (e) { return element('code', {}, String(s ?? '')); } },
    /** ここまでに出てきた注の並びを描いて、ためた分を空にする (スライドは 1 枚ごと) */
    notes() { return slides ? trusted(notesHtml(state)) : null; },
    /**
     * コマンドや出力の文字。{{name}} (vars 部品で宣言した変数) だけを、読む人が入れた値に置き換わる印にする。
     * 記法 (**太字** など) は効かせない (コマンドの文字をそのまま見せるため)
     */
    plainWithVars(s) {
      return trusted(String(s ?? '').split(/(\{\{[a-z][a-z0-9_-]{0,39}\}\})/).map((part, i) => {
        if (i % 2 === 0) return escapeHtml(part);
        const name = part.slice(2, -2);
        if (!state.vars?.has(name)) return escapeHtml(part);
        return `<span class="jh-var" data-var="${escapeHtml(name)}">${escapeHtml(state.vars.get(name))}</span>`;
      }).join(''));
    },
    /** 文の中に、読む人が値を入れる変数 ({{name}}) があるか */
    usesVars(s) { return [...String(s ?? '').matchAll(/\{\{([a-z][a-z0-9_-]{0,39})\}\}/g)].some((m) => !!state.vars?.has(m[1])); },
    /** 文書の変数の既定値 (vars 部品) */
    vars(name) { return state.vars?.get(name) ?? null; },
    /**
     * 自由な HTML (html 部品) を、スクリプトの動かない枠 (iframe sandbox) の中に描く。
     * 部品から iframe・srcdoc は作れないので、エンジンが作る。中の HTML は外へ通信できない (CSP)。
     * 高さは実行部品 (components.js) が中身に合わせる。height (px) を渡すとその高さで止める
     */
    sandbox(html, { height = null, title = '' } = {}) {
      return trusted(sandboxFrame(html, { height, title }));
    },
    /** 数値の表記 */
    number(v) { return formatNumber(v); },
    /** 番号 (章・図表・手順)。{ kind, label, ref, depth } */
    numberOf(id) { return state.numbers.get(id) || null; },
    /** 目次の木 (section から作る) */
    sections() { return state.sections; },
    /** 子ブロック (children) を描く */
    children(b = block) { return renderBlocks(state, b.children, b, 'children'); },
    /** ブロックの配列を描く (compare の before / after など) */
    blocks(list) {
      const slot = Object.keys(block).find((k) => block[k] === list) || 'children';
      return renderBlocks(state, list, block, slot);
    },
    /** この部品のデータだけ (共通のキーと caption を除いたもの)。図の部品が実行部品に渡す */
    fields() {
      return Object.fromEntries(Object.entries(block).filter(([k]) => !NOT_DATA.includes(k)));
    },
    /** 図の部品のデータ: <script type="application/json">。実行部品は、中の文字をいつも文字として扱う (HTML にしない) */
    data(value) {
      return trusted(`<script type="application/json">${scriptJson(value)}</script>`);
    },
    /**
     * 図・表の入れ物。caption があれば「図 1 …」の題を付ける (仕様 5.7)。ブロックの印は入れ物に付く。
     * text に図のデータを渡すと、図の中身 (つながり・順番も分かる文) を見えない一覧として添える
     */
    figure(content, { class: cls, text } = {}) {
      const label = state.numbers.get(block.id)?.label;
      const cap = block.caption
        ? ctx.el('figcaption', { class: 'jh-caption' }, [
          label ? ctx.el('span', { class: 'jh-caption-no' }, label) : null,
          ctx.el('span', { field: 'caption' }, ctx.inline(block.caption)),
        ])
        : null;
      const words = text ? figureLines(block.part, text) || figureText(text) : [];
      const sr = words.length ? ctx.el('ul', { class: 'jh-sr-only' }, words.map((w) => ctx.el('li', {}, w))) : null;
      return ctx.el(block.caption ? 'figure' : 'div', { root: true, class: ['jh-fig', cls] }, [content, sr, cap]);
    },
  };
  return ctx;
}

// 自由な HTML の枠。中の文書には、外へ通信させない CSP を付け、ページの移動 (meta refresh・base) を外す
const FREE_CSP = "default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'";
function sandboxFrame(html, { height, title }) {
  const body = String(html ?? '')
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');
  const doc = '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + `<meta http-equiv="Content-Security-Policy" content="${FREE_CSP}">`
    + '<style>html,body{margin:0;padding:0;background:transparent}</style>'
    + `</head><body>${body}</body></html>`;
  const h = Number.isFinite(Number(height)) && Number(height) > 0 ? Math.round(Number(height)) : null;
  // allow-same-origin だけを付ける (allow-scripts は付けない): 中のスクリプトは動かず、外側の実行部品が高さを測れる
  return `<iframe class="jh-free-frame" sandbox="allow-same-origin" referrerpolicy="no-referrer"`
    + ` title="${escapeHtml(title || 'HTML')}"`
    + (h ? ` height="${h}" data-fixed-height=""` : ' height="120"')
    + ` srcdoc="${escapeHtml(doc)}"></iframe>`;
}

/**
 * 注 ^[...] の番号の印。同じ文の注は同じ番号にする (同じ出典を何度も引くため)。
 * 部品は中の文を先に描くことがあるので、番号は本文ができてから出てくる順に付け直す (numberNotes)
 */
function noteMark(state, html) {
  let i = state.notes.indexOf(html);
  if (i < 0) i = state.notes.push(html) - 1;
  const n = state.noteBase + i + 1;
  return `<sup class="jh-fn"><a href="#jh-note-${n}" data-note="${n}">${n}</a></sup>`;
}

function notesHtml(state) {
  if (!state.notes?.length) return '';
  const out = `<ol class="jh-notes" start="${state.noteBase + 1}">${state.notes.map((h, i) => `<li id="jh-note-${state.noteBase + i + 1}">${h}</li>`).join('')}</ol>`;
  state.noteBase += state.notes.length;
  state.notes = [];
  return out;
}

/** 文書の注の番号を、本文に出てくる順に付け直す。@returns 番号を直した本文 */
function numberNotes(state, html) {
  const order = new Map();
  const out = html.replace(/<sup class="jh-fn"><a href="#jh-note-\d+" data-note="(\d+)">\d+<\/a><\/sup>/g, (_, k) => {
    const first = !order.has(k);
    if (first) order.set(k, order.size + 1);
    const n = order.get(k);
    return `<sup class="jh-fn"${first ? ` id="jh-noteref-${n}"` : ''}><a href="#jh-note-${n}" data-note="${n}">${n}</a></sup>`;
  });
  state.notes = [...order.keys()].map((k) => state.notes[Number(k) - 1]);
  return out;
}

/** vars 部品で宣言した変数の既定値。name → 既定値 (文字) */
export function collectVars(doc, catalog) {
  const map = new Map();
  walkBlocks(doc, catalog, (b) => {
    if (b.part !== 'vars' || b.hidden || !Array.isArray(b.items)) return;
    for (const it of b.items) if (it && typeof it.name === 'string' && !map.has(it.name)) map.set(it.name, String(it.default ?? ''));
  });
  return map;
}

/** 要点 (meta.focus.points) の根拠のブロック id → 要点の番号 ("1"、2 つを支えるなら "1・2") */
function collectPoints(doc) {
  const map = new Map();
  (doc.meta?.focus?.points || []).forEach((p, i) => { if (p && p.at) map.set(p.at, map.has(p.at) ? `${map.get(p.at)}・${i + 1}` : String(i + 1)); });
  return map;
}

/**
 * 部品が使う実行部品 (part.json の runtime) のうち、このブロックで要るものか。
 * { name, when: { view: '3d' } } と書いたものは、値が合うブロックがあるときだけ入れる (使わない図の仕組みを HTML に入れない)
 */
function needsRuntime(r, block) {
  return !r.when || Object.entries(r.when).every(([k, v]) => [].concat(v).includes(block[k]));
}

export function renderBlock(state, block) {
  if (!block || block.hidden) return '';
  const part = state.catalog.parts.get(block.part);
  state.usedParts.add(block.part);
  if (state.runtimes) for (const r of part.runtime || []) if (needsRuntime(r, block)) state.runtimes.add(r.name || r);
  const data = {};
  for (const [k, v] of Object.entries(block)) if (!['part', 'hidden', 'note'].includes(k)) data[k] = v;
  const out = part.render(data, makeContext(state, block));
  if (!isSafe(out)) throw new Error(`部品 ${block.part} の render.js は ctx.el などで作った HTML を返してください`);
  return out.html;
}

/**
 * ブロックの並びを描く。前の版と比べるときは、削除したブロックを元の位置に置く (表示を切り替えたときだけ見える)
 */
export function renderBlocks(state, list, parent = null, slot = 'body') {
  if (!Array.isArray(list)) return trusted('');
  const ghosts = state.removed?.get(`${parent ? parent.id : ''}|${slot}`) || [];
  const ghostHtml = (g) => removedHtml(state, g);
  const out = [];
  for (const b of list) {
    for (const g of ghosts) if (g.before && b && g.before === b.id) out.push(ghostHtml(g));
    out.push(renderBlock(state, b));
  }
  for (const g of ghosts) if (!g.before || !list.some((b) => b && b.id === g.before)) out.push(ghostHtml(g));
  return trusted(out.join('\n'));
}

/** 削除したブロック: 前の版の内容で描き、id の印を外して包む */
function removedHtml(state, g) {
  const inner = renderBlock(state.oldState, g.block).replace(/ data-jh-id="/g, ' data-jh-old-id="').replace(/ data-jh-change="[a-z]+"/g, '');
  return element('div', { class: 'jh-removed', 'data-jh-change': 'removed', 'data-jh-removed-id': g.id }, trusted(inner)).html;
}

/** 文書の頭 (仕様 14.1): 上に固定する細い帯と、本文の先頭の表紙 */
export function documentHead(doc, style, logo = '') {
  const m = doc.meta || {};
  const status = m.status ? element('span', { class: ['jh-status', `is-${m.status}`] }, STATUS_LABELS[m.status]) : null;
  const bar = element('header', { class: 'jh-doc-bar' }, [
    element('button', { type: 'button', class: 'jh-nav-toggle', 'aria-expanded': 'false', 'aria-controls': 'jh-doc-nav' }, '目次'),
    m.docNo ? element('span', { class: 'jh-doc-bar-no' }, m.docNo) : null,
    element('span', { class: 'jh-doc-bar-title' }, m.title),
    m.version ? element('span', { class: 'jh-doc-bar-version' }, `版 ${m.version}`) : null,
    status,
  ]);
  // 版は改訂履歴と揃えるので、ここでは直させない (bump で上げる)
  // 題のすぐ下の 1 行: 今どうなっているか・誰が持っているか・いつまでか (読む人が最初に知りたいこと)
  const now = [['担当', m.owner, 'meta.owner'], ['期限', m.due, 'meta.due']].filter(([, v]) => v);
  const facts = [
    ['文書番号', m.docNo, 'meta.docNo'], ['版', m.version, null], ['日付', m.date, 'meta.date'], ['作成者', m.author, 'meta.author'],
  ].filter(([, v]) => v);
  const list = (cls, items) => element('dl', { class: cls }, items.map(([k, v, path]) => element('div', {}, [element('dt', {}, k), element('dd', { docField: path }, v)])));
  const approvals = (m.approvals || []).filter((a) => a.version === m.version);
  const cover = element('header', { class: 'jh-cover', 'data-asset': style.cover === 'image' && style.coverImage ? style.coverImage : null }, [
    element('div', { class: 'jh-cover-inner' }, [
      logo ? element('img', { class: 'jh-cover-logo', src: logo, alt: '' }) : null,
      element('h1', { class: 'jh-cover-title', docField: 'meta.title' }, m.title),
      m.subtitle ? element('p', { class: 'jh-cover-subtitle', docField: 'meta.subtitle' }, m.subtitle) : null,
      status || now.length ? element('div', { class: 'jh-cover-now' }, [status, now.length ? list('jh-cover-facts', now) : null]) : null,
      facts.length ? list(['jh-cover-facts', 'is-quiet'], facts) : null,
      approvals.length ? element('dl', { class: ['jh-cover-facts', 'jh-cover-approvals'] }, approvals.map((a) => element('div', {}, [element('dt', {}, a.role), element('dd', {}, `${a.name} (${a.date})`)]))) : null,
    ]),
  ]);
  return { bar: bar.html, cover: cover.html };
}

/** 目次 (本文の左に追従する)。section の木から作る */
export function documentNav(sections, marks = new Map()) {
  const list = (nodes) => (nodes.length ? element('ol', { class: 'jh-nav-list' }, nodes.map((n) => element('li', {}, [
    element('a', { href: '#' + n.id, class: 'jh-nav-link', 'data-target': n.id, 'data-change': marks.get(n.id) || null }, [n.label ? element('span', { class: 'jh-nav-no' }, n.label) : null, n.title]),
    n.depth < 2 ? list(n.children) : null,
  ]))) : null);
  return element('nav', { class: 'jh-doc-nav', id: 'jh-doc-nav', 'aria-label': '目次' }, [
    element('input', { type: 'search', class: 'jh-nav-search', placeholder: '見出しと本文を絞り込む', 'aria-label': '見出しと本文を絞り込む' }),
    element('div', { class: 'jh-nav-count', 'aria-live': 'polite' }),
    list(sections),
  ]).html;
}

/**
 * 本文の HTML (body の中身。データと実行部品の script は含まない)。
 *   document: 透かし・上の帯・目次・表紙・本文。slides: スライドの束 (.deck)
 * @param {object} doc 部品の既定を当てた文書
 * @param {object} catalog { parts: Map }。部品の render と part.json の値 (caption・numberItems・slots) だけを使う
 * @param {{ style: object, logo?: string, navMarks?: Map, extendState?: (state) => void }} opts
 * @returns {{ html: string, state: object }}
 */
export function renderBodyMarkup(doc, catalog, { style, logo = '', navMarks, extendState } = {}) {
  const nums = computeNumbers(doc, catalog, { numbering: style.numbering });
  const state = { doc, catalog, style, numbers: nums.map, sections: nums.sections, usedParts: new Set(), runtimes: new Set(), vars: collectVars(doc, catalog), points: collectPoints(doc), notes: [], noteBase: 0 };
  if (extendState) extendState(state);
  let bodyHtml = renderBlocks(state, doc.body).html;
  if (doc.type !== 'document') {
    return { html: `<div class="deck" data-transition="fade" data-brand="${escapeHtml(doc.brand || 'none')}">\n${bodyHtml}\n</div>`, state };
  }
  bodyHtml = numberNotes(state, bodyHtml);
  const meta = doc.meta || {};
  const { bar, cover } = documentHead(doc, style, logo);
  const watermark = meta.status === 'draft' || meta.status === 'review'
    ? `<div class="jh-watermark" aria-hidden="true">${escapeHtml(STATUS_LABELS[meta.status])}</div>\n` : '';
  const html = `${watermark}${bar}
<div class="jh-doc-layout">
${documentNav(state.sections, navMarks)}
<main class="jh-doc-main">
${cover}
${bodyHtml}${state.notes.length ? `\n${notesHtml(state)}` : ''}
</main>
</div>`;
  return { html, state };
}
