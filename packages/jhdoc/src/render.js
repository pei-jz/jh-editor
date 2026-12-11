// 描画: 元データ → 1 ファイルの HTML 文字列 (仕様 8 章)。
//
// 同じ入力からは必ず同じ文字列を返す。時刻・乱数・環境に依存する値 (ロケールの数値表記など) を使わない。
// 出力に入れるのは、テーマ + トークンの上書き + 使った部品の CSS / JS だけ。
//
//   slides    1920x1080 のスライド。engine.js がスライド送り・ステップ・発表者ノートを動かす
//   document  縦に読む文書 (仕様 14 章)。文書の頭、本文 1 段 + 追従する目次、印刷用の CSS
import { withCustomParts, applyPartDefaults, resolvePartDefaults } from './custom-parts.js';
import { SafeHtml, isSafe, escapeHtml, element, trusted, scriptJson, joinChildren } from './html.js';
import { inlineToHtml } from './inline.js';
import { yamlScript } from './container.js';
import { validate, numberBlocks, COMMON_KEYS, assetNames, partData } from './validate.js';
import { walkBlocks } from './walk.js';
import { computeNumbers } from './numbers.js';
import { resolveStyle, STYLE_KEYS } from './style.js';
import { checkTokens, themeCss, loadCustomTheme, customThemeLogo } from './theme.js';
import { diffDocs, wordDiff, blockLabel } from './diff.js';
import { env } from './env.js';

const readPkg = (...p) => env().pkgText(...p);
const pkgVersion = () => env().pkgVersion();

export class ValidationError extends Error {
  constructor(errors, warnings = []) {
    super(errors.map((e) => (e.id ? `[${e.id}] ` : '') + e.message).join('\n'));
    this.errors = errors;
    this.warnings = warnings;
  }
}

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml',
};
const STATUS_LABELS = { draft: '下書き', review: 'レビュー中', final: '確定' };

/** <script> の中に JS を置くとき、</script で閉じられないようにする */
const safeScript = (s) => s.replace(/<\/script/gi, '<\\/script');

/** CSS の文字列 ("...") にする。<style> から抜け出せないよう < も書き換える */
function cssString(s) {
  return '"' + String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').replace(/</g, '\\3c ') + '"';
}

/** 数値を 3 桁区切りで書く (components.js のカウントアップの最終値と同じ書き方) */
export function formatNumber(v) {
  const n = Number(v);
  const decimals = (String(n).split('.')[1] || '').length;
  const p = n.toFixed(decimals).split('.');
  p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return p.join('.');
}

/** 図の部品のデータの中で、実行部品 (diagrams.js) が HTML として扱うキー。文字として見えるようエスケープしておく */
function escapeHtmlKeys(value, keys) {
  if (Array.isArray(value)) return value.map((v) => escapeHtmlKeys(v, keys));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = keys.includes(k) && typeof v === 'string' ? escapeHtml(v).replace(/\r?\n/g, '<br>') : escapeHtmlKeys(v, keys);
    }
    return out;
  }
  return value;
}

// 図の中の文字を、検索・読み上げで見つかる見えない一覧にする (仕様 17 章)。図は JS で描くので、そのままでは見つからない
const FIGURE_TEXT_KEYS = ['title', 'label', 'sub', 'name', 'note', 'cmd', 'out'];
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
          + (change ? ` data-jh-change="${change}"` : '');
        return trusted(out.html.replace(/^<([a-z0-9]+)/, `<$1${extra}`));
      }
      return element(tag, a, children, { blockId: block.id });
    },
    /** ただの文字 (エスケープする) */
    text(s) { return trusted(escapeHtml(s ?? '')); },
    /** 改行を <br> にする文字 */
    lines(s) { return trusted(escapeHtml(s ?? '').replace(/\r?\n/g, '<br>')); },
    /** インライン記法 (仕様 9 章) */
    inline(s) { return trusted(inlineToHtml(s ?? '', (id) => state.numbers.get(id)?.ref ?? null, (name) => state.vars?.get(name) ?? null)); },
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
    /** 図の部品のデータ: <script type="application/json">。htmlKeys のキーは実行部品が HTML として扱うのでエスケープする */
    data(value, { htmlKeys = ['detail'] } = {}) {
      return trusted(`<script type="application/json">${scriptJson(escapeHtmlKeys(value, htmlKeys))}</script>`);
    },
    /**
     * 図・表の入れ物。caption があれば「図 1 …」の題を付ける (仕様 5.7)。ブロックの印は入れ物に付く。
     * text に図のデータを渡すと、図の中の文字を見えない一覧として添える
     */
    figure(content, { class: cls, text } = {}) {
      const label = state.numbers.get(block.id)?.label;
      const cap = block.caption
        ? ctx.el('figcaption', { class: 'jh-caption' }, [
          label ? ctx.el('span', { class: 'jh-caption-no' }, label) : null,
          ctx.el('span', { field: 'caption' }, ctx.inline(block.caption)),
        ])
        : null;
      const words = text ? figureText(text) : [];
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

/** 中身から決まる短い名前 (FNV-1a 64 ビット相当を 2 つの 32 ビットで)。ブラウザでも動くよう crypto は使わない */
function shortHash(text) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0').slice(0, 4);
}

/** 読む人のブラウザに残す状態 (変数・手順の完了・タブ) のキー。文書番号 (なければ題) と版。版が上がると別のキーになる */
function storeKey(doc) {
  const m = doc.meta || {};
  return 'jhdoc:' + (m.docNo || m.title || '') + ':' + (m.version || '');
}

/** vars 部品で宣言した変数の既定値。name → 既定値 (文字) */
function collectVars(doc, catalog) {
  const map = new Map();
  walkBlocks(doc, catalog, (b) => {
    if (b.part !== 'vars' || b.hidden || !Array.isArray(b.items)) return;
    for (const it of b.items) if (it && typeof it.name === 'string' && !map.has(it.name)) map.set(it.name, String(it.default ?? ''));
  });
  return map;
}

function renderBlock(state, block) {
  if (!block || block.hidden) return '';
  const part = state.catalog.parts.get(block.part);
  state.usedParts.add(block.part);
  const data = {};
  for (const [k, v] of Object.entries(block)) if (!['part', 'hidden', 'note'].includes(k)) data[k] = v;
  const out = part.render(data, makeContext(state, block));
  if (!isSafe(out)) throw new Error(`部品 ${block.part} の render.js は ctx.el などで作った HTML を返してください`);
  return out.html;
}

/**
 * ブロックの並びを描く。前の版と比べるときは、削除したブロックを元の位置に置く (表示を切り替えたときだけ見える)
 */
function renderBlocks(state, list, parent = null, slot = 'body') {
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

function fileToDataUri(file) {
  const { path, readBase64 } = env();
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) throw new Error(`埋め込めないファイル形式です: ${path.basename(file)} (${Object.keys(MIME).join(' ')})`);
  return `data:${type};base64,${readBase64(file)}`;
}

const LICENSE = `<!--
  Engine, components and themes: ported from jh-presentation (MIT License)
  Copyright (c) 2026 pei-jz

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
-->`;

/** 文書の頭 (仕様 14.1): 上に固定する細い帯と、本文の先頭の表紙 */
function documentHead(doc, style, logo = '') {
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
  const facts = [
    ['文書番号', m.docNo, 'meta.docNo'], ['版', m.version, null], ['日付', m.date, 'meta.date'], ['作成者', m.author, 'meta.author'],
  ].filter(([, v]) => v);
  const approvals = (m.approvals || []).filter((a) => a.version === m.version);
  const cover = element('header', { class: 'jh-cover', 'data-asset': style.cover === 'image' && style.coverImage ? style.coverImage : null }, [
    element('div', { class: 'jh-cover-inner' }, [
      logo ? element('img', { class: 'jh-cover-logo', src: logo, alt: '' }) : null,
      status,
      element('h1', { class: 'jh-cover-title', docField: 'meta.title' }, m.title),
      m.subtitle ? element('p', { class: 'jh-cover-subtitle', docField: 'meta.subtitle' }, m.subtitle) : null,
      facts.length ? element('dl', { class: 'jh-cover-facts' }, facts.map(([k, v, path]) => element('div', {}, [element('dt', {}, k), element('dd', { docField: path }, v)]))) : null,
      approvals.length ? element('dl', { class: ['jh-cover-facts', 'jh-cover-approvals'] }, approvals.map((a) => element('div', {}, [element('dt', {}, a.role), element('dd', {}, `${a.name} (${a.date})`)]))) : null,
    ]),
  ]);
  return { bar: bar.html, cover: cover.html };
}

/** 目次 (本文の左に追従する)。section の木から作る */
function documentNav(sections, marks = new Map()) {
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
 * 目次の印: 中に変更のある章の id → 'added' (章ごと追加) | 'changed'
 */
function sectionMarks(doc, catalog, diff) {
  const marks = new Map();
  const added = new Set(diff.added.map((a) => a.id));
  const touched = new Set([...diff.changed.map((c) => c.id), ...diff.added.map((a) => a.id), ...diff.removed.map((r) => r.parent).filter(Boolean)]);
  const stack = [];
  walkBlocks(doc, catalog, (b, { depth }) => {
    stack.length = depth;
    stack[depth] = b;
    if (!touched.has(b.id)) return;
    for (const anc of stack) {
      if (!anc || anc.part !== 'section') continue;
      if (anc === b && added.has(b.id)) marks.set(b.id, 'added');
      else if (marks.get(anc.id) !== 'added') marks.set(anc.id, 'changed');
    }
  });
  return marks;
}

/** 語単位の差分を HTML にする (変わらない部分が長ければ前後だけを残す) */
function wordsHtml(words) {
  return words.map((w) => {
    if (w.t === 'del') return element('del', {}, w.v);
    if (w.t === 'ins') return element('ins', {}, w.v);
    const v = w.v.length > 40 ? `${w.v.slice(0, 18)} … ${w.v.slice(-18)}` : w.v;
    return element('span', {}, v);
  });
}

const shortValue = (v) => {
  if (v === undefined) return '(なし)';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 60 ? s.slice(0, 60) + '…' : s;
};

/** 「変更点を表示」の切り替えと、変更点の一覧 (仕様 16.3) */
function changesPanel(diff, doc, catalog) {
  const total = diff.added.length + diff.changed.length + diff.removed.length + diff.meta.length;
  const label = (id) => {
    let found = null;
    walkBlocks(doc, catalog, (b) => { if (!found && b.id === id) found = b; });
    return blockLabel(found) || id;
  };
  const link = (id) => element('a', { href: '#' + id, class: 'jh-ref' }, label(id));
  // 一覧の行を押すと、その場所へ移って光らせる (runtime/changes.js)。欄があれば欄を、なければブロックを
  const go = (id, field = null) => (id ? { class: 'jh-change-go', 'data-target': id, 'data-field': field || null, title: 'クリックでその場所へ' } : {});
  const metaGo = (path) => {
    const r = /^requests\.(\d+)(\.|$)/.exec(path);
    if (r) {
      const q = Array.isArray(doc.requests) ? doc.requests[Number(r[1])] : null;
      return q && q.target ? go(q.target, q.field) : {};
    }
    return /^meta\.(title|subtitle|docNo|date|author)$/.test(path) ? { class: 'jh-change-go', 'data-doc': path, title: 'クリックでその場所へ' } : {};
  };
  const group = (title, cls, items) => (items.length ? element('section', { class: ['jh-change-group', cls] }, [
    element('h3', {}, `${title} ${items.length} 件`),
    element('ul', {}, items),
  ]) : null);
  const panel = element('aside', { class: 'jh-change-panel', id: 'jh-change-panel', hidden: true, 'aria-label': '変更点' }, [
    element('div', { class: 'jh-change-head' }, total ? `前の版からの変更 ${total} 件` : '前の版からの変更はありません'),
    group('追加', 'is-added', diff.added.map((a) => element('li', go(a.id), [link(a.id), element('span', { class: 'jh-change-part' }, a.part)]))),
    group('変更', 'is-changed', diff.changed.map((c) => element('li', go(c.id), [
      link(c.id),
      element('span', { class: 'jh-change-part' }, c.part),
      element('ul', { class: 'jh-change-fields' }, c.fields.slice(0, 6).map((f) => element('li', go(c.id, f.field), [
        element('code', {}, f.field),
        ' ',
        f.words ? wordsHtml(f.words) : [element('del', {}, shortValue(f.before)), ' → ', element('ins', {}, shortValue(f.after))],
      ]))),
    ]))),
    group('削除', 'is-removed', diff.removed.map((r) => element('li', {}, [element('del', {}, blockLabel(r.block)), element('span', { class: 'jh-change-part' }, r.part)]))),
    group('文書の設定', 'is-meta', diff.meta.slice(0, 12).map((m) => {
      // 改訂履歴・承認の記録は 1 行の文にする
      const row = (v) => (m.path === 'meta.revisions' && v ? `版 ${v.version} (${v.date}) ${v.summary}`
        : m.path === 'meta.approvals' && v ? `${v.role} ${v.name} (版 ${v.version}, ${v.date})` : shortValue(v));
      if ((m.path === 'meta.revisions' || m.path === 'meta.approvals') && (m.before === undefined || m.after === undefined)) {
        const name = m.path === 'meta.revisions' ? '改訂履歴' : '承認';
        return element('li', {}, m.after === undefined ? [`${name}から削除: `, element('del', {}, row(m.before))] : [`${name}に追加: `, element('ins', {}, row(m.after))]);
      }
      return element('li', metaGo(m.path), [element('code', {}, m.path), ' ', element('del', {}, row(m.before)), ' → ', element('ins', {}, row(m.after))]);
    })),
  ]);
  const toggle = element('button', { type: 'button', class: 'jh-change-toggle', 'aria-pressed': 'false', 'aria-controls': 'jh-change-panel' }, `変更点を表示 (${total})`);
  return `${toggle.html}\n${panel.html}\n`;
}

/** 印刷の頭と足 (仕様 14.3)。@page の余白に、題・版・文書番号・ページ番号を出す */
function printPageCss(doc) {
  const m = doc.meta || {};
  return `@page {
  size: A4 portrait;
  margin: 18mm 15mm 16mm;
  @top-left { content: ${cssString(m.title)}; font-size: 8pt; color: #666; }
  @top-right { content: ${cssString(m.version ? `版 ${m.version}` : '')}; font-size: 8pt; color: #666; }
  @bottom-left { content: ${cssString(m.docNo || '')}; font-size: 8pt; color: #666; }
  @bottom-right { content: counter(page) " / " counter(pages); font-size: 8pt; color: #666; }
}
@page :first { @top-left { content: none; } @top-right { content: none; } }`;
}

/**
 * 描画する。検証で誤りがあれば ValidationError を投げる。
 * @param {object} doc 元データ
 * @param {object} catalog loadCatalog() の結果
 * @param {object} [opts]
 * @param {string} [opts.baseDir]   assets の相対パスの基準 (文書のあるフォルダ)
 * @param {{name?: string, label?: string, logo?: string}|null} [opts.brand] 帯の中身 (ワークスペースの brand.json)
 * @param {boolean} [opts.source=true] 元データを埋め込むか
 * @param {string[]} [opts.themeDirs] 自作テーマ (<id>.theme.yaml) を探すフォルダ
 * @param {object} [opts.compare] 前の版の元データ。渡すと変更点の印と「変更点を表示」の切り替えを入れる (仕様 16.3)
 * @returns {{ html: string, warnings: object[], diff?: object }}
 */
/** 出力に埋め込む元データ。頼み (requests) は内輪のやり取りなので外す */
function sourceForOutput(doc) {
  if (!('requests' in doc)) return doc;
  const { requests, ...rest } = doc;
  return rest;
}

/**
 * engine: 'inline' (既定) は表示の仕組み (CSS と JS) を HTML に埋める 1 ファイル。
 *   'shared' は仕組みを engineDir (既定 jhdoc-engine) の別ファイルにし、HTML からは参照だけにする。
 *   shared のファイルは全部の部品を含み、中身の hash を名前にするので、同じ版のエンジンで作った文書どうしで共有でき、
 *   文書の差分にはデータと本文だけが出る。返す engineFiles を出力先の横に書く (writeEngineFiles)
 */
export function render(docIn, catalog, { baseDir, brand = null, source = true, sourceText = null, themeDirs = [], partDirs = [], compare = null, engine = 'inline', engineDir = 'jhdoc-engine' } = {}) {
  const shared = engine === 'shared';
  const result = validate(docIn, catalog, { baseDir, themeDirs, partDirs });
  if (!result.ok) throw new ValidationError(result.errors, result.warnings);
  const warnings = [...result.warnings];
  // 自作部品をカタログに足し、部品ごとの既定を当てた文書で描く (埋め込む元データと変更点は、書いたままの文書で)
  catalog = withCustomParts(catalog, partDirs).catalog;
  const custom = loadCustomTheme(docIn.theme?.base, themeDirs).theme;
  const doc = applyPartDefaults(docIn, catalog, resolvePartDefaults(docIn, custom));
  const isDoc = doc.type === 'document';
  const style = resolveStyle(doc, custom);

  const nums = computeNumbers(doc, catalog, { numbering: style.numbering });
  const state = { doc, catalog, style, numbers: nums.map, sections: nums.sections, usedParts: new Set(), vars: collectVars(doc, catalog) };

  // 前の版との比較: 追加・変更のブロックに印、削除したブロックは元の位置に (表示を切り替えたときだけ見える)
  let diff = null;
  if (compare) {
    diff = diffDocs(compare, docIn, catalog);
    state.changes = new Map([...diff.added.map((a) => [a.id, 'added']), ...diff.changed.map((c) => [c.id, 'changed'])]);
    state.removed = new Map();
    for (const r of diff.removed) {
      const key = `${r.parent || ''}|${r.slot}`;
      if (!state.removed.has(key)) state.removed.set(key, []);
      state.removed.get(key).push(r);
    }
    const oldStyle = resolveStyle(compare, custom);
    const oldNums = computeNumbers(compare, catalog, { numbering: oldStyle.numbering });
    state.oldState = { doc: compare, catalog, style: oldStyle, numbers: oldNums.map, sections: oldNums.sections, usedParts: state.usedParts };
  }
  const bodyHtml = renderBlocks(state, doc.body).html;

  // 使った部品の CSS と、共有の実行部品 (catalog.json の runtimes)。並びはカタログの順で一定にする
  const partCss = [];
  const runtimes = new Set();
  // part.json の uses: 見た目を借りる部品 (stats は stat の CSS を使う)
  for (const name of [...state.usedParts]) for (const dep of catalog.parts.get(name).uses || []) state.usedParts.add(dep);
  for (const [name, part] of catalog.parts) {
    if (!shared && !state.usedParts.has(name)) continue; // shared は全部の部品を入れる (どの文書からも同じファイルを使う)
    if (part.css) partCss.push(`/* part: ${name} */\n${part.css}`);
    for (const r of part.runtime || []) runtimes.add(r);
  }
  const runtimeCss = [], runtimeJs = [];
  for (const [name, rt] of Object.entries(catalog.runtimes)) {
    if (!runtimes.has(name)) continue;
    for (const f of rt.css || []) runtimeCss.push(readPkg(f));
    for (const f of rt.js || []) runtimeJs.push(readPkg(f));
  }

  // 画像: 使ったものだけを data URI で埋め込む
  const used = new Set();
  walkBlocks(doc, catalog, (b) => {
    const part = catalog.parts.get(b.part);
    for (const name of assetNames(part, partData(b))) used.add(name);
  });
  if (style.cover === 'image' && style.coverImage) used.add(style.coverImage);
  const assets = {};
  for (const name of [...used].sort()) assets[name] = fileToDataUri(env().path.resolve(baseDir || '.', doc.assets[name]));

  // トークン: 自作テーマのトークンに、文書のトークンを重ねる
  const { vars } = checkTokens({ ...(custom?.tokens || {}), ...(doc.theme?.tokens || {}) });
  const logo = customThemeLogo(custom);
  if (!brand && logo) brand = { name: '', label: '', logo };
  const tokenCss = vars.length ? `<style>\n:root {\n${vars.map(([k, v]) => `  --${k}: ${v};`).join('\n')}\n}\n</style>\n` : '';
  const brandPos = doc.brand || 'none';
  if (!isDoc && brandPos !== 'none' && !(brand && (brand.name || brand.logo || brand.label))) {
    warnings.push({ code: 'brand', message: `brand: ${brandPos} ですが、帯の中身 (brand.json) が渡されていないので帯は出ません`, path: '/brand' });
  }
  if (isDoc && brandPos !== 'none') warnings.push({ code: 'brand', message: 'document 型ではまだ brand の帯を出しません', path: '/brand' });
  const meta = doc.meta || {};
  const lang = meta.lang || 'ja';
  const styleAttrs = STYLE_KEYS.map((k) => ` data-style-${k}="${escapeHtml(style[k])}"`).join('');
  const statusAttr = meta.status ? ` data-status="${escapeHtml(meta.status)}"` : '';

  const engineCss = `${isDoc ? '' : `@layer engine {\n${readPkg('runtime', 'engine.css').replace(/@page\s*\{[^}]*\}\s*/g, '')}\n}\n`}@layer components {
${readPkg('runtime', 'base.css')}
${readPkg('runtime', 'jhdoc.css')}
${runtimeCss.join('\n')}
${partCss.join('\n')}
}
${isDoc ? `@layer doc {\n${readPkg('runtime', 'document.css')}\n}\n` : ''}@layer style {
${readPkg('runtime', 'styles.css')}
}
${diff || shared ? readPkg('runtime', 'changes.css') : ''}`;
  const themeText = themeCss(custom ? custom.base : doc.theme?.base || 'default');
  const engineJs = isDoc
    ? [source ? readPkg('runtime', 'jhdoc-edit.js') : '', readPkg('runtime', 'components.js'), ...runtimeJs, readPkg('runtime', 'jhdoc-doc.js'), diff || shared ? readPkg('runtime', 'changes.js') : '']
    : [readPkg('runtime', 'engine.js'), readPkg('runtime', 'components.js'), ...runtimeJs, readPkg('runtime', 'jhdoc.js'), diff || shared ? readPkg('runtime', 'changes.js') : ''];
  const engineFiles = [];
  let engineCssTags, engineJsTags;
  if (shared) {
    // 名前は中身の hash。同じ中身なら同じ名前になるので、ほかの文書と共有できる
    const kind = isDoc ? 'doc' : 'slides';
    const cssName = `${engineDir}/jhdoc-${kind}-${shortHash(engineCss)}.css`;
    const themeName = `${engineDir}/theme-${shortHash(themeText)}.css`;
    const jsText = engineJs.filter(Boolean).map(safeScript).join('\n');
    const jsName = `${engineDir}/jhdoc-${kind}-${shortHash(jsText)}.js`;
    engineFiles.push({ name: cssName, text: engineCss }, { name: themeName, text: themeText }, { name: jsName, text: jsText });
    engineCssTags = `<link rel="stylesheet" href="${escapeHtml(cssName)}">\n<link rel="stylesheet" href="${escapeHtml(themeName)}">`;
    engineJsTags = `<script src="${escapeHtml(jsName)}"></script>`;
  } else {
    engineCssTags = `<style>\n${engineCss}\n</style>\n<style>\n${themeText}\n</style>`;
    engineJsTags = `<script>\n${engineJs.map((t) => (t ? safeScript(t) : '')).join('\n')}\n</script>`;
  }

  const head = `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" data-jhdoc="${doc.jhdoc}" data-catalog="${doc.catalog}" data-type="${escapeHtml(doc.type)}" data-theme="${escapeHtml(doc.theme?.base || 'default')}" data-jh-store="${escapeHtml(storeKey(doc))}"${styleAttrs}${statusAttr}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="jhdoc-render ${pkgVersion()}">
<title>${escapeHtml(meta.title)}</title>
${isDoc
    ? `<style>@layer engine, theme-base, components, theme, doc, style;\n${printPageCss(doc)}</style>`
    : '<style>@layer engine, theme-base, components, theme, doc, style; @page { size: 1920px 1080px; margin: 0; } html:not(.deck-ready) .deck { visibility: hidden; }</style>'}
${engineCssTags}
${tokenCss}</head>`;

  // sourceText: 原文の YAML をそのまま埋める (HTML を正にして持ち回る。container.js)
  const data = `${source && typeof sourceText === 'string' ? `${yamlScript(sourceText)}\n` : ''}${source ? `<script type="application/jhdoc+json" id="jhdoc-source">${scriptJson(sourceForOutput(docIn))}</script>\n` : ''}`
    + (isDoc ? '' : `<script type="application/json" id="jh-brand">${scriptJson({ name: brand?.name || '', label: brand?.label || '', logo: brand?.logo || '' })}</script>\n`)
    + `<script type="application/json" id="jh-assets">${scriptJson(assets)}</script>`;

  let body;
  if (isDoc) {
    const { bar, cover } = documentHead(doc, style, logo);
    const watermark = meta.status === 'draft' || meta.status === 'review'
      ? `<div class="jh-watermark" aria-hidden="true">${escapeHtml(STATUS_LABELS[meta.status])}</div>\n` : '';
    body = `<body class="jh-doc">
${watermark}${bar}
<div class="jh-doc-layout">
${documentNav(state.sections, diff ? sectionMarks(doc, catalog, diff) : undefined)}
<main class="jh-doc-main">
${cover}
${bodyHtml}
</main>
</div>
${data}
${diff ? changesPanel(diff, doc, catalog) : ''}${LICENSE}
${engineJsTags}
</body>`;
  } else {
    body = `<body>
<div class="deck" data-transition="fade" data-brand="${escapeHtml(brandPos)}">
${bodyHtml}
</div>
${data}
${diff ? changesPanel(diff, doc, catalog) : ''}${LICENSE}
${engineJsTags}
</body>`;
  }
  return { html: `${head}\n${body}\n</html>\n`, warnings, ...(diff ? { diff } : {}), ...(shared ? { engineFiles } : {}) };
}

export { SafeHtml, joinChildren, COMMON_KEYS, numberBlocks };
