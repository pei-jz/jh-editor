/**
 * JhDocBridge.js — JH Doc のプレビュー (iframe) に足す、エディタとの連携のスクリプト。
 *
 * 書き出す HTML には入れない。エディタの中で表示するときだけ </body> の前に足す。
 * iframe は allow-scripts だけの sandbox で、やり取りは postMessage だけ。
 *
 * プレビュー → エディタ:
 *   ready        { kind: 'document' | 'slides' }
 *   scroll       { y }                     文書の読んでいる位置 (描き直したあと戻すため)
 *   slide        { index }                 スライドの今の番号
 *   edit-start   { id, field, doc }        文字を直す枠を選んだ (エディタは edit-value で原文の値を返す)。
 *                                          doc はブロックの外の値 (表紙の meta.title・改訂履歴など) の場所
 *   edit-commit  { id, field, doc, value } 直した文字。data-jh-multi の枠 (コードの本文) は
 *                                          複数行のまま直し、Enter は改行、Ctrl+Enter で確定する
 *   reveal       { id }                    右クリックのメニューの「ソースで表示」(ソースのその行へ)
 *   key          { key, ctrl, shift, alt } エディタに渡すキー (Ctrl+S・Ctrl+Z など)
 *   block-action { id, action, cell? }     ブロックの取っ手 (up / down / add / request / delete)。
 *                                          図・グラフ (labels の dataParts の部品) は data も (データを表で直す)。
 *                                          表は row-add / row-del / col-add / col-del も (cell: マウスを載せていたセルの欄)
 *                                          表紙の書かれていない値 (副題・文書番号・日付・作成者) は、表紙に
 *                                          マウスを載せると取っ手に出る。押すと空の枠を作って edit-start を送る。
 *                                          move-to { target, pos: before | after } は左の取っ手のドラッグ。
 *                                          fill は、スライドの未記入の所を選んだ部品と入れ替える (JhDocSlides.frame.js)
 *   item-action  { id, list, index, action, to?, key? }  部品の中の項目 (labels の items の並び) の操作。
 *                                          up / down / add / del / move (to) / flag (key の真偽を切り替え)。
 *                                          項目の取っ手は項目の左に出て、ドラッグは同じ部品の同じ並びの中だけ
 *   ask-ai       { id, field, quote }      欄の中で選んだ文言について AI に頼む
 *   request-act  { id, action }            頼みの吹き出しの一覧のボタン (edit / done / delete)
 *   figure-edit  { id, node?, edge?, from?, to?, msg? } 図の文字をクリックした (エディタは figure-value を返す)。
 *                                          node はノード・レーン・参加者の data-id、edge は矢印の data-idx、
 *                                          from / to は業務フローの矢印、msg はシーケンス図のメッセージの番号。
 *                                          3D 分解図の層の文字は、edit-start のあと平らな入力の枠で直して edit-commit を送る
 *   figure-commit { id, field, value }     図の文字を直した (field は nodes.2.label など)
 *                                          右クリックのメニューは、ここにある block-action / item-action / ask-ai /
 *                                          edit-start / reveal を送る。block-action には duplicate / copy / paste もある
 *   part-settings { id, x, y }              部品の設定を開く (エディタは part-settings で中身を返す)。id が null なら閉じた
 *   part-set     { id, key, value }        部品の設定を選んだ (value が null なら既定に戻す)
 *   found        { seq, count, index, quiet } 検索の結果 (JhDocFind.frame.js)。quiet は、文書が変わって数え直したもの
 *   find-end     {}                        枠の中で Esc を押した (検索を終える)
 * エディタ → プレビュー:
 *   edit         { on }                    文字を直すモードの切り替え
 *   edit-value   { id, field, doc, value, hint? } 枠の原文の値 (インライン記法のまま)。hint は空の枠に薄く出す文
 *   edit-refused { message }               直せない枠
 *   figure-value { id, field, value }      図の文字の原文 (クリックした文字の上に入力の枠を出す)
 *   figure-refused {}                      図の文字を直せない (データの表を開く)
 *   scroll-to    { y }
 *   goto         { index }                 スライド (エンジンの jhdeck の goto も送る)
 *   highlight    { id }                    ブロックを目立たせて、見える位置へ
 *   show-changes {}                        変更点の印と一覧を出す (前の版と比べて描いたとき)
 *   requests     { items: [{ id, target, text, field?, quote? }] } 残っている頼み。文言に印を付け、ブロックの右に
 *                                          吹き出しを出し、目次の章に件数を出す
 *   part-settings { id, x, y, title, rows: [{ key, name, items: [{ value, name, on }] }] } 部品の設定の中身 (JhDocSettings.frame.js)
 *   find         { source, flags, seq, quiet?, index? } 検索して印を付ける。find-go { index } で移り、find-clear で消す
 *   patch ほか                             続けて書く操作 (JhDocWriter.frame.js)。文書のときだけ入る
 *   labels       { up, down, add, request, delete, ... } 取っ手のボタンの説明 (エディタの言語で)。
 *                                          items は「部品/並びの形/真偽の欄,…」を ; でつないだもの。
 *                                          formats は記法が効く欄 (部品/形,…)、settable は設定のある部品
 */

import { icon } from '../ui/Icons.js';
import WRITER from './JhDocWriter.frame.js?raw';
import MARKS from './JhDocInlineMarks.js?raw';
import FORMAT from './JhDocFormat.frame.js?raw';
import SETTINGS from './JhDocSettings.frame.js?raw';
import FIND_TEXT from './JhDocFind.js?raw';
import FIND from './JhDocFind.frame.js?raw';
import SLIDES from './JhDocSlides.frame.js?raw';

export const BRIDGE_TAG = 'jhdocHost';

// 記法の付け外しの計算は、ふつうのモジュールのまま試せるように書き、枠には export を外して入れる
const MARKS_SCRIPT = `(function(){${MARKS.replace(/^export /gm, '')}
window.JhDocInlineMarks = { toggleMark: toggleMark, marksAt: marksAt, rawRange: rawRange, linkTarget: linkTarget, linkAt: linkAt, setLink: setLink, ROLE_NAMES: ROLE_NAMES };})();
(function(){${FIND_TEXT.replace(/^export /gm, '')}
window.JhDocFind = { findInParts: findInParts, FIND_LIMIT: FIND_LIMIT };})();`;

// 右クリックのメニューの絵。iframe からはアプリの部品を呼べないので、使う分だけ SVG の文字で埋め込む
const MENU_ICONS = Object.fromEntries(
    ['ai', 'copy', 'pencil', 'file-table', 'arrow-up', 'arrow-down', 'plus', 'flag', 'trash', 'layers', 'layout-columns', 'layout-rows', 'clipboard', 'file-code', 'swap', 'check', 'search', 'file-text', 'sliders']
        .map((name) => [name, icon(name, { size: 14 })]),
);

// 部品の一覧 (JhDocWriter.frame.js) の絵
const PART_ICONS = Object.fromEntries(
    ['list', 'check-circle', 'warning', 'command', 'file-table', 'file-text', 'branch', 'layers', 'layout-columns', 'layout-rows', 'copy', 'tag', 'info', 'clock', 'link', 'file-code', 'file-plus', 'swap', 'flag', 'lightbulb', 'file-globe', 'tool', 'coin', 'quote', 'sigma', 'sliders', 'paperclip', 'folder', 'check', 'pin', 'tag', 'plus', 'play', 'commit', 'bolt', 'scroll', 'pencil', 'search']
        .map((name) => [name, icon(name, { size: 18 })]),
);

const BRIDGE_SCRIPT = `<script>(function(){
if (window.parent === window) return;
var TAG = '${BRIDGE_TAG}';
function tell(m){ m[TAG] = 1; try { window.parent.postMessage(m, '*'); } catch (e) {} }
// The frame is sandboxed, so the browser refuses clipboard access here. Copy buttons of the
// document (code, checklist results) hand the text to the editor, which writes the clipboard.
window.JhDocHostCopy = function(text){ tell({ type: 'copy-text', text: String(text) }); return Promise.resolve(); };
var root = document.documentElement;
var kind = document.querySelector('.deck') ? 'slides' : 'document';
var editOn = false, cur = null, pending = null, pendingCaret = null, quiet = 0, hoverEl = null, lastCell = null, barKind = '';
var L = { 'st.title': 'Document status', 'st.add': '+ Status', 'st.draft': 'Draft', 'st.review': 'In review', 'st.none': 'No mark', flip: 'Switch between vertical and horizontal', up: 'Up', down: 'Down', add: 'Add after', request: 'Ask AI', 'delete': 'Delete',
  'row-add': 'Add a row below', 'row-del': 'Delete this row', 'col-add': 'Add a column to the right', 'col-del': 'Delete this column',
  'cell-left': 'Join with the cell on the left', 'cell-up': 'Join with the cell above', 'cell-split': 'Split this cell',
  'cover-add': 'Add this to the cover', 'meta.subtitle': '+ Subtitle', 'meta.docNo': '+ Document number', 'meta.date': '+ Date', 'meta.author': '+ Author',
  grip: 'Drag to move this block. Click for the menu.', igrip: 'Drag to move within this part. Click for more.',
  'item-add': 'Add an item below', 'item-del': 'Delete this item', flag: 'Turn on / off',
  ask: 'Ask AI about the selected words', 'ask.s': 'Ask AI',
  'req.open': 'Requests to AI (edit / done / delete)', 'req.edit': 'Edit', 'req.done': 'Done', 'req.del': 'Delete', 'req.nav': '{n} request(s) to AI',
  'm.ask-words': 'Ask AI about the selected words', 'm.copy': 'Copy', 'm.edit-text': 'Edit this text', 'm.edit-mode': 'Turn on text editing',
  'm.edit-label': 'Edit this label', 'm.data': 'Edit the data in a table', 'm.item-up': 'Move the item up', 'm.item-down': 'Move the item down',
  'm.item-add': 'Add an item below', 'm.item-del': 'Delete the item', 'm.toggle': 'on / off', 'm.ask-block': 'Ask AI about this block',
  'm.settings': 'Part settings', 'm.duplicate': 'Duplicate the block', 'm.copy-block': 'Copy the block', 'm.paste-block': 'Paste a block below', 'm.source': 'Show in the source' };
var drag = null, hoverItems = [], hoverItem = null, askFor = null, askTimer = null;
// 部品の中で項目として動かせる並び (エディタが labels の items で知らせる)。{ 部品: { 並びの形: [真偽の欄] } }
var SHAPES = {};
// 表紙に足せる値 (エンジンの表紙の並び: 副題、文書番号・版・日付・作成者)
var COVER = ['meta.subtitle', 'meta.docNo', 'meta.date', 'meta.author'];
var FACTS = { 'meta.docNo': '文書番号', 'meta.date': '日付', 'meta.author': '作成者' };

// 取っ手の点 (2 x 3 の 6 個。row は横向きの 3 x 2)
function dots(row){
  var s = '';
  for (var i = 0; i < 6; i++) {
    var a = 1.25 + (i % 2) * 3.5, b = 1.25 + Math.floor(i / 2) * 3.75;
    s += '<circle cx="' + (row ? b : a) + '" cy="' + (row ? a : b) + '" r="1.15"/>';
  }
  return 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + (row ? 10 : 6) + '" height="' + (row ? 6 : 10) + '">' + s + '</svg>') + '")';
}
var css = document.createElement('style');
css.textContent = [
  // 直せる文字は、マウスを載せると薄く色が付く (枠線は出さない。Markdown 表示と同じく、クリックで直す)。
  // 直せない文字 (章の番号・図の番号・必須の印など、エンジンが付ける文字) は色も付かず、矢印のまま
  'html.jh-host-edit [data-jh-field],html.jh-host-edit [data-jh-doc]{cursor:text}',
  // 地の色は塗り替えない (表の見出しや強調の行の色が消えないように、上に薄く重ねる)
  'html.jh-host-edit [data-jh-field]:hover,html.jh-host-edit [data-jh-doc]:hover{box-shadow:inset 0 0 0 999px rgba(37,99,235,.07);border-radius:2px}',
  'html.jh-host-edit td[data-jh-field]:empty,html.jh-host-edit td[data-jh-doc]:empty{min-width:2em}',
  'html.jh-host-edit .jh-status{cursor:pointer}',
  'html.jh-host-edit .jh-status:hover{box-shadow:0 0 0 3px rgba(37,99,235,.18)}',
  '[data-jh-host-editing],html.jh-host-edit [data-jh-host-editing]:hover{outline:none !important;box-shadow:inset 0 -2px 0 #2563eb;border-radius:2px;white-space:pre-wrap !important;cursor:text;min-width:4em;display:inline-block}',
  // 表のセルは、直している間も表の形を保つ
  'td[data-jh-host-editing],th[data-jh-host-editing]{display:table-cell !important;min-width:0}',
  '[data-jh-host-editing][data-jh-hint]:empty::before{content:attr(data-jh-hint);color:#888}',
  // 自由なブロック (markdown / html): 枠 (iframe) の中のクリックは外に届かないので、直すモードでは枠を素通りさせる。
  // 直すときは原文 (Markdown / HTML) を等幅で、ブロックの幅いっぱいに出す
  'html.jh-host-edit [data-jh-free] iframe{pointer-events:none}',
  '[data-jh-host-editing][data-jh-free]{display:block !important;font:13px/1.6 ui-monospace,Consolas,monospace !important;padding:8px 10px !important;text-align:left !important;tab-size:2}',
  '.jh-host-flash{animation:jhHostFlash 1.6s ease-out}',
  // 頼みの印は 1 種類: 頼みの付いた文言 (選んだ文言、文言がなければ欄全体) に黄色の地と下線。
  // どの頼みでも、ブロックの右に吹き出しが出て、押すと頼みを直す・済みにする・消すができる
  '[data-jh-req-field],.jh-host-reqmark{background:rgba(251,191,36,.30) !important;box-shadow:inset 0 -2px 0 rgba(217,119,6,.85);color:inherit;padding:0;border-radius:1px}',
  '.jh-host-reqfocus{outline:2px solid rgba(217,119,6,.7) !important;outline-offset:3px}',
  '.jh-host-bubble{all:unset;position:absolute;z-index:2147483645;display:flex;align-items:center;gap:3px;height:20px;padding:0 6px 0 5px;border-radius:10px;background:#fff7e6;border:1px solid rgba(217,119,6,.55);color:#92400e;font:600 11px/1 system-ui,sans-serif;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.12)}',
  '.jh-host-bubble:hover,.jh-host-bubble.is-open{background:#fde68a}',
  '.jh-host-bubble svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.6}',
  '#jh-host-reqpop{position:fixed;z-index:2147483647;display:none;width:300px;max-height:60vh;overflow:auto;padding:4px;border-radius:8px;background:#1f2937;color:#e5e7eb;box-shadow:0 6px 20px rgba(0,0,0,.3);font:12px/1.5 system-ui,sans-serif}',
  '#jh-host-reqpop .jh-host-req{padding:6px 8px;border-radius:6px}',
  '#jh-host-reqpop .jh-host-req + .jh-host-req{border-top:1px solid #374151}',
  '#jh-host-reqpop .jh-host-req-q{color:#fcd34d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '#jh-host-reqpop .jh-host-req-t{white-space:pre-wrap;word-break:break-word}',
  '#jh-host-reqpop .jh-host-req-acts{display:flex;gap:2px;justify-content:flex-end;margin-top:4px}',
  '#jh-host-reqpop button{all:unset;cursor:pointer;padding:2px 8px;border-radius:4px;color:#cbd5e1}',
  '#jh-host-reqpop button:hover{background:#374151;color:#fff}',
  '#jh-host-reqpop button[data-req-act=delete]:hover{background:#b91c1c}',
  // 目次の頼みの件数
  '.jh-host-navreq{flex:none;margin-left:auto;min-width:16px;height:16px;padding:0 5px;box-sizing:border-box;border-radius:8px;background:#fde68a;color:#92400e;font:600 10px/16px system-ui,sans-serif;text-align:center;font-style:normal}',
  '.jh-host-tools{position:fixed;z-index:2147483646;display:none;gap:1px;padding:2px;border-radius:6px;background:#1f2937;box-shadow:0 2px 8px rgba(0,0,0,.25);font:13px/1 system-ui,sans-serif}',
  '.jh-host-tools button{all:unset;box-sizing:border-box;min-width:28px;text-align:center;cursor:pointer;color:#e5e7eb;padding:7px 9px;border-radius:4px;white-space:nowrap}',
  '.jh-host-tools button:hover{background:#374151;color:#fff}',
  '.jh-host-tools .jh-host-part{color:#9ca3af;align-self:center;padding:4px 6px;font-family:ui-monospace,monospace;cursor:default}',
  '.jh-host-tools button[data-act=delete]{margin-left:14px}',
  '.jh-host-tools .jh-host-sep{width:1px;margin:3px 4px;background:#4b5563}',
  '.jh-host-tools button[data-act^=row],.jh-host-tools button[data-act^=col]{font-size:12px;color:#cbd5e1}',
  '.jh-host-tools button[data-act=delete]:hover{background:#b91c1c}',
  '#jh-host-ibar{font-size:12px}',
  // 取っ手: ブロックは左端の外、部品の中の項目は項目の左。掴んでドラッグで動かす。
  // 点は 2 列 x 3 段の 6 個だけ (繰り返しの背景だと端で欠けた点が短い線に見えるので、形を決めて切り抜く)
  '#jh-host-grip,#jh-host-igrip{position:fixed;z-index:2147483646;display:none;border-radius:3px;cursor:grab;user-select:none;box-sizing:border-box;--jh-dots:' + dots(false) + ';--jh-dot:#a3aab5}',
  '#jh-host-grip::before,#jh-host-igrip::before{content:"";position:absolute;inset:0;background:var(--jh-dot);-webkit-mask:var(--jh-dots) center no-repeat;mask:var(--jh-dots) center no-repeat}',
  '#jh-host-grip{width:12px;height:20px;--jh-dot:#8b93a1}',
  '#jh-host-igrip{width:10px;height:16px}',
  '#jh-host-igrip.is-row{width:16px;height:10px;--jh-dots:' + dots(true) + '}',
  '#jh-host-grip:hover,#jh-host-igrip:hover{background:#e5e7eb;--jh-dot:#374151}',
  'html.jh-host-dragging,html.jh-host-dragging *{cursor:grabbing !important;user-select:none !important}',
  'html.jh-host-dragging.jh-host-nodrop,html.jh-host-dragging.jh-host-nodrop *{cursor:not-allowed !important}',
  '#jh-host-drop{position:fixed;z-index:2147483646;display:none;background:#2563eb;border-radius:2px;pointer-events:none}',
  '.jh-host-ghost{opacity:.35}',
  // 項目を動かしている間は、動かせる範囲 (その部品) に薄く色を付ける
  '.jh-host-scope{box-shadow:0 0 0 6px rgba(37,99,235,.10),inset 0 0 0 9999px rgba(37,99,235,.04) !important;border-radius:4px}',
  '#jh-host-ask{all:unset;position:fixed;z-index:2147483647;display:none;padding:8px 13px;border-radius:6px;background:#1f2937;color:#fff;font:13px/1.2 system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.25);white-space:nowrap}',
  '#jh-host-ask:hover{background:#374151}',
  // 図の文字 (ノード・矢印のラベル) はクリックで直す。上に入力の枠を重ねる
  'html.jh-host-edit [data-jh-part] .dg-node text,html.jh-host-edit [data-jh-part] .dg-edge text{cursor:text}',
  'html.jh-host-edit [data-jh-part] .dg-node:hover text,html.jh-host-edit [data-jh-part] .dg-edge:hover text{fill:#2563eb}',
  '#jh-host-fedit{position:fixed;z-index:2147483647;display:none;box-sizing:border-box;min-width:120px;padding:3px 7px;border:2px solid #2563eb;border-radius:5px;background:#fff;color:#111;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.2);outline:none;text-align:center}',
  // 右クリックのメニュー
  '#jh-host-menu{position:fixed;z-index:2147483647;display:none;min-width:200px;padding:4px;border-radius:8px;background:#1f2937;color:#e5e7eb;box-shadow:0 8px 24px rgba(0,0,0,.3);font:13px/1.3 system-ui,sans-serif}',
  '#jh-host-menu button{all:unset;box-sizing:border-box;display:flex;align-items:center;gap:10px;width:100%;padding:6px 10px;border-radius:5px;cursor:pointer;white-space:nowrap}',
  '#jh-host-menu .i{display:inline-flex;flex:none;width:14px;height:14px;color:#9ca3af}',
  '#jh-host-menu .i svg{display:block;width:14px;height:14px}',
  '#jh-host-menu button:hover .i{color:inherit}',
  '#jh-host-menu button:hover{background:#374151;color:#fff}',
  '#jh-host-menu button[disabled]{opacity:.4;cursor:default;background:none}',
  '#jh-host-menu button.is-danger:hover{background:#b91c1c}',
  '#jh-host-menu .k{margin-left:auto;padding-left:6px;color:#9ca3af;font-size:11px}',
  '#jh-host-menu .sep{height:1px;margin:4px 6px;background:#374151}',
  '#jh-host-menu .head{padding:4px 10px 6px;color:#9ca3af;font:11px ui-monospace,monospace}',
  '@keyframes jhHostFlash{0%{box-shadow:0 0 0 3px rgba(37,99,235,.9)}100%{box-shadow:0 0 0 3px rgba(37,99,235,0)}}'
].join('\\n');
(document.head || root).appendChild(css);

function fieldEl(t){ return t && t.closest ? t.closest('[data-jh-field],[data-jh-doc]') : null; }
function where(el){ return { id: el.getAttribute('data-jh-id'), field: el.getAttribute('data-jh-field'), doc: el.getAttribute('data-jh-doc') }; }
function same(el, d){ var w = where(el); return w.id === (d.id == null ? null : d.id) && w.field === (d.field == null ? null : d.field) && w.doc === (d.doc == null ? null : d.doc); }

// ブロックの取っ手 (文字を直すモードで、マウスを載せたブロックの先頭のすぐ上に出す)
var bar = document.createElement('div');
bar.id = 'jh-host-bar'; bar.className = 'jh-host-tools';
function mk(tag, id, text){ var e = document.createElement(tag); e.id = id; e.textContent = text; return e; }
function attach(e){ if (!e.parentNode) document.body.appendChild(e); }
var grip = mk('div', 'jh-host-grip', ''), igrip = mk('div', 'jh-host-igrip', ''), drop = mk('div', 'jh-host-drop', '');
var ibar = mk('div', 'jh-host-ibar', ''); ibar.className = 'jh-host-tools';
var ask = mk('button', 'jh-host-ask', 'AI'); ask.type = 'button';
function isTool(t){ return !!(t && t.closest && t.closest('.jh-host-tools,#jh-host-grip,#jh-host-igrip,#jh-host-ask,.jh-host-bubble,#jh-host-reqpop,#jh-host-fedit,#jh-host-menu,#jh-host-fmt,#jh-host-set,#jh-host-pal,.jh-host-starter,.jh-host-slide-btn')); }
// 続けて書く操作 (文書のときだけ。スライドでは null)
var H = window.JhDocHostBridge = {};
function W(){ return H.writer || null; }
function drafting(){ return !!(H.writer && H.writer.active()); }
function coverMissing(){ return COVER.filter(function(p){ return !document.querySelector('.jh-cover [data-jh-doc="' + p + '"]'); }); }
function barButtons(kind){
  barKind = kind || '';
  bar.innerHTML = '';
  var tag = document.createElement('span'); tag.className = 'jh-host-part'; bar.appendChild(tag);
  if (barKind === 'cover') {
    coverMissing().forEach(function(p){
      var b = document.createElement('button');
      b.type = 'button'; b.setAttribute('data-act', 'cover-add'); b.setAttribute('data-path', p); b.textContent = L[p]; b.title = L['cover-add'];
      bar.appendChild(b);
    });
    // 状態の印を消したあと、また付けられるように
    if (!document.querySelector('.jh-cover .jh-status')) {
      var st = document.createElement('button');
      st.type = 'button'; st.setAttribute('data-act', 'status'); st.textContent = L['st.add']; st.title = L['st.title'];
      bar.appendChild(st);
    }
    return;
  }
  var list = [['up', '↑'], ['down', '↓'], ['add', '+'], ['request', 'AI']];
  // 表: マウスを載せているセルを基準に、行・列を足す・消す
  // 図・グラフ: データを表で直す枠を開く (どの部品かはエディタが dataParts で知らせる)
  if (barKind === 'data') list.push(['data', 'Data']);
  // 年表: 縦と横を切り替える
  if (barKind === 'timeline') list.push(['data', 'Data'], ['flip', 'Flip']);
  if (barKind === 'table') list = list.concat([['|'], ['row-add', 'Row+'], ['row-del', 'Row−'], ['col-add', 'Col+'], ['col-del', 'Col−']]);
  list.push(['delete', '×']);
  list.forEach(function(a){
    if (a[0] === '|') { var sep = document.createElement('span'); sep.className = 'jh-host-sep'; bar.appendChild(sep); return; }
    var b = document.createElement('button');
    b.type = 'button'; b.setAttribute('data-act', a[0]); b.textContent = L[a[0] + '.s'] || a[1]; b.title = L[a[0]];
    bar.appendChild(b);
  });
}
barButtons('');
function hideItem(){ igrip.style.display = 'none'; ibar.style.display = 'none'; hoverItem = null; }
function hideBar(){
  clearTimeout(swapTimer); swapTimer = null;
  bar.style.display = 'none';
  grip.style.display = 'none';
  hideItem();
  hoverEl = null; hoverItems = [];
}
function place(e, left, top){ e.style.left = Math.round(left) + 'px'; e.style.top = Math.round(top) + 'px'; }
// ブロックの右横の余白が、帯を出せるだけ空いているか (段組みの隣の列など、ほかのブロックの上には出さない)
function freeRight(el, left, top, w, h){
  if (left + w + 4 > (root.clientWidth || window.innerWidth)) return false;
  return [[left + 2, top + 2], [left + w - 2, top + h - 2], [left + w / 2, top + h / 2]].every(function(p){
    var t = document.elementFromPoint(p[0], p[1]);
    if (!t) return false;
    var b = isTool(t) ? null : blockEl(t);
    return !b || (b !== el && b.contains(el));
  });
}
// 右横に出すときの左端。頼みの吹き出しがあれば、その右
function rightOf(el, r){
  var x = r.right + 8;
  bubbles.forEach(function(b){ if (b._jh.el === el && b.style.display !== 'none') x = Math.max(x, b.getBoundingClientRect().right + 6); });
  return x;
}
// マウスが e (帯・取っ手) の方へ動いているか。少し前の位置と今の位置を結んだ先が、e のまわり (40px) を通るかで見る
var trail = [];
function track(ev){
  var now = Date.now();
  trail.push({ x: ev.clientX, y: ev.clientY, t: now });
  while (trail.length > 2 && now - trail[0].t > 120) trail.shift();
}
function aimsAt(e){
  if (!e || e.style.display === 'none' || !e.parentNode || trail.length < 2) return false;
  var a = trail[0], b = trail[trail.length - 1], dx = b.x - a.x, dy = b.y - a.y, q = e.getBoundingClientRect(), m = 40;
  if (b.x >= q.left - 12 && b.x <= q.right + 12 && b.y >= q.top - 12 && b.y <= q.bottom + 12) return true;
  if (Math.abs(dx) + Math.abs(dy) < 2) return false;
  var lo = 0, hi = Infinity;
  function slab(o, d, from, to){
    if (!d) { if (o < from || o > to) hi = -1; return; }
    var t1 = (from - o) / d, t2 = (to - o) / d;
    lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
  }
  slab(b.x, dx, q.left - m, q.right + m); slab(b.y, dy, q.top - m, q.bottom + m);
  return lo <= hi;
}
// 別のブロックに載っても、すぐには移さない場合: 隙間 (外側のブロック) に出ただけのときと、帯・取っ手へ向かっているとき。
// そのまま止まっていれば、少し待ってから移す
var swapTimer = null;
function keepBar(el){ return !!hoverEl && (el.contains(hoverEl) || aimsAt(bar) || aimsAt(grip) || aimsAt(igrip) || aimsAt(ibar)); }
function wantBar(el){
  clearTimeout(swapTimer); swapTimer = null;
  if (el === hoverEl) return;
  if (!keepBar(el)) { showBar(el); return; }
  swapTimer = setTimeout(function(){ swapTimer = null; if (editOn && !cur && !drafting() && !drag && !menuOpen && hoverEl && el.isConnected) showBar(el); }, 350);
}
function showBar(el){
  if (hoverEl === el) return;
  hideItem();
  hoverEl = el;
  lastCell = null;
  attach(bar);
  var part = el.getAttribute('data-jh-part') || '';
  var k = el.classList.contains('jh-cover') ? 'cover' : part === 'table' ? 'table' : part === 'timeline' && kind === 'document' ? 'timeline'
    : (',' + (L.dataParts || '') + ',').indexOf(',' + part + ',') >= 0 ? 'data' : '';
  if (k !== barKind || k === 'cover') barButtons(k);
  if (H.slides) H.slides.bar(el, bar);
  grip.style.display = 'none';
  hoverItems = k === 'cover' ? [] : blockItems(el);
  if (k === 'cover' && bar.children.length < 2) { bar.style.display = 'none'; return; }
  bar.firstChild.textContent = k === 'cover' ? 'meta' : part;
  bar.style.display = 'flex';
  var r = el.getBoundingClientRect(), w = bar.offsetWidth, h = bar.offsetHeight;
  // ブロックの先頭 (左上) のすぐ上。上に空きがなければ (長いブロックの途中を見ているときなど)、見えている所の上端
  var top = r.top - h - 4; if (top < 2) top = Math.max(2, r.top + 2);
  var left = Math.max(4, Math.min(window.innerWidth - w - 4, r.left));
  place(bar, left, top);
  // 左の取っ手 (表紙は動かせないので出さない)
  if (k !== 'cover') {
    attach(grip);
    grip.title = L.grip;
    grip.style.display = 'block';
    var gl = r.left - 17; if (gl < 1) gl = r.left >= 13 ? 1 : r.left + 2; // 左の余白が狭いときは端に寄せる (文字に重ねない)
    place(grip, gl, r.top + 2);
  }
}

// ---- 部品の中の項目 (欄の道筋 items.3.text から、項目の並び items と番号 3 を読む) ----
function shapeOf(list){ return list.split('.').filter(function(x){ return !/^\\d+$/.test(x); }).join('.'); }
function itemOf(field){ var m = /^(.*[A-Za-z_][\\w-]*)\\.(\\d+)(?:\\.|$)/.exec(field || ''); return m ? { list: m[1], index: Number(m[2]) } : null; }
function parseShapes(s){
  SHAPES = {};
  String(s || '').split(';').forEach(function(e){
    var m = /^([^/]+)\\/([^/]+)\\/(.*)$/.exec(e);
    if (m) (SHAPES[m[1]] = SHAPES[m[1]] || {})[m[2]] = m[3] ? m[3].split(',') : [];
  });
}
// 項目の要素: その項目の欄を全部含み、同じ並びのほかの項目の欄を含まない、いちばん外側の要素
function blockItems(block){
  var part = block.getAttribute('data-jh-part') || '', shapes = SHAPES[part], id = block.getAttribute('data-jh-id');
  if (!shapes || !id) return [];
  var fields = Array.prototype.filter.call(block.querySelectorAll('[data-jh-field]'), function(f){ return f.getAttribute('data-jh-id') === id; });
  var groups = {}, order = [];
  fields.forEach(function(f){
    var it = itemOf(f.getAttribute('data-jh-field'));
    if (!it || !Object.prototype.hasOwnProperty.call(shapes, shapeOf(it.list))) return;
    var k = it.list + '#' + it.index;
    if (!groups[k]) { groups[k] = { list: it.list, index: it.index, flags: shapes[shapeOf(it.list)], fields: [] }; order.push(k); }
    groups[k].fields.push(f);
  });
  function other(p, g){
    var mine = g.list + '.' + g.index;
    return fields.some(function(f){
      if (!p.contains(f)) return false;
      var path = f.getAttribute('data-jh-field');
      return path.indexOf(g.list + '.') === 0 && path !== mine && path.indexOf(mine + '.') !== 0;
    });
  }
  return order.map(function(k){
    var g = groups[k], el = g.fields[0];
    while (!g.fields.every(function(f){ return el.contains(f); }) && el.parentElement && el.parentElement !== block) el = el.parentElement;
    while (el.parentElement && el.parentElement !== block && !other(el.parentElement, g)) el = el.parentElement;
    g.el = el;
    return g;
  });
}
function siblingsOf(it){ return hoverItems.filter(function(x){ return x.list === it.list; }); }
function showItemFor(t){
  var best = null;
  hoverItems.forEach(function(it){ if (it.el.contains(t) && (!best || best.el.contains(it.el))) best = it; });
  if (!best || best === hoverItem) return;
  if (hoverItem && (aimsAt(ibar) || aimsAt(igrip))) return;
  hideItem();
  hoverItem = best;
  attach(igrip);
  igrip.title = L.igrip;
  igrip.style.display = 'block';
  var r = best.el.getBoundingClientRect(), br = hoverEl.getBoundingClientRect();
  // 横に並ぶ項目 (数字の並びなど) は項目の上の真ん中に横向きで、縦に並ぶ項目は項目の左に置く
  // (左に置くとブロックの取っ手と同じ高さになるときだけ、項目の内側に置く)
  var row = siblingsOf(best).some(function(x){ return x !== best && Math.abs(x.el.getBoundingClientRect().top - r.top) < 4; });
  igrip.classList.toggle('is-row', row);
  if (row) { place(igrip, r.left + r.width / 2 - 8, r.top - 2); return; }
  var gl = r.left - 13; if (gl < br.left - 2 && Math.abs(r.top - br.top) < 22) gl = r.left + 1;
  place(igrip, gl, r.top + 2);
}
function showIbar(){
  if (!hoverItem) return;
  var it = hoverItem;
  ibar.innerHTML = '';
  var list = [['up', '↑', L.up], ['down', '↓', L.down], ['add', '+', L['item-add']]];
  (it.flags || []).forEach(function(f){ list.push(['flag', L['flag.' + f] || f, L.flag, f]); });
  list.push(['del', '×', L['item-del']]);
  list.forEach(function(a){
    var b = document.createElement('button');
    b.type = 'button'; b.setAttribute('data-act', a[0] === 'del' ? 'delete' : a[0]); b.setAttribute('data-item-act', a[0]);
    if (a[3]) b.setAttribute('data-key', a[3]);
    b.textContent = a[1]; b.title = a[2] || '';
    ibar.appendChild(b);
  });
  attach(ibar);
  ibar.style.display = 'flex';
  var r = igrip.getBoundingClientRect();
  place(ibar, Math.min(window.innerWidth - ibar.offsetWidth - 4, r.right + 4), Math.max(2, r.top - 2));
}
ibar.addEventListener('mousedown', function(ev){ ev.preventDefault(); ev.stopPropagation(); }, true);
ibar.addEventListener('click', function(ev){
  ev.preventDefault(); ev.stopPropagation();
  var b = ev.target.closest ? ev.target.closest('button[data-item-act]') : null;
  if (!b || !hoverItem || !hoverEl) return;
  if (cur) commit();
  tell({ type: 'item-action', id: hoverEl.getAttribute('data-jh-id'), list: hoverItem.list, index: hoverItem.index,
    action: b.getAttribute('data-item-act'), key: b.getAttribute('data-key') || null });
  ibar.style.display = 'none';
}, true);

// ---- ドラッグで動かす: ブロックは置ける所 (ほかのブロックの前後) へ、項目は同じ部品の同じ並びの中だけ ----
function startDrag(ev, k){
  if (ev.button !== 0 || !hoverEl || (k === 'item' && !hoverItem)) return;
  ev.preventDefault(); ev.stopPropagation();
  if (cur) commit();
  drag = { kind: k, x: ev.clientX, y: ev.clientY, moved: false, block: hoverEl, item: k === 'item' ? hoverItem : null,
    el: k === 'item' ? hoverItem.el : hoverEl, target: null, to: null };
}
grip.addEventListener('mousedown', function(ev){ startDrag(ev, 'block'); });
igrip.addEventListener('mousedown', function(ev){ startDrag(ev, 'item'); });
function line(x, y, w, h){ attach(drop); drop.style.display = 'block'; place(drop, x, y); drop.style.width = Math.max(2, w) + 'px'; drop.style.height = Math.max(2, h) + 'px'; }
function noDrop(on){ root.classList.toggle('jh-host-nodrop', !!on); if (on) drop.style.display = 'none'; }
function dragMove(ev){
  if (!(ev.buttons & 1)) { endDrag(true); return; }
  if (!drag.moved) {
    if (Math.abs(ev.clientX - drag.x) + Math.abs(ev.clientY - drag.y) < 4) return;
    drag.moved = true;
    root.classList.add('jh-host-dragging');
    drag.el.classList.add('jh-host-ghost');
    bar.style.display = 'none'; ibar.style.display = 'none'; grip.style.display = 'none'; igrip.style.display = 'none';
    if (drag.kind === 'item') drag.block.classList.add('jh-host-scope');
  }
  // 端に近づいたら送る
  if (ev.clientY < 40) window.scrollBy(0, -16); else if (ev.clientY > window.innerHeight - 40) window.scrollBy(0, 16);
  if (drag.kind === 'block') {
    var b = blockEl(document.elementFromPoint(ev.clientX, ev.clientY));
    while (b && !b.getAttribute('data-jh-id')) b = blockEl(b.parentElement);
    if (b && (b === drag.el || drag.el.contains(b))) b = null;
    if (!b) { if (!drag.target) noDrop(true); return; }
    var r = b.getBoundingClientRect(), after = ev.clientY > r.top + r.height / 2;
    drag.target = { id: b.getAttribute('data-jh-id'), pos: after ? 'after' : 'before' };
    noDrop(false);
    line(r.left, after ? r.bottom + 2 : r.top - 4, r.width, 3);
    return;
  }
  // 項目: 部品の外では置けない (矢印を禁止の形にする)
  var br = drag.block.getBoundingClientRect(), m = 8;
  if (ev.clientX < br.left - m || ev.clientX > br.right + m || ev.clientY < br.top - m || ev.clientY > br.bottom + m) { drag.to = null; noDrop(true); return; }
  var sibs = siblingsOf(drag.item);
  var horiz = sibs.length > 1 && Math.abs(sibs[0].el.getBoundingClientRect().top - sibs[1].el.getBoundingClientRect().top) < 4;
  var best = null, bd = Infinity;
  sibs.forEach(function(s){
    var q = s.el.getBoundingClientRect(), cx = q.left + q.width / 2, cy = q.top + q.height / 2;
    var d = horiz ? Math.abs(ev.clientX - cx) : Math.abs(ev.clientY - cy);
    if (d < bd) { bd = d; best = { s: s, q: q, after: horiz ? ev.clientX > cx : ev.clientY > cy }; }
  });
  if (!best) return;
  var ins = best.s.index + (best.after ? 1 : 0), from = drag.item.index;
  drag.to = ins > from ? ins - 1 : ins;
  noDrop(false);
  var q = best.q;
  if (horiz) line(best.after ? q.right + 2 : q.left - 4, q.top, 3, q.height);
  else line(q.left, best.after ? q.bottom + 1 : q.top - 3, q.width, 3);
}
function endDrag(cancel){
  var d = drag; drag = null;
  root.classList.remove('jh-host-dragging'); noDrop(false); drop.style.display = 'none';
  d.el.classList.remove('jh-host-ghost'); d.block.classList.remove('jh-host-scope');
  if (!d.moved) {
    if (cancel) return;
    if (d.kind === 'item') { showIbar(); return; }
    // ブロックの取っ手を押しただけなら、右クリックと同じメニューを開く (開いた後は、マウスを動かしても逃げない)
    var gr = grip.getBoundingClientRect();
    hideBar();
    openMenu({ target: d.block, clientX: gr.right + 4, clientY: gr.top }, d.block);
    return;
  }
  hideBar();
  if (cancel) return;
  var id = d.block.getAttribute('data-jh-id');
  if (d.kind === 'block' && d.target) tell({ type: 'block-action', id: id, action: 'move-to', target: d.target.id, pos: d.target.pos });
  if (d.kind === 'item' && d.to != null && d.to !== d.item.index) tell({ type: 'item-action', id: id, list: d.item.list, index: d.item.index, action: 'move', to: d.to });
}
window.addEventListener('mouseup', function(ev){ if (drag) { ev.preventDefault(); endDrag(false); } }, true);

// ---- 選んだ文言に AI の頼みを付ける (欄の中で文字を選ぶとボタンが出る) ----
// 選んだ範囲の行のうち、マウスを離した所にいちばん近い行 (何行も選んだとき、ボタンが遠くに出ないように)
var upAt = null, downField = null;
function nearRect(range){
  var all = range.getBoundingClientRect();
  if (!upAt || !range.getClientRects) return { top: all.top, bottom: all.bottom, x: all.left + all.width / 2 };
  var best = null, bd = Infinity;
  Array.prototype.forEach.call(range.getClientRects(), function(q){
    var d = Math.max(0, q.top - upAt.y, upAt.y - q.bottom);
    if (q.width && d < bd) { bd = d; best = q; }
  });
  if (!best || bd > 40) return { top: all.top, bottom: all.bottom, x: all.left + all.width / 2 };
  return { top: best.top, bottom: best.bottom, x: Math.min(best.right, Math.max(best.left, upAt.x)) };
}
document.addEventListener('mousedown', function(ev){ if (!isTool(ev.target)) { downField = fieldEl(ev.target); upAt = null; } }, true);
document.addEventListener('mouseup', function(ev){ if (!isTool(ev.target)) upAt = { x: ev.clientX, y: ev.clientY }; }, true);
function selField(){
  var s = window.getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  function of(n){ return fieldEl(n && (n.nodeType === 1 ? n : n.parentNode)); }
  var a = of(s.anchorNode);
  if (!a || a !== of(s.focusNode) || !a.getAttribute('data-jh-id')) return null;
  var q = s.toString().replace(/\\s+/g, ' ').trim();
  return q ? { el: a, quote: q, rect: nearRect(s.getRangeAt(0)) } : null;
}
function updateAsk(){
  var f = drag ? null : selField();
  // 直し始めに全体が選ばれているだけなら、文言ではなく欄への頼み (欄の右上に出す)
  var whole = f && cur && f.el === cur.el && f.quote === norm(cur.el.textContent || '');
  if (whole) f = null;
  if (!f && cur && !drag) {
    var cw = where(cur.el);
    // 表のセルでは、文言を選んだときだけ出す (上の行に重なって、続けて打つ邪魔になるため)
    if (cw.id && !/^(TD|TH)$/.test(cur.el.tagName)) {
      askFor = { id: cw.id, field: cw.field, quote: '', about: norm(cur.el.textContent || '') };
      attach(ask);
      ask.textContent = L['ask.s']; ask.title = L.ask;
      ask.style.display = 'block';
      var r = cur.el.getBoundingClientRect(), hh = ask.offsetHeight, tt = r.top - hh - 4;
      if (tt < 2) tt = r.bottom + 4;
      var ax = rightOf(cur.el, r);
      if (freeRight(blockEl(cur.el) || cur.el, ax, r.top, ask.offsetWidth, hh)) place(ask, ax, r.top);
      else place(ask, Math.min(window.innerWidth - ask.offsetWidth - 4, Math.max(4, r.right - ask.offsetWidth)), tt);
      return;
    }
  }
  if (!f) { ask.style.display = 'none'; askFor = null; return; }
  hideBar();
  var w = where(f.el);
  askFor = { id: w.id, field: w.field, quote: f.quote };
  attach(ask);
  ask.textContent = L['ask.s']; ask.title = L.ask;
  ask.style.display = 'block';
  var h = ask.offsetHeight, top = f.rect.top - h - 6;
  if (top < 2) top = f.rect.bottom + 6;
  place(ask, Math.min(window.innerWidth - ask.offsetWidth - 4, Math.max(4, f.rect.x - ask.offsetWidth / 2)), top);
}
document.addEventListener('selectionchange', function(){ clearTimeout(askTimer); askTimer = setTimeout(function(){ updateAsk(); H.format.update(); }, 150); });
ask.addEventListener('mousedown', function(ev){ ev.preventDefault(); ev.stopPropagation(); }, true);
ask.addEventListener('click', function(ev){
  ev.preventDefault(); ev.stopPropagation();
  var a = askFor;
  ask.style.display = 'none'; askFor = null;
  if (!a) return;
  if (cur) commit();
  tell({ type: 'ask-ai', id: a.id, field: a.field, quote: a.quote, about: a.about || '' });
}, true);
// 頼みの印を付ける。文言が見つかればその文言に、なければ欄に
function stripMarks(s){ return String(s).replace(/\\*\\*|\\u0060|~~/g, '').replace(/\\[([^\\]]+)\\]\\([^)]*\\)/g, '$1'); }
function norm(s){ return String(s).replace(/\\s+/g, ' ').trim(); }
// 文言は太字・リンクなどで文字のまとまりが分かれていても探す (空白はまとめて 1 つと見る)。
// 見つかったら、まとまりごとに mark で包む
function markText(f, quote, title){
  var s = '', map = [], sp = false, tw = document.createTreeWalker(f, NodeFilter.SHOW_TEXT, null), n;
  while ((n = tw.nextNode())) {
    for (var i = 0; i < n.nodeValue.length; i++) {
      var c = n.nodeValue.charAt(i);
      if (/\\s/.test(c)) { if (sp) continue; c = ' '; sp = true; } else sp = false;
      s += c; map.push([n, i]);
    }
  }
  var wanted = [norm(quote), norm(stripMarks(quote))], at = -1, len = 0;
  for (var k = 0; k < wanted.length && at < 0; k++) if (wanted[k]) { at = s.indexOf(wanted[k]); len = wanted[k].length; }
  if (at < 0) return false;
  var segs = [];
  for (var j = at; j < at + len; j++) {
    var p = map[j], last = segs[segs.length - 1];
    if (last && last.node === p[0]) last.end = p[1] + 1; else segs.push({ node: p[0], start: p[1], end: p[1] + 1 });
  }
  for (var g = segs.length - 1; g >= 0; g--) {
    var r = document.createRange(); r.setStart(segs[g].node, segs[g].start); r.setEnd(segs[g].node, segs[g].end);
    var m = document.createElement('mark'); m.className = 'jh-host-reqmark'; m.title = title;
    try { r.surroundContents(m); } catch (e) {}
  }
  return true;
}

// ---- 頼みの吹き出し: 頼みのあるブロックの右に出す。押すと一覧が開き、直す・済みにする・消すができる ----
var BUBBLE = '<svg viewBox="0 0 16 16"><path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"/></svg>';
var bubbles = [], reqEls = [], pop = mk('div', 'jh-host-reqpop', ''), popFor = null, layoutTimer = 0;
function esc(s){ return String(s).replace(/["\\\\]/g, ''); }
function clearReqs(){
  Array.prototype.forEach.call(document.querySelectorAll('[data-jh-req-field]'), function(e){
    e.removeAttribute('data-jh-req-field');
    if (e.hasAttribute('data-jh-req-title')) { e.removeAttribute('title'); e.removeAttribute('data-jh-req-title'); }
  });
  Array.prototype.forEach.call(document.querySelectorAll('mark.jh-host-reqmark'), function(m){
    var p = m.parentNode; while (m.firstChild) p.insertBefore(m.firstChild, m); p.removeChild(m); p.normalize();
  });
  Array.prototype.forEach.call(document.querySelectorAll('.jh-host-navreq'), function(e){ e.parentNode.removeChild(e); });
  bubbles.forEach(function(b){ if (b.parentNode) b.parentNode.removeChild(b); });
  bubbles = []; reqEls = []; hidePop();
}
function applyReqs(items){
  clearReqs();
  var groups = {}, order = [];
  (items || []).forEach(function(q){
    var b = document.querySelector('[data-jh-part][data-jh-id="' + esc(q.target) + '"]');
    var f = q.field ? document.querySelector('[data-jh-id="' + esc(q.target) + '"][data-jh-field="' + esc(q.field) + '"]') : null;
    if (f && !(q.quote && markText(f, String(q.quote), String(q.text || '')))) {
      f.setAttribute('data-jh-req-field', '');
      if (q.text && !f.hasAttribute('title')) { f.setAttribute('title', String(q.text)); f.setAttribute('data-jh-req-title', ''); }
    }
    var host = b || (f && blockEl(f));
    if (!host) return;
    reqEls.push(f || host);
    var k = host.getAttribute('data-jh-id');
    if (!groups[k]) { groups[k] = { el: host, anchor: f, items: [] }; order.push(k); }
    groups[k].items.push(q);
  });
  bubbles = order.map(function(k){
    var g = groups[k], e = document.createElement('button');
    e.type = 'button'; e.className = 'jh-host-bubble'; e.innerHTML = BUBBLE + '<span></span>';
    e.lastChild.textContent = String(g.items.length);
    e.title = L['req.open'];
    e._jh = g;
    e.addEventListener('mouseenter', function(){ g.el.classList.add('jh-host-reqfocus'); });
    e.addEventListener('mouseleave', function(){ g.el.classList.remove('jh-host-reqfocus'); });
    e.addEventListener('mousedown', function(ev){ ev.preventDefault(); ev.stopPropagation(); }, true);
    e.addEventListener('click', function(ev){ ev.preventDefault(); ev.stopPropagation(); if (popFor === e) hidePop(); else showPop(e); }, true);
    document.body.appendChild(e);
    return e;
  });
  layoutBubbles();
  navCounts();
}
// 吹き出しは文書の座標に置く (一緒にスクロールする)。図が後から描かれて高さが変わるので、大きさが変わるたびに置き直す
function layoutBubbles(){
  if (!bubbles.length) return;
  var body = document.body, o = getComputedStyle(body).position === 'static' ? { left: -window.scrollX, top: -window.scrollY } : body.getBoundingClientRect();
  var placed = [], vw = document.documentElement.clientWidth || window.innerWidth;
  // 文章の欄の幅 (--doc-width)。章は欄いっぱいに広がるので、吹き出しは文章の右端にそろえる
  var main = document.querySelector('.jh-doc-main'), docW = Infinity;
  if (main) {
    var probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;width:100000px;max-width:var(--doc-width);height:0;visibility:hidden';
    main.appendChild(probe); docW = probe.offsetWidth || Infinity; main.removeChild(probe);
  }
  bubbles.slice().sort(function(a, b){ return (a._jh.anchor || a._jh.el).getBoundingClientRect().top - (b._jh.anchor || b._jh.el).getBoundingClientRect().top; }).forEach(function(e){
    var g = e._jh, r = g.el.getBoundingClientRect(), a = (g.anchor || g.el).getBoundingClientRect();
    var sl = g.el.closest('section.slide'); // スライドは全部が同じ場所に重なっているので、大きさだけでは見えているか分からない
    if ((!r.width && !r.height) || (sl && !sl.classList.contains('active'))) { e.style.display = 'none'; if (popFor === e) hidePop(); return; }
    e.style.display = 'flex';
    var right = g.el.getAttribute('data-jh-part') === 'section' ? Math.min(r.right, r.left + docW) : r.right;
    var left = Math.min(right + 8, vw - e.offsetWidth - 6), top = a.top;
    placed.forEach(function(p){ if (Math.abs(p.left - left) < 40 && Math.abs(p.top - top) < 22) top = p.top + 24; });
    placed.push({ left: left, top: top });
    place(e, left - o.left, top - o.top);
  });
  if (popFor) placePop();
}
function relayout(){ cancelAnimationFrame(layoutTimer); layoutTimer = requestAnimationFrame(layoutBubbles); }
window.addEventListener('resize', function(){ if (!drag && !cur) hideBar(); keepPlace(); relayout(); });
// 幅や拡大率が変わると行の折り返しが変わる。読んでいた所 (見えている先頭のブロック) を同じ高さに保つ
var spot = null;
function markPlace(){
  spot = null;
  if (kind !== 'document' || window.scrollY < 10) return;
  var list = document.querySelectorAll('.jh-doc-main [data-jh-part][data-jh-id]');
  for (var i = 0; i < list.length; i++) {
    var r = list[i].getBoundingClientRect();
    // 入れ子は、上端が見えている所より下にある最初のもの。上端が全部隠れていれば、今の所まで伸びているいちばん内側
    if (r.top >= 48) { if (!spot || r.top < window.innerHeight) spot = { el: list[i], top: r.top, part: 0 }; break; }
    if (r.bottom > 48 && r.height) spot = { el: list[i], top: 48, part: (48 - r.top) / r.height };
  }
}
function keepPlace(){
  if (!spot || !spot.el.isConnected) return;
  var r = spot.el.getBoundingClientRect();
  window.scrollBy({ top: r.top + r.height * spot.part - spot.top, behavior: 'instant' });
}
// スライドを移ったら置き直す (切り替えの動きが終わった後にもう一度)
document.addEventListener('deck:enter', function(){ if (!drag && !cur) hideBar(); relayout(); setTimeout(relayout, 500); });
if (window.ResizeObserver) new ResizeObserver(relayout).observe(document.body);
// 目次の章ごとに、中にある頼みの件数を出す
function navCounts(){
  Array.prototype.forEach.call(document.querySelectorAll('.jh-nav-link[data-target]'), function(a){
    var t = document.querySelector('[data-jh-id="' + esc(a.getAttribute('data-target')) + '"]');
    var n = t ? reqEls.filter(function(e){ return t.contains(e); }).length : 0;
    if (!n) return;
    var s = document.createElement('i'); s.className = 'jh-host-navreq'; s.textContent = String(n);
    s.title = String(L['req.nav'] || '').replace('{n}', n);
    a.appendChild(s);
  });
}
function hidePop(){
  pop.style.display = 'none';
  if (popFor) popFor.classList.remove('is-open');
  popFor = null;
}
function showPop(e){
  hidePop();
  popFor = e; e.classList.add('is-open');
  pop.innerHTML = '';
  e._jh.items.forEach(function(q){
    var row = document.createElement('div'); row.className = 'jh-host-req';
    if (q.quote) { var qq = document.createElement('div'); qq.className = 'jh-host-req-q'; qq.textContent = '「' + stripMarks(q.quote) + '」'; row.appendChild(qq); }
    var tx = document.createElement('div'); tx.className = 'jh-host-req-t'; tx.textContent = q.text || ''; row.appendChild(tx);
    var acts = document.createElement('div'); acts.className = 'jh-host-req-acts';
    [['edit', L['req.edit']], ['done', L['req.done']], ['delete', L['req.del']]].forEach(function(a){
      var b = document.createElement('button'); b.type = 'button'; b.setAttribute('data-req-act', a[0]); b.setAttribute('data-req-id', q.id || ''); b.textContent = a[1];
      acts.appendChild(b);
    });
    row.appendChild(acts);
    pop.appendChild(row);
  });
  attach(pop);
  pop.style.display = 'block';
  placePop();
}
function placePop(){
  var r = popFor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  var top = r.bottom + 4; if (top + h > window.innerHeight - 4) top = Math.max(4, r.top - h - 4);
  place(pop, Math.max(4, Math.min(window.innerWidth - w - 4, r.right - w)), top);
}
pop.addEventListener('mousedown', function(ev){ ev.stopPropagation(); }, true);
pop.addEventListener('click', function(ev){
  ev.preventDefault(); ev.stopPropagation();
  var b = ev.target.closest ? ev.target.closest('button[data-req-act]') : null;
  if (!b) return;
  if (cur) commit();
  tell({ type: 'request-act', id: b.getAttribute('data-req-id'), action: b.getAttribute('data-req-act') });
  hidePop();
}, true);
document.addEventListener('mousedown', function(ev){ if (popFor && !isTool(ev.target)) hidePop(); }, true);
bar.addEventListener('mousedown', function(ev){ ev.preventDefault(); ev.stopPropagation(); }, true);
bar.addEventListener('click', function(ev){
  ev.preventDefault(); ev.stopPropagation();
  var b = ev.target.closest ? ev.target.closest('button[data-act]') : null;
  if (!b || !hoverEl) return;
  if (cur) commit();
  if (b.getAttribute('data-act') === 'status') { var sr = b.getBoundingClientRect(); hideBar(); statusMenu(sr.left, sr.bottom + 4); return; }
  if (b.getAttribute('data-act') === 'cover-add') { coverAdd(b.getAttribute('data-path')); return; }
  if (b.getAttribute('data-act') === 'slide-field') { H.slides.add(hoverEl, b.getAttribute('data-field')); return; }
  tell({ type: 'block-action', id: hoverEl.getAttribute('data-jh-id'), action: b.getAttribute('data-act'), cell: lastCell });
}, true);
document.addEventListener('mousemove', function(ev){
  if (drag) { dragMove(ev); return; }
  track(ev);
  if (!editOn || cur || drafting() || menuOpen || H.settings.active()) return;
  // 文言を選んでいる間は「AI に頼む」だけを出す (ブロックの帯と重なって押しにくいため)
  if (askFor && askFor.quote) return;
  if (isTool(ev.target)) { clearTimeout(swapTimer); swapTimer = null; return; }
  var el = blockEl(ev.target) || (ev.target.closest ? ev.target.closest('.jh-cover') : null);
  if (el) wantBar(el); else { clearTimeout(swapTimer); swapTimer = null; }
  if (hoverEl) showItemFor(ev.target);
  // 表のセル (rows.行.列 / columns.列) を覚えておく (取っ手の行・列のボタンの基準)
  var cell = ev.target.closest ? ev.target.closest('td[data-jh-field],th[data-jh-field]') : null;
  if (cell && hoverEl && hoverEl.contains(cell)) lastCell = cell.getAttribute('data-jh-field');
}, true);
document.addEventListener('mouseleave', function(){ if (!cur && !drag) hideBar(); });
window.addEventListener('scroll', function(){ if (hoverEl && !drag) hideBar(); if (askFor) updateAsk(); if (popFor) hidePop(); }, { passive: true, capture: true });
function blockEl(t){ var b = t && t.closest ? t.closest('[data-jh-part]') : null; return b && b.getAttribute('data-jh-id') ? b : null; }

// 表紙に書かれていない値を足す: 表紙に空の枠を作り、そこで直し始める (確定するまで原文は変えない)
function coverAdd(path){
  var inner = document.querySelector('.jh-cover-inner');
  if (!inner) return;
  var el, temp;
  if (path === 'meta.subtitle') {
    el = temp = document.createElement('p'); el.className = 'jh-cover-subtitle';
    var title = inner.querySelector('.jh-cover-title');
    inner.insertBefore(el, title ? title.nextSibling : null);
  } else {
    var dl = inner.querySelector('dl.jh-cover-facts:not(.jh-cover-approvals)');
    var row = document.createElement('div'), dt = document.createElement('dt');
    dt.textContent = FACTS[path] || path;
    el = document.createElement('dd');
    row.appendChild(dt); row.appendChild(el);
    if (dl) { dl.appendChild(row); temp = row; }
    else {
      dl = temp = document.createElement('dl'); dl.className = 'jh-cover-facts'; dl.appendChild(row);
      var after = inner.querySelector('.jh-cover-subtitle') || inner.querySelector('.jh-cover-title');
      inner.insertBefore(dl, after ? after.nextSibling : null);
    }
  }
  el.setAttribute('data-jh-doc', path);
  el._jhTemp = temp;
  hideBar();
  pending = el; pendingCaret = 'all';
  tell({ type: 'edit-start', id: null, field: null, doc: path });
}
function dropTemp(el){ if (el && el._jhTemp && el._jhTemp.parentNode) el._jhTemp.parentNode.removeChild(el._jhTemp); }

// 描いた文字の n 文字目が、原文 (記法つき) の何文字目か
function rawOffset(value, shown, n){
  var i = 0, j = 0;
  while (i < value.length && j < n) { if (value.charAt(i) === shown.charAt(j)) j++; i++; }
  return i;
}
// caret: 'all' 全体を選ぶ / 'start' / 'end' / 文字の数 / { x, y } 押した所
function caretAt(el, value, caret){
  if (caret == null || caret === 'all') return null;
  if (typeof caret === 'number') return Math.min(caret, value.length);
  if (caret === 'start') return 0;
  var r = caret.x != null && document.caretRangeFromPoint ? document.caretRangeFromPoint(caret.x, caret.y) : null;
  if (!r || !el.contains(r.startContainer)) return value.length;
  var q = document.createRange(); q.selectNodeContents(el); q.setEnd(r.startContainer, r.startOffset);
  return rawOffset(value, el.textContent, q.toString().length);
}
var onStart = null, held = 0;
function start(el, value, hint, caret){
  var w = where(el), at = caretAt(el, value, caret);
  cur = { el: el, html: el.innerHTML, value: value, id: w.id, field: w.field, doc: w.doc, multi: el.hasAttribute('data-jh-multi'), whole: at == null };
  el.setAttribute('data-jh-host-editing', '');
  if (hint) el.setAttribute('data-jh-hint', hint);
  el.textContent = value;
  try { el.contentEditable = 'plaintext-only'; } catch (e) { el.contentEditable = 'true'; }
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.focus();
  var r = document.createRange(); r.selectNodeContents(el);
  if (at != null && el.firstChild) { r.setStart(el.firstChild, Math.min(at, el.firstChild.nodeValue.length)); r.collapse(true); }
  var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  cur.hint = hint || '';
  if (W()) hideBar(); // 打っている間は、帯とつまみを出さない
  if (W()) W().sync();
  var then = onStart; onStart = null;
  if (then) then(el);
}
function finish(restore){
  if (!cur) return;
  var c = cur; cur = null;
  if (askFor && !askFor.quote) { ask.style.display = 'none'; askFor = null; }
  c.el.removeAttribute('contenteditable');
  c.el.removeAttribute('data-jh-host-editing');
  c.el.removeAttribute('data-jh-hint');
  if (restore) c.el.innerHTML = c.html;
  if (restore) dropTemp(c.el);
  if (restore && W()) W().sync();
}
function commit(){
  if (!cur) return;
  var c = cur;
  var value = (c.el.innerText || c.el.textContent || '').replace(/\\r\\n/g, '\\n').replace(/\\n+$/, '');
  if (value === c.value || value === String(c.value).replace(/\\n+$/, '')) { finish(true); return; }
  finish(false);
  tell({ type: 'edit-commit', id: c.id, field: c.field, doc: c.doc, value: value, key: W() ? W().track() : null });
  if (W()) W().sync();
}
// 続けて書く操作 (JhDocWriter.frame.js) に渡す道具
H.L = L; H.tell = tell; H.fieldEl = fieldEl; H.where = where; H.isTool = isTool; H.hideBar = hideBar; H.place = place; H.commit = commit;
H.blockEl = function(t){ return blockEl(t); };
H.cur = function(){ return cur; };
H.cancel = function(){ finish(true); };
H.editing = function(){ return editOn; };
H.isQuiet = function(){ return quiet > 0; };
H.ask = ask; H.shapeOf = shapeOf; H.nearRect = nearRect; H.dragging = function(){ return !!drag; };
// 焦点をほかの入力の枠に移している間も、直している欄を確定しない。本文の差し替えも待たせる
H.hold = function(on){ held += on ? 1 : -1; quiet += on ? 1 : -1; if (!on && W()) W().flush(); };
H.holding = function(){ return held > 0; };
// 要素を動かす間は、焦点が外れても確定しない
H.quiet = function(fn){ quiet++; try { fn(); } finally { quiet--; } };
// then: 直し始めたところで 1 度だけ呼ぶ
H.begin = function(el, caret, then){
  pending = el; pendingCaret = caret; onStart = then || null;
  var w = where(el);
  tell({ type: 'edit-start', id: w.id, field: w.field, doc: w.doc });
};
// 本文を差し替える前と後: 直している欄が差し替わったら、新しい欄で続ける
H.snapshot = function(){
  if (!cur) return null;
  var s = window.getSelection(), n = 0;
  if (s && s.rangeCount && cur.el.contains(s.anchorNode)) { var r = document.createRange(); r.selectNodeContents(cur.el); r.setEnd(s.getRangeAt(0).startContainer, s.getRangeAt(0).startOffset); n = r.toString().length; }
  return { el: cur.el, w: where(cur.el), text: cur.el.textContent, at: n, value: cur.value, hint: cur.hint };
};
H.restore = function(e, find){
  if (!e || !cur || cur.el !== e.el || e.el.isConnected) return;
  cur = null;
  var el = find(e.w);
  if (!el) return;
  start(el, e.value, e.hint, 'end');
  el.textContent = e.text;
  if (el.firstChild) window.getSelection().collapse(el.firstChild, Math.min(e.at, e.text.length));
};

// ---- 図の文字を直す: ノード・矢印のラベルをクリックすると、その上に入力の枠を重ねる ----
// (図は実行時に SVG で描くので文字に印がない。どの値かはエディタが data から探して返す)
var fedit = document.createElement('input'), fpend = null, fcur = null;
fedit.id = 'jh-host-fedit'; fedit.type = 'text';
function isDataPart(b){ return !!b && (',' + (L.dataParts || '') + ',').indexOf(',' + (b.getAttribute('data-jh-part') || '') + ',') >= 0; }
function figTarget(t){
  var tx = t && t.closest ? t.closest('text') : null;
  var b = tx && blockEl(tx);
  if (!b || !isDataPart(b)) return null;
  // ノード (関連図・ER 図・業務フローのノードとレーン・シーケンス図の参加者)、矢印、業務フローの矢印、シーケンス図のメッセージ
  var n = tx.closest('.dg-node[data-id],.sl-node[data-id],.sl-lane[data-id]');
  var e = n ? null : tx.closest('.dg-edge[data-idx]');
  var se = n || e ? null : tx.closest('.sl-edge[data-from]');
  var m = n || e || se ? null : tx.closest('.seq-msg[data-i]');
  return { block: b, id: b.getAttribute('data-jh-id'), el: tx,
    node: n ? n.getAttribute('data-id') : null, edge: e ? e.getAttribute('data-idx') : null,
    from: se ? se.getAttribute('data-from') : null, to: se ? se.getAttribute('data-to') : null, msg: m ? m.getAttribute('data-i') : null };
}
function figStart(f){
  if (cur) commit();
  if (f.node == null && f.edge == null && f.from == null && f.msg == null) { tell({ type: 'block-action', id: f.id, action: 'data' }); return; }
  fpend = f;
  tell({ type: 'figure-edit', id: f.id, node: f.node, edge: f.edge, from: f.from, to: f.to, msg: f.msg });
}
function figShow(d){
  var f = fpend; fpend = null;
  if (!f || f.id !== d.id) return;
  fcur = { id: d.id, field: d.field, value: String(d.value == null ? '' : d.value) };
  attach(fedit);
  fedit.value = fcur.value;
  var r = f.el.getBoundingClientRect(), w = Math.max(140, r.width + 48);
  fedit.style.width = w + 'px';
  fedit.style.display = 'block';
  place(fedit, Math.max(4, Math.min(window.innerWidth - w - 4, r.left + r.width / 2 - w / 2)), r.top + r.height / 2 - fedit.offsetHeight / 2);
  fedit.focus(); fedit.select();
}
function figEnd(save){
  if (!fcur) return;
  var c = fcur; fcur = null;
  fedit.style.display = 'none';
  if (!save || fedit.value === c.value) return;
  tell({ type: 'figure-commit', id: c.id, field: c.field, value: fedit.value });
}
fedit.addEventListener('keydown', function(ev){
  ev.stopPropagation();
  if (ev.key === 'Enter') { ev.preventDefault(); figEnd(true); }
  else if (ev.key === 'Escape') { ev.preventDefault(); figEnd(false); }
});
fedit.addEventListener('blur', function(){ figEnd(true); });

var MENU_ICONS = ${JSON.stringify(MENU_ICONS)};
H.icons = ${JSON.stringify(PART_ICONS)};
// ---- 右クリックのメニュー: マウスの下にあるもの (文字・項目・表のセル・図・ブロック) でできることを並べる ----
var menu = mk('div', 'jh-host-menu', ''), menuOpen = false;
function hideMenu(){ menu.style.display = 'none'; menuOpen = false; }
function itemAt(b, t){
  var best = null;
  (b.getAttribute('data-jh-id') ? blockItems(b) : []).forEach(function(it){ if (it.el.contains(t) && (!best || best.el.contains(it.el))) best = it; });
  return best;
}
function openMenu(ev, b){
  var t = ev.target, id = b.getAttribute('data-jh-id'), part = b.getAttribute('data-jh-part') || '';
  var f = fieldEl(t); if (f && !f.getAttribute('data-jh-id') && !f.getAttribute('data-jh-doc')) f = null;
  var s = selField(), it = itemAt(b, t), fig = figTarget(t);
  var cell = part === 'table' && t.closest ? t.closest('td[data-jh-field],th[data-jh-field]') : null;
  var rows = [];
  function add(icon, label, fn, o){ rows.push({ icon: icon, label: label, fn: fn, key: (o && o.key) || '', danger: o && o.danger, off: o && o.off }); }
  function sep(){ if (rows.length && rows[rows.length - 1] !== '|') rows.push('|'); }
  function block(action, extra){ return function(){ var m = { type: 'block-action', id: id, action: action }; for (var k in extra) m[k] = extra[k]; tell(m); }; }
  if (s) {
    var sq = s;
    add('ai', L['m.ask-words'], function(){ tell({ type: 'ask-ai', id: where(sq.el).id, field: where(sq.el).field, quote: sq.quote }); });
    add('copy', L['m.copy'], function(){ try { document.execCommand('copy'); } catch (e) {} }, { key: 'Ctrl+C' });
    sep();
  }
  if (f) {
    var ff = f;
    if (editOn) add('pencil', L['m.edit-text'], function(){ H.begin(ff, 'all'); }, { key: 'Click' });
    else add('pencil', L['m.edit-mode'], function(){ tell({ type: 'key', key: 'e', ctrl: false, shift: false, alt: false }); }, { key: 'E' });
  }
  if (fig) { var fg = fig; add('pencil', L['m.edit-label'], function(){ figStart(fg); }); }
  if (part === 'timeline' && kind === 'document') add('swap', L.flip, block('flip'));
  if (isDataPart(b)) add('file-table', L['m.data'], block('data'));
  if (it) {
    sep();
    var ii = it;
    function item(action, key){ return function(){ tell({ type: 'item-action', id: id, list: ii.list, index: ii.index, action: action, key: key || null }); }; }
    add('arrow-up', L['m.item-up'], item('up'));
    add('arrow-down', L['m.item-down'], item('down'));
    add('plus', L['m.item-add'], item('add'));
    (ii.flags || []).forEach(function(k){ add('flag', (L['flag.' + k] || k) + ' (' + L['m.toggle'] + ')', item('flag', k)); });
    add('trash', L['m.item-del'], item('del'), { danger: true });
  }
  if (cell) {
    sep();
    var c = cell.getAttribute('data-jh-field');
    add('plus', L['row-add'], block('row-add', { cell: c }));
    add('trash', L['row-del'], block('row-del', { cell: c }), { off: c.indexOf('rows.') !== 0 });
    add('plus', L['col-add'], block('col-add', { cell: c }));
    add('trash', L['col-del'], block('col-del', { cell: c }));
    add('layout-columns', L['cell-left'], block('cell-left', { cell: c }), { off: /^(rows\\.\\d+|columns)\\.0\\b/.test(c) });
    add('layout-rows', L['cell-up'], block('cell-up', { cell: c }), { off: !/^rows\\.[1-9]/.test(c) });
    if (cell.colSpan > 1 || cell.rowSpan > 1) add('file-table', L['cell-split'], block('cell-split', { cell: c }));
  }
  sep();
  if (W() && (',' + (L.turnable || '') + ',').indexOf(',' + part + ',') >= 0) add('layers', L['m.turn'] + '…', function(){ turnMenu(id, part, ev.clientX, ev.clientY); });
  if (H.settings.can(b)) add('sliders', L['m.settings'] + '…', function(){ H.settings.open(b, ev.clientX, ev.clientY); });
  add('ai', L['m.ask-block'], block('request'));
  add('plus', L.add, block('add'));
  add('layers', L['m.duplicate'], block('duplicate'), { key: 'Ctrl+D' });
  add('copy', L['m.copy-block'], block('copy'));
  add('clipboard', L['m.paste-block'], block('paste'));
  add('arrow-up', L.up, block('up'));
  add('arrow-down', L.down, block('down'));
  add('file-code', L['m.source'], function(){ tell({ type: 'reveal', id: id }); });
  sep();
  add('trash', L['delete'], block('delete'), { danger: true });
  if (rows[rows.length - 1] === '|') rows.pop();
  showMenu(rows, part + ' · ' + id, ev.clientX, ev.clientY);
}
// 部品の種類を変える (箇条書き → チェックリスト など)
function turnMenu(id, part, x, y){
  var own = { text: 'text', callout: 'callout', checklist: 'check', code: 'code' }[part];
  var kinds = part === 'section' ? ['text'] : ['section', 'text', 'list', 'num', 'check', 'callout', 'code'].filter(function(k){ return k !== own; });
  showMenu(kinds.map(function(k){
    return { icon: 'layers', label: L['k.' + k] || k, key: '', fn: function(){ tell({ type: 'block-action', id: id, action: 'turn', kind: k, key: W() ? W().track() : null }); } };
  }), L['m.turn'], x, y);
}
// 文書の状態 (下書き・レビュー中・なし)。下書きとレビュー中は、紙に透かしも出る
function statusMenu(x, y){
  var now = root.getAttribute('data-status') || '';
  showMenu([['draft', 'pencil'], ['review', 'search'], ['', 'file-text']].map(function(s){
    return { icon: s[0] === now ? 'check' : s[1], label: L['st.' + (s[0] || 'none')], off: s[0] === now, fn: function(){ tell({ type: 'doc-status', value: s[0] || null }); } };
  }), L['st.title'], x, y);
}
function showMenu(rows, title, x, y){
  menu.innerHTML = '';
  var h = document.createElement('div'); h.className = 'head'; h.textContent = title; menu.appendChild(h);
  rows.forEach(function(r){
    if (r === '|') { var d = document.createElement('div'); d.className = 'sep'; menu.appendChild(d); return; }
    var bt = document.createElement('button'); bt.type = 'button';
    if (r.danger) bt.className = 'is-danger';
    if (r.off) bt.disabled = true;
    var ic = document.createElement('span'); ic.className = 'i'; ic.innerHTML = MENU_ICONS[r.icon]; bt.appendChild(ic);
    var l = document.createElement('span'); l.textContent = r.label; bt.appendChild(l);
    if (r.key) { var k = document.createElement('span'); k.className = 'k'; k.textContent = r.key; bt.appendChild(k); }
    bt._fn = r.fn;
    menu.appendChild(bt);
  });
  attach(menu);
  menu.style.display = 'block'; menuOpen = true;
  var w = menu.offsetWidth, hh = menu.offsetHeight;
  place(menu, Math.min(x, window.innerWidth - w - 4), Math.max(4, Math.min(y, window.innerHeight - hh - 4)));
}
menu.addEventListener('mousedown', function(ev){ ev.preventDefault(); ev.stopPropagation(); }, true);
menu.addEventListener('click', function(ev){
  ev.preventDefault(); ev.stopPropagation();
  var b = ev.target.closest ? ev.target.closest('button') : null;
  if (!b || b.disabled) return;
  hideMenu();
  if (b._fn) b._fn();
}, true);
document.addEventListener('contextmenu', function(ev){
  if (isTool(ev.target)) { ev.preventDefault(); return; }
  if ((cur && cur.el.contains(ev.target)) || (W() && W().has(ev.target))) return;   // 直している最中の枠は、ふつうのメニュー (貼り付けなど)
  var b = blockEl(ev.target);
  if (!b) { hideMenu(); return; }
  ev.preventDefault();
  if (cur) commit();
  hideBar();
  openMenu(ev, b);
}, true);
document.addEventListener('mousedown', function(ev){ if (menuOpen && !isTool(ev.target)) hideMenu(); }, true);
window.addEventListener('blur', hideMenu);

document.addEventListener('click', function(ev){
  if (!editOn) return;
  if (W() && W().click(ev)) return;
  if (isTool(ev.target)) return;
  var st = ev.target.closest ? ev.target.closest('.jh-status') : null;
  if (st) {
    ev.preventDefault(); ev.stopPropagation();
    if (cur) commit();
    hideBar();
    var sb = st.getBoundingClientRect();
    statusMenu(sb.left, sb.bottom + 4);
    return;
  }
  // 図のノード・矢印の文字
  var fg = cur ? null : figTarget(ev.target);
  if (fg) { ev.preventDefault(); ev.stopPropagation(); figStart(fg); return; }
  var el = fieldEl(ev.target);
  if (cur && el === cur.el) return;
  // 直している欄の中から文字を選び、欄の外でマウスを離しただけなら、確定しない (選んだ文言と「AI に頼む」が消えるため)
  if (cur && downField === cur.el) return;
  // 文字を選んだところ (AI に頼むボタンを出す) は、直し始めない
  var sel = window.getSelection();
  if (!cur && el && sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return;
  if (cur) commit();
  if (!el || !(el.getAttribute('data-jh-id') || el.getAttribute('data-jh-doc'))) return;
  ev.preventDefault(); ev.stopPropagation();
  H.begin(el, W() && W().flow(el) && el.getAttribute('data-jh-field') !== 'intent' ? { x: ev.clientX, y: ev.clientY } : 'all');
}, true);

document.addEventListener('focusout', function(ev){
  if (cur && ev.target === cur.el && !quiet) commit();
}, true);

window.addEventListener('keydown', function(ev){
  if (editOn && H.format.key(ev)) return;
  if (editOn && W() && W().key(ev)) return;
  var k = ev.key, mod = ev.ctrlKey || ev.metaKey;
  if (cur && ev.target === cur.el) {
    if (k === 'Enter' && cur.multi) {
      if (mod) { ev.preventDefault(); ev.stopPropagation(); commit(); return; }
      ev.preventDefault(); ev.stopPropagation(); document.execCommand('insertText', false, '\\n'); return;
    }
    if (k === 'Enter' && !ev.shiftKey && !mod) { ev.preventDefault(); ev.stopPropagation(); commit(); return; }
    if (k === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(true); return; }
    if (!mod) { ev.stopPropagation(); return; }
  }
  if (k === 'Escape' && menuOpen) { hideMenu(); return; }
  if (k === 'Escape' && H.settings.close()) { ev.preventDefault(); ev.stopPropagation(); return; }
  // Ctrl+D: マウスを載せているブロックを複製する (文字を直すモードのとき)
  if (mod && !ev.shiftKey && (k === 'd' || k === 'D') && editOn && hoverEl && hoverEl.getAttribute('data-jh-id') && !cur) {
    ev.preventDefault(); ev.stopPropagation();
    tell({ type: 'block-action', id: hoverEl.getAttribute('data-jh-id'), action: 'duplicate' });
    return;
  }
  // 拡大・縮小・元の大きさ (Ctrl と + - 0)。表のセルを直している間の Ctrl+- や Ctrl+= などは、上で使われている
  if (mod && !ev.altKey && (/^[-=+0]$/.test(k) && !ev.shiftKey || k === '+')) {
    ev.preventDefault(); ev.stopPropagation();
    tell({ type: 'zoom', to: k === '0' ? 0 : k === '-' ? -1 : 1 });
    return;
  }
  // エディタのキー: 保存・元に戻す・やり直す・表示の切り替え・文字を直すモード
  var pass = (mod && /^[szySZY]$/.test(k)) || (mod && ev.shiftKey && (k === 'E' || k === 'e'));
  if (!pass && !mod && !ev.altKey && (k === 'e' || k === 'E') && !cur) {
    var t = ev.target;
    if (!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) pass = true;
  }
  if (pass) {
    if (cur) commit();
    ev.preventDefault(); ev.stopPropagation();
    tell({ type: 'key', key: k, ctrl: mod, shift: ev.shiftKey, alt: ev.altKey });
  }
}, true);

// 操作の案内 (tour): 今の囲みをつまんで動かす・角で大きさを変える。離したときに場所 (画像に対する %) を送る
window.addEventListener('mousedown', function(ev){
  var spot = editOn && ev.button === 0 && ev.target.closest && ev.target.closest('.jh-tour-spot.is-now'), b = spot && blockEl(spot);
  if (!b) return;
  ev.preventDefault(); ev.stopPropagation();
  if (cur) commit();
  var grip = ev.target.classList.contains('jh-tour-grip'), view = spot.parentNode, x0 = ev.clientX, y0 = ev.clientY;
  var at = spot.getAttribute('data-at').split(' ').map(Number), next = at;
  function move(e){
    var dx = (e.clientX - x0) / view.clientWidth * 100, dy = (e.clientY - y0) / view.clientHeight * 100;
    function fit(v, lo, hi){ return Math.round(Math.max(lo, Math.min(hi, v)) * 10) / 10; }
    next = grip ? [at[0], at[1], fit(at[2] + dx, 2, 100 - at[0]), fit(at[3] + dy, 2, 100 - at[1])] : [fit(at[0] + dx, 0, 100 - at[2]), fit(at[1] + dy, 0, 100 - at[3]), at[2], at[3]];
    ['left', 'top', 'width', 'height'].forEach(function(k, i){ spot.style[k] = next[i] + '%'; });
  }
  function up(){
    window.removeEventListener('mousemove', move, true); window.removeEventListener('mouseup', up, true);
    if (next.join(' ') !== at.join(' ')) tell({ type: 'tour-spot', id: b.getAttribute('data-jh-id'), index: Number(spot.getAttribute('data-index')), at: next });
  }
  window.addEventListener('mousemove', move, true); window.addEventListener('mouseup', up, true);
}, true);

// Ctrl+ホイール: 文書を拡大・縮小する (図の上では、図の拡大が先に使う)
window.addEventListener('wheel', function(ev){
  if (!(ev.ctrlKey || ev.metaKey) || ev.defaultPrevented) return;
  ev.preventDefault();
  tell({ type: 'zoom', by: ev.deltaY });
}, { passive: false });
var scrollTimer = null;
window.addEventListener('scroll', function(){
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(function(){ markPlace(); tell({ type: 'scroll', y: window.scrollY }); }, 120);
}, { passive: true });

window.addEventListener('message', function(ev){
  if (ev.source !== window.parent) return;
  var d = ev.data;
  if (d && d.jhdeck && d.type === 'state' && typeof d.index === 'number') return;
  if (!d || !d[TAG]) return;
  if (d.type === 'finish') {
    H.format.close();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    tell({ type: 'finished' });
    return;
  }
  if (W() && W().message(d)) return;
  if (H.find && H.find.message(d)) return;
  if (d.type === 'edit') {
    editOn = !!d.on;
    root.classList.toggle('jh-host-edit', editOn);
    if (!editOn) H.format.close();
    if (!editOn && cur) commit();
    if (!editOn) hideBar();
    if (W()) { if (editOn) W().ready(); else W().off(); }
  } else if (d.type === 'edit-value') {
    if (pending && same(pending, d)) { start(pending, String(d.value), d.hint ? String(d.hint) : '', pendingCaret); }
    pending = null; pendingCaret = null;
  } else if (d.type === 'edit-refused') {
    dropTemp(pending);
    pending = null; onStart = null;
  } else if (d.type === 'labels') {
    for (var k in d) if (k !== 'type' && k !== TAG && typeof d[k] === 'string') L[k] = d[k];
    parseShapes(L.items);
    barButtons(barKind);
    if (W()) W().ready();
    if (H.slides) H.slides.ready();
  } else if (d.type === 'part-settings') {
    H.settings.show(d);
  } else if (d.type === 'figure-value') {
    figShow(d);
  } else if (d.type === 'figure-refused') {
    fpend = null;
  } else if (d.type === 'requests') {
    applyReqs(d.items);
  } else if (d.type === 'show-changes') {
    var tg = document.querySelector('.jh-change-toggle');
    if (tg && tg.getAttribute('aria-pressed') !== 'true') tg.click();
  } else if (d.type === 'scroll-to') {
    window.scrollTo(0, d.y || 0);
  } else if (d.type === 'highlight') {
    var sel = '[data-jh-part][data-jh-id="' + String(d.id).replace(/["\\\\]/g, '') + '"]';
    var el = document.querySelector(sel);
    if (el) {
      if (kind === 'document') el.scrollIntoView({ block: 'center' });
      else if (H.slides) H.slides.show(el);
      el.classList.remove('jh-host-flash'); void el.offsetWidth; el.classList.add('jh-host-flash');
    }
  }
});

// スライドの今の番号 (エンジンは親へ jhdeck の state を送る。ここでは表示の hash からも拾う)
window.addEventListener('hashchange', function(){
  var m = /^#(\\d+)/.exec(location.hash);
  if (m) tell({ type: 'slide', index: Number(m[1]) - 1 });
});

// 枠のスクリプトをみな読み終えてから知らせる
H.ready = function(){ tell({ type: 'ready', kind: kind }); };
})();</script>`;

/**
 * プレビューに連携のスクリプトを足す (</body> の前、なければ末尾)。
 * slide を渡すと、スライドのエンジンが動く前に #番号 を入れておく
 * (描き直すたびに 1 枚目から送り直す動きが見えないように)
 * store を渡すと、チェックや手順の完了など読む人が付けた印を、枠の代わりにエディタが覚える
 * (枠は origin が不透明で localStorage に触れない)。部品のスクリプトより先に要るので <head> に入れ、
 * 変わるたびに { type: 'store', key, value } で知らせる (value が null なら消す)
 */
export function withBridge(html, { slide = null, store = null } = {}) {
    let src = String(html == null ? '' : html);
    if (store) {
        const data = JSON.stringify(store).replace(/</g, '\\u003c');
        const pre = `<script>(function(){var d=${data};function tell(k,v){try{window.parent.postMessage({${JSON.stringify(BRIDGE_TAG)}:1,type:'store',key:k,value:v},'*')}catch(e){}}
window.JhDocHostStore={get:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},set:function(k,v){d[k]=String(v);tell(k,d[k])},remove:function(k){delete d[k];tell(k,null)}};})()</script>`;
        src = /<head[^>]*>/i.test(src) ? src.replace(/<head[^>]*>/i, (m) => m + pre) : pre + src;
    }
    if (Number.isInteger(slide) && slide > 0) {
        // sandbox の中は origin が不透明で history.replaceState は拒まれるので、hash を直接入れる
        const pre = `<script>try{location.hash='#${slide + 1}'}catch(e){}</script>`;
        src = /<head[^>]*>/i.test(src) ? src.replace(/<head[^>]*>/i, (m) => m + pre) : pre + src;
    }
    // 続けて書く操作は、文書だけ (スライドは 1 枚ずつ置き方が決まるので、今までどおり欄を直す)
    const tail = `${BRIDGE_SCRIPT}<script>${MARKS_SCRIPT}\n${FORMAT}\n${SETTINGS}\n${FIND}\n${SLIDES}</script>${/<body class="jh-doc">/.test(src) ? `<script>${WRITER}</script>` : ''}<script>if(window.JhDocHostBridge)window.JhDocHostBridge.ready()</script>`;
    const i = src.lastIndexOf('</body>');
    return i < 0 ? src + tail : src.slice(0, i) + tail + src.slice(i);
}
