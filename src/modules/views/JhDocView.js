import { invoke } from '@tauri-apps/api/core';
import { ContextMenu } from '../ui/ContextMenu.js';
import { BaseView } from './BaseView.js';
import { t } from '../utils/I18n.js';
import { iconEl } from '../ui/Icons.js';
import { isAtSavedState } from '../utils/DirtyState.js';
import { recordSourceEdit, undoSourceEdit } from '../utils/SourceHistory.js';
import {
    forgetDirs, buildDoc, blockRanges, problemRange, problemText, findBlock, fieldValue, minimalChange, applyOps, headVersion, loadEngine, blockSlots, blockPlace, moveOp, partChoices, newBlockFor, themeChoices, partDefaultChoices, customThemeText, customPartText, localDate, buildExport, exportPath, exportState, mergeHtmlEdits, listBlueprintsFor, newDocText,
} from '../utils/JhDocHost.js';
import { State } from '../core/Store.js';
import { withFrameKeys } from '../utils/FrameKeys.js';
import { lookCss, withLook, followsEditor, finalLook, setFinalLook } from '../utils/JhDocLook.js';
import { readMarks, writeMark } from '../utils/JhDocMarks.js';
import { withBridge, BRIDGE_TAG } from '../utils/JhDocBridge.js';
import { hasDataPanel, itemShapes, itemList, itemOp, figureLabel, freshCopy, remapAccentRows, emptyTextOps } from '../utils/JhDocData.js';
import { renderDataPanel } from '../ui/JhDocDataPanel.js';
import { writeOps, turnOps, indentOps, joinOps, pasteOps, cellsOps, cellsAt, eraseOps, parseFigure, TURNABLE } from '../utils/JhDocWrite.js';
import { patchOf } from '../utils/JhDocPatch.js';
import { addAsset, pickFile } from '../utils/JhDocImages.js';
import { addRow, removeRow, addColumn, removeColumn, joinCells, splitCells, isJoin, UP } from '../../../packages/jhdoc/src/cells.js';
import { JHDOC_KINDS, blueprintsOf, fileNameFor, writeRequest } from '../utils/JhDocAuthor.js';

/** クリップボードへ (Tauri の WebView で navigator.clipboard が使えないときはプラグインで) */
async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
    } catch (_) {
        const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
        await writeText(text);
    }
}

/** テーマの見た目 (style・tokens・parts) に、文書で決めた値を重ねる。文書の値が勝つ */
function mergeLook(theme, doc) {
    const out = { ...theme };
    for (const [k, v] of Object.entries(doc || {})) {
        out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? mergeLook(out[k], v) : v;
    }
    return out;
}

/** テーマの表示名 (文書に書く id は変えない)。自作テーマなど、名前を持たないものは id のまま */
function themeLabel(id) {
    switch (id) {
        case 'default': return t('Standard');
        case 'dark': return t('Dark');
        case 'paper': return t('Black and white');
        case 'old-paper': return t('Old paper');
        case 'washi': return t('Washi');
        case 'kakejiku': return t('Hanging scroll');
        case 'corporate': return t('Corporate');
        case 'pop': return t('Pop');
        default: return id;
    }
}

/** 表のセル (rows.行.列) か */
function isCell(block, field) {
    return block.part === 'table' && /^rows\.\d+\.\d+$/.test(String(field));
}

/**
 * JhDocView — JH Doc (.jhdoc) を描いて表示し、その場で文字を直すビュー。
 *
 * 描画は packages/jhdoc のエンジン (utils/JhDocHost.js)。出力はエンジンが部品から作る HTML なので、
 * HTML プレビューのような実行の許可は求めない (データには HTML / CSS / JS を書けない)。
 * iframe は allow-scripts だけの sandbox で、やり取りは postMessage だけ (utils/JhDocBridge.js)。
 *
 * 画面: 上に操作バー、中央にプレビュー、下に誤り・注意の一覧。
 * - 文字を直す (最初からオン。E で切り替え): 文字をクリックすると原文の値 (インライン記法のまま) で直せる。Enter で確定、Esc で取り消し。
 *   確定すると patchSource の set で原文の該当範囲だけを書き換え、ソース表示の Undo 履歴に積む
 * - 空白を押すと、その場所から続けて書ける (utils/JhDocWriter.frame.js)。# や - は見出しや箇条書きになり、/ か Ctrl+Space で部品を選ぶ。
 *   書いた 1 行ごとに原文を書き換え、変わったブロックだけを枠に差し込む (書いている途中の行を消さないため)
 * - 「AI と書く」: 保存してから、そのファイルに書く依頼を J.H AI Agent の入力欄に渡す
 * - 文字を直すモードでブロックにマウスを載せると取っ手が出る: 上へ・下へ・後ろに足す (部品を選ぶ)・AI に頼む・消す
 * - 「頼み」: AI (と人) への頼み (文書の requests) の一覧。ブロックへ飛ぶ・済みにする・消す
 * - 「見た目」: テーマ・スタイルの選択肢・部品ごとの既定を選ぶ (文書の theme に書く)。自作テーマ・自作部品のファイルを作る
 * - ダブルクリック (文字を直すモードでないとき): そのブロックの原文の行へ
 * - 「変更点」: git の HEAD の版と比べ、追加・変更・削除の印と一覧を出す
 * - 「書き出す」: 同じフォルダに .html (1 ファイル) か .pdf を書く。横の HTML が古いとボタンに印が付く
 * もう一方のペインで同じファイルをテキストで開いていれば、そちらの入力に合わせて描き直す。
 */
/** 頼みの文言を一覧・枠に出すときは、インライン記法の印 (** ` ~~) を外す */
const plainQuote = (s) => String(s).replace(/\*\*|`|~~/g, '');
/** 長い文は先頭だけ見せる */
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** 部品の一覧で探せる、ほかの言い方 (変換する前の読みでも見つかるように) */
const ALSO = {
    text: 'text ぶん テキスト 文章', section: 'heading みだし 見出し しょう せつ', list: 'かじょうがき りすと リスト', num: 'ばんごう 番号', check: 'todo ちぇっく', callout: 'ちゅうい 補足 メモ',
    code: 'こーど こまんど', table: 'table ひょう 表 てーぶる', diagram: 'figure ず 構成図 つながり', step: 'procedure てじゅん ステップ', chart: 'ぐらふ 棒 折れ線', stats: 'すうじ 数値', flow: 'ながれ',
    swimlane: 'ぎょうむ 担当', 'seq-diagram': 'しーけんす シーケンス', 'er-diagram': 'ER テーブル定義', timeline: 'ねんぴょう よてい スケジュール', layers: 'そう 階層', image: 'がぞう 写真', columns: 'だんぐみ 列',
    card: 'かーど', compare: 'ひかく', tabs: 'たぶ', more: 'おりたたみ 詳細', group: 'まとめ', vars: 'へんすう 変数', glossary: 'ようご', keypoints: 'ようてん', toc: 'もくじ', 'revision-history': 'かいてい', markdown: 'まーくだうん',
    quote: 'いんよう 引用 言葉', math: 'すうしき 式 tex latex', calc: 'しさん 計算 シミュレーション', tree: 'ふぉるだ ディレクトリ 階層 つりー', scene: 'うごく 動画 アニメーション 場面 えいぞう', tour: 'がめん 操作 案内 ガイド',
    pages: 'すらいど ページ送り', decision: 'けってい 決めたこと 理由', approval: 'しょうにん 印 署名 はんこ', attachment: 'てんぷ ファイル ふぁいる excel pdf',
};

/** 「よく使う」に出す数と、使った回数がまだないときの顔ぶれ。数回使われるまでは入れ替わらない */
const FAVORITES = 5;
const FAVORITE_START = { 'section-1': 3, list: 3, table: 3, diagram: 3, callout: 3 };

/** 表から写したセルの元の値。枠の文字には太字などの記号がないので、同じ文字を貼ったときはこちらを使う */
let copied = null;

/** 目次を隠したか・目次の幅。印 (チェックなど) と違い、どの文書でも同じにする */
const NAV_KEYS = ['jhdoc:nav-off', 'jhdoc:nav-width'];
const NAV_PREFS = 'jhdoc.nav';
function navPrefs() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(NAV_PREFS) || '{}'); } catch { /* 読めなければ既定 */ }
    return Object.fromEntries(NAV_KEYS.filter((k) => saved && typeof saved[k] === 'string').map((k) => [k, saved[k]]));
}
function setNavPref(key, value) {
    if (value !== null && !/^\d{1,4}$/.test(String(value))) return;
    const next = { ...navPrefs(), [key]: value === null ? undefined : String(value) };
    try { localStorage.setItem(NAV_PREFS, JSON.stringify(next)); } catch { /* 覚えられなくても動く */ }
}

/** 拡大率の段 */
const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const ZOOM_KEY = 'jhdoc.zoom';
/** 次の段。dir: 1 で拡大、-1 で縮小、0 で元の大きさ */
export function nextZoom(z, dir) {
    if (!dir) return 1;
    return (dir > 0 ? ZOOMS.find((x) => x > z + 0.001) : ZOOMS.findLast((x) => x < z - 0.001)) || z;
}

export class JhDocView extends BaseView {
    constructor(container, options = {}) {
        super(container);
        this.options = options;
        this.pane = options.pane || 'left';
        this.frame = null;
        this.result = null;
        this._seq = 0;
        this._reset();
        this._onMessage = this._onMessage.bind(this);
        this._onThemeChanged = () => this._relook();
        this._onSaved = (ev) => { if (this.file && ev.detail && ev.detail.path === this.file.path) this._checkExport(); };
    }

    /** 続けて書く操作の状態 (枠を読み直すたびに初めから) */
    _reset() {
        this._shown = null;         // 枠に出している HTML
        this._busy = false;         // 枠の中で書いている最中か
        this._reloadDue = false;    // 差し込んだだけでは動かない部品がある。書き終えたら読み直す
        this._done = [];            // 済んだ操作。次に差し込むときに枠へ返す
        this._touched = new Set();  // 枠の中で文字を直したブロック
    }

    render(content, file) {
        this.destroy();
        // 枠を作り直すので、前の枠に出していたものは引き継がない (差し込む相手がいない)
        this._reset();
        this.ready = false;
        this._lastHtml = null;
        this.file = file;
        // 文字は最初からクリックで直せる (Markdown 表示と同じ)。E で読むだけの表示に切り替える
        if (!file._jhdocState) file._jhdocState = { y: 0, slide: 0, edit: true, compare: false };
        this.state = file._jhdocState;
        this.container.innerHTML = '';
        this.root = document.createElement('div');
        this.root.className = 'jhdoc-view';
        this.container.appendChild(this.root);
        this._renderChrome();
        window.addEventListener('message', this._onMessage);
        window.addEventListener('editor:file-saved', this._onSaved);
        window.addEventListener('themeChanged', this._onThemeChanged);
        window.addEventListener('fontSettingsChanged', this._onThemeChanged);
        window.addEventListener('jhdoc:look', this._onThemeChanged);
        this._rebuild();
    }

    // -----------------------------------------------------------------
    // 画面
    // -----------------------------------------------------------------

    _button(label, icon, onClick, title) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'deck-view-btn';
        if (icon) b.append(iconEl(icon, { size: 12 }));
        if (label) b.append(document.createTextNode(label));
        if (title) b.title = title;
        b.onclick = onClick;
        return b;
    }

    _renderChrome() {
        const head = document.createElement('div');
        head.className = 'deck-view-head jhdoc-view-head';

        this.statusBtn = this._button('', null, () => this._toggleProblems(), t('Result of checking the document data. Click to list the errors and warnings.'));
        this.statusBtn.classList.add('jhdoc-view-status');

        const undoBtn = this._button('↶', null, () => this.undo(), t('Undo') + ' (Ctrl+Z)');
        const redoBtn = this._button('↷', null, () => this.redo(), t('Redo') + ' (Ctrl+Y)');
        undoBtn.classList.add('icon-only');
        redoBtn.classList.add('icon-only');

        this.editBtn = this._button(t('Edit'), 'pencil', () => this._setEdit(!this.state.edit),
            t('Click a text to change it. Enter to apply, Esc to cancel') + ' (E)');
        this.compareBtn = this._button(t('Changes'), 'compare', () => this._openChanges(),
            t('See what changed since the last commit (git HEAD)'));
        this.exportBtn = this._button(t('Export'), 'export', () => this._openExport(), t('Write an HTML or PDF file next to this document'));
        // 画面の色はエディタに合わせてある。書き出したときの色は、これで確かめる
        this.finalBtn = this._button('', 'eye', () => { setFinalLook(!finalLook()); window.dispatchEvent(new CustomEvent('jhdoc:look')); },
            t('Show the colors of the exported file (normally the colors follow the editor)'));
        this.finalBtn.classList.add('icon-only');
        const sourceBtn = this._button(t('Source'), 'file-code', () => this._showSource(), 'Ctrl+Shift+E');
        this.requestsBtn = this._button(t('Requests'), 'sparkles', () => this._openRequests(this.requestsPanel.hidden),
            t('Requests to AI left in this document (not shown in the output)'));

        this.aiBtn = this._button(t('Write with AI'), 'ai', () => this._askToWrite(),
            t('Save this document and hand it to the AI with what to write'));

        this.lookBtn = this._button(t('Look'), 'settings', () => this._openLook(this.lookPanel.hidden),
            t('Theme, style options, part defaults and custom parts'));

        // 状態 | 元に戻す | 直す・頼む・見る | 出す
        const sep = () => {
            const s = document.createElement('span');
            s.className = 'deck-view-sep';
            s.setAttribute('aria-hidden', 'true');
            return s;
        };
        this.zoomOutBtn = this._button('−', null, () => this._zoomTo(-1), `${t('Zoom out')} (Ctrl+-)`);
        this.zoomBtn = this._button('100%', null, () => this._zoomTo(0), `${t('Back to 100%')} (Ctrl+0)\n${t('Ctrl+wheel to zoom')}`);
        this.zoomInBtn = this._button('+', null, () => this._zoomTo(1), `${t('Zoom in')} (Ctrl++)`);
        this.zoomBtn.classList.add('jhdoc-view-zoom');
        for (const b of [this.zoomOutBtn, this.zoomInBtn]) { b.classList.add('icon-only'); b.setAttribute('aria-label', b === this.zoomInBtn ? t('Zoom in') : t('Zoom out')); }
        // 狭い画面で次の段へ送るとき、3 つが分かれないようにまとめる
        const zooms = document.createElement('span');
        zooms.className = 'jhdoc-view-zooms';
        zooms.append(sep(), this.zoomOutBtn, this.zoomBtn, this.zoomInBtn);
        head.append(this.statusBtn, sep(), undoBtn, redoBtn, sep(), this.editBtn, this.aiBtn, this.requestsBtn, this.lookBtn, this.compareBtn, sep(), this.finalBtn, this.exportBtn, sourceBtn,
            zooms);
        // 帯や枠の上でも、エディタの文字ではなく文書の大きさを変える
        this.root.addEventListener('wheel', (e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            e.stopPropagation();
            this._zoomWheel(e.deltaY);
        }, { passive: false });
        this.root.addEventListener('keydown', (e) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || !(/^[-=+0]$/.test(e.key) && !e.shiftKey || e.key === '+')) return;
            e.preventDefault();
            e.stopPropagation();
            this._zoomTo(e.key === '0' ? 0 : e.key === '-' ? -1 : 1);
        });

        this.banner = document.createElement('div');
        this.banner.className = 'jhdoc-view-banner';
        this.banner.hidden = true;

        const stage = document.createElement('div');
        stage.className = 'jhdoc-view-stage';
        this.frame = document.createElement('iframe');
        this.frame.className = 'jhdoc-view-frame';
        this.frame.title = t('JH Doc preview');
        this.frame.setAttribute('sandbox', 'allow-scripts');
        this.frame.jhShortcuts = () => this._finishTyping(); // 枠の中のショートカットを受ける (ui/FrameInput.js)
        // 別の資料や外のページへのリンク (ui/DocLinks.js)
        this.frame.jhLinks = () => ({ path: this.file && this.file.path, before: () => this._finishTyping() });
        this.placeholder = document.createElement('div');
        this.placeholder.className = 'jhdoc-view-placeholder';
        this.placeholder.textContent = t('Rendering…');
        stage.append(this.frame, this.placeholder);

        // 下 (または右) に開く枠。どれも境目をドラッグして大きさを変えられ、頼み・見た目・データは右にも置ける
        this.problems = this._dock('problems', 'jhdoc-view-errors', 160);
        this.requestsPanel = this._dock('requests', 'jhdoc-view-requests', 200);
        this.lookPanel = this._dock('look', 'jhdoc-view-look', 320);
        this.dataPanel = this._dock('data', 'jhdoc-view-data', 260);

        const main = document.createElement('div');
        main.className = 'jhdoc-view-main';
        this.column = document.createElement('div');
        this.column.className = 'jhdoc-view-column';
        this.column.append(stage);
        this.side = document.createElement('div');
        this.side.className = 'jhdoc-view-side';
        main.append(this.column, this.side);
        this.root.append(head, this.banner, main);
        this._placeDocks();
        this._syncButtons();
        this._checkExport();
        this._applyZoom();
    }

    // -----------------------------------------------------------------
    // 拡大・縮小 (画面だけ。書き出す HTML・PDF は変わらない)
    // -----------------------------------------------------------------

    get _slides() {
        const doc = this.result && this.result.doc;
        return doc ? doc.type === 'slides' : this.kind === 'slides';
    }

    /** 文書の拡大率は次に開く文書でも使う。スライドは窓に合わせるのがふつうなので、開いている間だけ */
    _zoom() {
        if (this._slides) return this.state.zoom || 1;
        let z = 1;
        try { z = Number(localStorage.getItem(ZOOM_KEY)) || 1; } catch { /* 読めなければ 100% */ }
        return Math.min(ZOOMS[ZOOMS.length - 1], Math.max(ZOOMS[0], z));
    }

    _zoomTo(dir) {
        const z = nextZoom(this._zoom(), dir);
        if (this._slides) this.state.zoom = z;
        else try { localStorage.setItem(ZOOM_KEY, String(z)); } catch { /* 覚えられない */ }
        this._applyZoom();
    }

    /** ホイールは 1 目盛りで 1 段。タッチパッドの細かい動きは、たまってから 1 段動かす */
    _zoomWheel(dy) {
        if (!Number.isFinite(dy) || !dy) return;
        const now = Date.now();
        if (now - (this._wheelAt || 0) > 400 || Math.sign(dy) !== Math.sign(this._wheelSum || dy)) this._wheelSum = 0;
        this._wheelAt = now;
        this._wheelSum = (this._wheelSum || 0) + dy;
        if (Math.abs(this._wheelSum) < 50) return;
        this._wheelSum = 0;
        this._zoomTo(dy < 0 ? 1 : -1);
    }

    /**
     * 文書: 枠を 1/z の大きさにして z 倍で見せる。中では窓が狭くなったのと同じなので、行は折り返し、横にはみ出さない。
     * スライド: 枠の大きさに合わせて描かれるので、枠そのものを z 倍にして、はみ出した分は動かして見る
     */
    _applyZoom() {
        const stage = this.frame && this.frame.parentElement;
        if (!stage || !this.zoomBtn) return;
        const z = this._zoom();
        const s = this.frame.style;
        const pct = (v) => `${Math.round(v * 1e4) / 100}%`;
        stage.classList.toggle('is-scroll', this._slides && z > 1);
        this.frame.classList.toggle('is-zoomed', z !== 1);
        Object.assign(s, { width: '', height: '', transform: '', left: '', top: '' });
        if (z !== 1 && this._slides) {
            Object.assign(s, { width: pct(z), height: pct(z) });
            if (z < 1) Object.assign(s, { left: pct((1 - z) / 2), top: pct((1 - z) / 2) });
        } else if (z !== 1) Object.assign(s, { width: pct(1 / z), height: pct(1 / z), transform: `scale(${z})` });
        this.zoomBtn.textContent = `${Math.round(z * 100)}%`;
        this.zoomOutBtn.disabled = z <= ZOOMS[0];
        this.zoomInBtn.disabled = z >= ZOOMS[ZOOMS.length - 1];
    }

    // -----------------------------------------------------------------
    // 枠 (下か右に置く。大きさと置き場所は覚えておく)
    // -----------------------------------------------------------------

    static _dockState() {
        try { return JSON.parse(localStorage.getItem('jhdoc.docks') || '{}') || {}; } catch { return {}; }
    }

    static _saveDock(name, patch) {
        const all = JhDocView._dockState();
        all[name] = { ...(all[name] || {}), ...patch };
        try { localStorage.setItem('jhdoc.docks', JSON.stringify(all)); } catch { /* 覚えられなくても動く */ }
    }

    /** 枠を作る。中身は this._body(枠) に入れる */
    _dock(name, cls, height) {
        const el = document.createElement('div');
        el.className = `jhdoc-view-problems jhdoc-dock ${cls}`;
        el.hidden = true;
        el.dataset.dock = name;
        el._defaultH = height;
        const grip = document.createElement('div');
        grip.className = 'jhdoc-dock-grip';
        grip.title = t('Drag to resize');
        grip.addEventListener('mousedown', (e) => this._resizeDock(e, el));
        const body = document.createElement('div');
        body.className = 'jhdoc-dock-body';
        el.append(grip, body);
        el._body = body;
        return el;
    }

    _body(panel) { return panel._body || panel; }

    /** 枠を覚えている置き場所 (下・右) と大きさで並べる */
    _placeDocks() {
        const state = JhDocView._dockState();
        for (const el of [this.problems, this.requestsPanel, this.lookPanel, this.dataPanel]) {
            if (!el) continue;
            const s = state[el.dataset.dock] || {};
            const right = s.side === 'right' && el !== this.problems;
            el.classList.toggle('is-side', right);
            el.style.height = right ? '' : `${s.h || el._defaultH}px`;
            el.style.width = right ? `${s.w || 380}px` : '';
            (right ? this.side : this.column).append(el);
        }
        this._syncSide();
    }

    /** 右の欄は、開いている枠があるときだけ出す */
    _syncSide() {
        if (this.side) this.side.hidden = ![...this.side.children].some((c) => !c.hidden);
    }

    _setDockSide(panel, side) {
        JhDocView._saveDock(panel.dataset.dock, { side });
        this._placeDocks();
        // 見出しの「右へ / 下へ」のボタンを描き直す
        if (panel === this.requestsPanel) this._renderRequests();
        else if (panel === this.lookPanel) this._renderLook();
        else if (panel === this.dataPanel) this._renderData();
    }

    /** 境目のドラッグで大きさを変える (下の枠は高さ、右の枠は幅) */
    _resizeDock(e, el) {
        if (e.button !== 0) return;
        e.preventDefault();
        const right = el.classList.contains('is-side');
        const start = right ? e.clientX : e.clientY;
        const size0 = right ? el.offsetWidth : el.offsetHeight;
        const box = right ? this.root.clientWidth : this.column.clientHeight;
        if (this.frame) this.frame.style.pointerEvents = 'none';   // iframe にマウスを取られないように
        document.body.classList.add(right ? 'jhdoc-resizing-x' : 'jhdoc-resizing-y');
        const move = (ev) => {
            const d = start - (right ? ev.clientX : ev.clientY);
            const v = Math.max(right ? 240 : 80, Math.min(box - (right ? 240 : 120), size0 + d));
            if (right) el.style.width = `${v}px`; else el.style.height = `${v}px`;
        };
        const up = () => {
            window.removeEventListener('mousemove', move, true);
            window.removeEventListener('mouseup', up, true);
            if (this.frame) this.frame.style.pointerEvents = '';
            document.body.classList.remove('jhdoc-resizing-x', 'jhdoc-resizing-y');
            JhDocView._saveDock(el.dataset.dock, right ? { w: el.offsetWidth } : { h: el.offsetHeight });
        };
        window.addEventListener('mousemove', move, true);
        window.addEventListener('mouseup', up, true);
    }

    /** 枠の見出し: 題・(右/下に置く)・閉じる */
    _dockHead(panel, title, onClose, { movable = true } = {}) {
        const head = document.createElement('div');
        head.className = 'jhdoc-problems-head';
        const label = document.createElement('span');
        label.className = 'jhdoc-dock-title';
        label.textContent = title;
        const tools = document.createElement('span');
        tools.className = 'jhdoc-dock-tools';
        if (movable) {
            const right = panel.classList.contains('is-side');
            const mv = this._button('', right ? 'layout-rows' : 'layout-columns', () => this._setDockSide(panel, right ? 'bottom' : 'right'),
                right ? t('Move to the bottom') : t('Move to the right'));
            mv.classList.add('icon-only');
            tools.append(mv);
        }
        const close = this._button('', 'close', onClose, t('Close'));
        close.classList.add('icon-only');
        tools.append(close);
        head.append(label, tools);
        return head;
    }

    _syncButtons() {
        if (this.editBtn) this.editBtn.classList.toggle('active', !!this.state.edit);
        if (this.compareBtn) this.compareBtn.classList.toggle('active', !!this.state.compare);
        this._syncLook();
    }

    // -----------------------------------------------------------------
    // 描画
    // -----------------------------------------------------------------

    /** 今のバッファで描き直す (古い結果が後から届いても捨てる) */
    async _rebuild() {
        const seq = ++this._seq;
        const file = this.file;
        const src = file.content || '';
        let previous = null;
        if (this.state.compare) {
            previous = await this._previous();
            if (seq !== this._seq) return;
        }
        let r;
        try {
            r = await buildDoc(src, file.path || file.name || null, { previous, allParts: true });
        } catch (err) {
            console.error('JhDocView: render failed', err);
            r = { doc: null, html: null, errors: [{ code: 'engine', message: String((err && err.message) || err) }], warnings: [], diff: null };
        }
        if (seq !== this._seq || !this.frame) return;
        this.result = { ...r, src };
        this._drawn = seq;
        this._syncLook();
        this._applyZoom();
        this._showResult();
    }

    async _previous() {
        const file = this.file;
        if (!file.path) return null;
        if (file._jhdocHead === undefined) file._jhdocHead = await headVersion(file.path);
        if (file._jhdocHead == null && window.showToast && !this._warnedNoHead) {
            this._warnedNoHead = true;
            window.showToast(t('No earlier version in git (the file is not committed yet).'));
        }
        return file._jhdocHead;
    }

    /** 誤り・注意の一覧に出す注意 (頼みは「頼み」の一覧に出すので除く) */
    _warnings() {
        return ((this.result && this.result.warnings) || []).filter((w) => w.code !== 'request');
    }

    _showResult() {
        const r = this.result;
        const nErr = r.errors.length, nWarn = this._warnings().length;
        this.statusBtn.replaceChildren(
            iconEl(nErr ? 'error' : nWarn ? 'warning' : 'check', { size: 12 }),
            document.createTextNode(nErr ? t('{n} error(s)', { n: nErr }) + (nWarn ? ' / ' + t('{n} warning(s)', { n: nWarn }) : '')
                : nWarn ? t('{n} warning(s)', { n: nWarn }) : t('No errors')),
        );
        this.statusBtn.classList.toggle('has-errors', nErr > 0);
        this.statusBtn.classList.toggle('has-warnings', !nErr && nWarn > 0);
        if (r.html) {
            this.banner.hidden = true;
            this.placeholder.hidden = true;
            this._lastHtml = r.html;
            if (!this._patch(r.html)) this._load(r.html);
        } else {
            this._flush();
            // 誤りがある間は、前に描けた内容を残す (打っている途中で画面が消えないように)
            this.banner.hidden = false;
            this.banner.textContent = this._lastHtml
                ? t('The document has errors. Showing the last version that rendered.')
                : t('The document has errors, so it cannot be shown yet.');
            if (!this._lastHtml) { this.placeholder.hidden = false; this.placeholder.textContent = t('Fix the errors below to see the document.'); }
            if (nErr) this._openProblems(true);
        }
        this._renderProblems();
        this._renderRequests();
        if (!this.lookPanel.hidden) this._renderLook();
        if (!this.dataPanel.hidden) this._renderData();
    }

    /**
     * 変わったブロックだけを枠に差し込む。読み直しが要るとき (テーマ・スライド・比較の表示など) は false。
     * 書いている最中は、動かすのに読み直しが要る部品が入っても差し込んでおき、書き終えてから読み直す
     */
    _patch(html) {
        if (!this.ready || !this._shown || this.state.compare || this._comparing) return false;
        const patch = patchOf(this._shown, html, this._touched);
        if (!patch || (patch.live && !this._busy)) return false;
        this._reloadDue = this._reloadDue || patch.live;
        this._shown = html;
        this._flush(patch);
        this._postRequests();
        if (this._pendingHighlight) { this._post({ type: 'highlight', id: this._pendingHighlight }); this._pendingHighlight = null; }
        return true;
    }

    /** 済んだ操作を枠に返す。枠は、待っていた行を片付けて次へ進む */
    _flush(patch = null) {
        if (!patch && !this._done.length) return;
        this._post({ type: 'patch', patch, done: this._done });
        this._done = [];
        this._touched.clear();
    }

    _load(html) {
        if (!this.frame) return;
        this.ready = false;
        this._reset();
        this._shown = html;
        this._comparing = !!this.state.compare;
        const slides = this.result && this.result.doc && this.result.doc.type === 'slides';
        this._look = lookCss(this.result && this.result.doc);
        this.frame.srcdoc = withFrameKeys(withBridge(withLook(html, this._look), {
            slide: slides ? this.state.slide || 0 : null,
            store: { ...readMarks(this.file.path), ...navPrefs() },
        }), { shortcuts: true });
    }

    /** エディタのテーマ・文字が変わった。書きかけを入れ終えてから、新しい色で読み直す */
    async _relook() {
        this._syncLook();
        if (!this._lastHtml || lookCss(this.result && this.result.doc) === this._look) return;
        await this._finishTyping();
        if (this._lastHtml && this.frame) this._load(this._lastHtml);
    }

    _syncLook() {
        if (!this.finalBtn) return;
        const doc = this.result && this.result.doc;
        // テーマを選んだ文書は、いつも書き出しと同じ色で見えている
        this.finalBtn.hidden = !!doc && !followsEditor(doc);
        this.finalBtn.classList.toggle('active', finalLook());
        this.finalBtn.setAttribute('aria-pressed', String(finalLook()));
    }

    // -----------------------------------------------------------------
    // 誤り・注意の一覧
    // -----------------------------------------------------------------

    _toggleProblems() { this._openProblems(this.problems.hidden); }

    _openProblems(on) {
        this.problems.hidden = !on;
        this._syncSide();
        this._renderProblems();
    }

    _renderProblems() {
        if (!this.problems || this.problems.hidden || !this.result) return;
        const { errors, src } = this.result;
        const warnings = this._warnings();
        const ranges = blockRanges(src);
        const rows = [];
        const add = (p, severity) => {
            const li = document.createElement('li');
            li.className = `jhdoc-problem is-${severity}`;
            const r = problemRange(src, p, ranges);
            const line = src.slice(0, r.from).split('\n').length;
            const where = document.createElement('span');
            where.className = 'jhdoc-problem-where';
            where.textContent = p.id ? `${p.id} · ${t('line {n}', { n: line })}` : t('line {n}', { n: line });
            const msg = document.createElement('span');
            msg.className = 'jhdoc-problem-msg';
            msg.textContent = p.message || '';
            li.append(iconEl(severity === 'error' ? 'error' : 'warning', { size: 12 }), msg, where);
            li.title = t('Go to the line in the source');
            li.onclick = () => this._showSource({ line });
            rows.push(li);
        };
        errors.forEach((p) => add(p, 'error'));
        warnings.forEach((p) => add(p, 'warning'));
        const head = this._dockHead(this.problems, t('Errors and warnings'), () => this._openProblems(false), { movable: false });
        const list = document.createElement('ul');
        if (!rows.length) {
            const none = document.createElement('li');
            none.className = 'jhdoc-problems-none';
            none.textContent = t('There are no errors or warnings.');
            rows.push(none);
        }
        list.append(...rows);
        this._body(this.problems).replaceChildren(head, list);
    }

    // -----------------------------------------------------------------
    // プレビュー (iframe) とのやり取り
    // -----------------------------------------------------------------

    _post(msg) {
        if (!this.frame || !this.frame.contentWindow) return;
        this.frame.contentWindow.postMessage({ ...msg, [BRIDGE_TAG]: 1 }, '*');
    }

    _onMessage(ev) {
        if (!this.frame || ev.source !== this.frame.contentWindow) return;
        const d = ev.data;
        if (!d) return;
        // スライドのエンジン (jh-presentation 由来) からの知らせ
        if (d.jhdeck) {
            if (d.type === 'state' && typeof d.index === 'number' && this.ready) this.state.slide = d.index;
            else if (d.type === 'save') this._save();
            else if (d.type === 'undo') this.undo();
            else if (d.type === 'redo') this.redo();
            return;
        }
        if (!d[BRIDGE_TAG]) return;
        switch (d.type) {
            case 'ready':
                this.ready = true;
                this.kind = d.kind;
                if (d.kind === 'slides') {
                    // 開く位置は #番号 で渡してある。ここではエンジンにエディタの中だと知らせる (Ctrl+S などを受け取るため)
                    this.frame.contentWindow.postMessage({ jhdeck: 1, type: 'goto', index: this.state.slide || 0, step: Infinity }, '*');
                } else {
                    this._post({ type: 'scroll-to', y: this.state.y || 0 });
                }
                if (this.state.edit) this._post({ type: 'edit', on: true });
                if (this.state.compare && this.result && this.result.diff) this._post({ type: 'show-changes' });
                this._post({
                    type: 'labels', up: t('Move up'), down: t('Move down'), add: t('Add a block after this'), request: t('Ask AI to change this block'), delete: t('Delete this block'),
                    flip: t('Switch between vertical and horizontal'), 'flip.s': t('Vertical / horizontal'), 'row-add': t('Add a row below'), 'row-del': t('Delete this row'), 'col-add': t('Add a column to the right'), 'col-del': t('Delete this column'),
                    'cell-left': t('Join with the cell on the left'), 'cell-up': t('Join with the cell above'), 'cell-split': t('Split this cell'),
                    'row-add.s': t('Row+'), 'row-del.s': t('Row−'), 'col-add.s': t('Col+'), 'col-del.s': t('Col−'),
                    'cover-add': t('Add this to the cover'),
                    'rev.add': t('+ Add a revision'), 'rev.title': t('Raise the version by one and write what changed'),
                    'st.title': t('Document status'), 'st.add': t('+ Status'), 'st.draft': t('Draft (with a watermark in print)'), 'st.review': t('In review (with a watermark in print)'), 'st.none': t('No mark'),
                data: t('Edit the data of this figure in a table'), 'data.s': t('Data'),
                dataParts: this._dataParts(),
                    items: this._itemShapes(),
                    grip: t('Drag to move this block. Click for the menu.'), igrip: t('Drag to move within this part. Click for more.'),
                    'item-add': t('Add an item below'), 'item-del': t('Delete this item'), flag: t('Turn on / off'),
                    'flag.required': t('Required'), 'flag.accent': t('Accent'),
                    ask: t('Ask AI about the selected words'), 'ask.s': t('Ask AI about this'),
                    'req.open': t('Requests to AI (edit / done / delete)'), 'req.edit': t('Edit'), 'req.done': t('Done'), 'req.del': t('Delete'),
                    'req.nav': t('{n} request(s) to AI', { n: '{n}' }),
                    'm.ask-words': t('Ask AI about the selected words'), 'm.copy': t('Copy'), 'm.edit-text': t('Edit this text'), 'm.edit-mode': t('Turn on text editing'),
                    'm.edit-label': t('Edit this label'), 'm.data': t('Edit the data in a table'), 'm.item-up': t('Move the item up'), 'm.item-down': t('Move the item down'),
                    'm.item-add': t('Add an item below'), 'm.item-del': t('Delete the item'), 'm.toggle': t('on / off'), 'm.ask-block': t('Ask AI about this block'),
                    'm.duplicate': t('Duplicate the block'), 'm.copy-block': t('Copy the block'), 'm.paste-block': t('Paste a block below'), 'm.source': t('Show in the source'),
                    'meta.subtitle': t('+ Subtitle'), 'meta.docNo': t('+ Document number'), 'meta.date': t('+ Cover date'), 'meta.author': t('+ Cover author'),
                });
                this._post({ type: 'labels', palette: this._palette(), cats: this._paletteCats(), ...this._writeLabels() });
                this._postRequests();
                this._beginBlank();
                if (this._focusAfter) { this._post({ type: 'patch', patch: null, done: [{ key: '', ok: true, focus: this._focusAfter }] }); this._focusAfter = null; }
                if (this._pendingHighlight) { this._post({ type: 'highlight', id: this._pendingHighlight }); this._pendingHighlight = null; }
                break;
            case 'scroll':
                this.state.y = d.y || 0;
                break;
            case 'slide':
                this.state.slide = d.index || 0;
                break;
            case 'edit-start':
                if (d.doc) this._docEditStart(d.doc);
                else this._editStart(d.id, d.field, this._alias(d.id, d.field));
                break;
            case 'edit-commit': {
                const alias = d.doc ? null : this._alias(d.id, d.field);
                this._touched.add(d.doc ? '' : d.id);
                if (alias) this._touched.add(alias.id);
                this._queue(d.key, () => (d.doc ? this._docEditCommit(d.doc, d.value) : this._editCommit(d.id, d.field, d.value, alias)));
                break;
            }
            case 'write': case 'join': case 'indent': case 'turn': case 'paste': case 'cells': case 'remove':
                this._queue(d.key, (doc) => this._write(doc, d));
                break;
            case 'tour-spot':
                if (Array.isArray(d.at) && d.at.length === 4 && d.at.every(Number.isFinite)) this._queue(null, () => this._applyOps([{ op: 'set', id: d.id, field: `steps.${Number(d.index)}.at`, value: d.at }]));
                break;
            case 'cells-copy': {
                const doc = this.result && this.result.doc;
                const values = doc && Array.isArray(d.size) && typeof d.text === 'string' ? cellsAt(doc, d.id, d.field, d.size) : null;
                copied = values && { text: d.text.replace(/\n+$/, ''), values };
                break;
            }
            case 'revision':
                this._queue(d.key, (doc) => this._addRevision(doc));
                break;
            case 'part-used':
                this._partUsed(d.id);
                break;
            case 'figure-preview':
                this._figurePreview(d.text);
                break;
            case 'starter':
                this._startFrom(d.id);
                break;
            case 'ask-write':
                this._askToWrite();
                break;
            case 'busy':
                this._busy = !!d.on;
                break;
            case 'idle':
                if (this._reloadDue && this._lastHtml && !this._busy) this._load(this._lastHtml);
                break;
            case 'reveal':
                this._showSource({ id: d.id });
                break;
            case 'finished':
                if (this._typed) { this._typed(); this._typed = null; }
                break;
            case 'zoom':
                if (typeof d.by === 'number') this._zoomWheel(d.by);
                else this._zoomTo(Math.sign(Number(d.to) || 0));
                break;
            case 'key':
                this._onFrameKey(d);
                break;
            case 'block-action':
                if (/^(row|col|cell)-(add|del|left|up|split)$/.test(d.action)) this._queue(d.key, () => this._tableAction(d.id, d.action, d.cell, !!d.blank));
                else if (d.action === 'turn') this._queue(d.key, (doc) => this._write(doc, { type: 'turn', id: d.id, kind: d.kind, depth: d.depth }));
                else if (d.action === 'move-to') this._moveTo(d.id, d.target, d.pos);
                else this._blockAction(d.id, d.action);
                break;
            case 'item-action':
                this._itemAction(d);
                break;
            case 'ask-ai':
                this._askAi(d.id, d.field, d.quote, d.about);
                break;
            case 'request-act':
                this._requestAct(d.id, d.action);
                break;
            case 'figure-edit':
                this._figureEdit(d);
                break;
            case 'figure-commit':
                this._figureCommit(d);
                break;
            case 'doc-status':
                if ([null, 'draft', 'review'].includes(d.value)) this._queue(null, () => this._applyOps([{ op: 'set-doc', path: 'meta.status', value: d.value }]));
                break;
            case 'store':
                if (NAV_KEYS.includes(d.key)) setNavPref(d.key, d.value);
                else writeMark(this.file.path, d.key, d.value);
                break;
            case 'copy-text':
                if (typeof d.text === 'string') {
                    copyToClipboard(d.text).catch(() => { if (window.showToast) window.showToast(t('Could not copy to the clipboard.')); });
                }
                break;
            default:
                break;
        }
    }

    /** 書きかけの行を原文に入れ終える (タブを閉じる・移るキーの前に呼ぶ) */
    async _finishTyping() {
        if (!this.ready) return;
        await new Promise((done) => {
            const timer = setTimeout(done, 400);
            this._typed = () => { clearTimeout(timer); done(); };
            this._post({ type: 'finish' });
        });
        await this._writing;
    }

    _onFrameKey(d) {
        const k = String(d.key || '').toLowerCase();
        if (d.ctrl && d.shift && k === 'e') this._showSource();
        // 書いた行を原文に入れ終えてから
        else if (d.ctrl && k === 's') this._queue(null, () => this._save());
        else if (d.ctrl && k === 'z') this._queue(null, () => (d.shift ? this.redo() : this.undo()));
        else if (d.ctrl && k === 'y') this._queue(null, () => this.redo());
        else if (!d.ctrl && k === 'e') this._setEdit(!this.state.edit);
    }

    // -----------------------------------------------------------------
    // 続けて書く (枠の中は utils/JhDocWriter.frame.js、JH Doc の形にするのは utils/JhDocWrite.js)
    // -----------------------------------------------------------------

    /**
     * 枠からの書き換えを、届いた順に 1 つずつ当てる。fn には、その時点の原文を読んだ文書を渡す
     * (前の行を当てたあとの形。描き直しはまだ済んでいないことがある)。
     * key があれば、描き直したものと一緒に結果を枠へ返す。返すまで、枠は次の操作の場所を決められない
     */
    _queue(key, fn) {
        const run = async () => {
            if (!this.frame) return;
            const before = this.file.content, seq = this._seq;
            let r = null;
            try {
                const { engine } = await loadEngine();
                const doc = engine.parseSource(this.file.content || '');
                if (this.result) this.result = { ...this.result, doc };
                r = await fn(doc);
            } catch (err) { console.error('JhDocView: write failed', err); }
            if (!key || !this.frame) return;
            const ok = this.file.content !== before;
            this._done.push({ key, ok: ok || !!(r && r.ok), ...(r || {}) });
            // 描き直しの途中なら、その中で返る。まだ・もう済んだなら、返すために描き直す
            if (this._seq === seq || this._drawn === this._seq) this._rebuild();
        };
        this._writing = (this._writing || Promise.resolve()).then(run, run);
        return this._writing;
    }

    /** 書いた行・つなぐ・段・種類の変更・貼り付けを、原文に当てる。@returns 次の行の場所と、直し始める欄 */
    async _write(doc, d) {
        const { catalog: builtin } = await loadEngine();
        const catalog = (this.result && this.result.catalog) || builtin;
        const slots = blockSlots(catalog);
        const place = this._resolvePlace(d.place);
        let r = null;
        if (d.type === 'join') r = joinOps(doc, d.to, String(d.value || ''), d.from || null);
        else if (d.type === 'indent') r = indentOps(doc, d.id, d.field, d.dir);
        else if (d.type === 'paste') r = pasteOps(doc, slots, place, d.text);
        else if (d.type === 'remove') r = findBlock(doc, d.id) ? { ops: [{ op: 'delete', id: d.id }] } : null;
        else if (d.type === 'cells' && d.clear) r = eraseOps(doc, d.id, d.field, d.size);
        else if (d.type === 'cells') {
            const same = copied && copied.text === String(d.text).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
            r = cellsOps(doc, d.id, d.field, d.text, { size: d.range ? d.size : null, values: same ? copied.values : null });
        }
        else if (d.type === 'turn') {
            const ops = turnOps(doc, slots, d.id, d.kind, d.depth);
            r = ops ? { ops } : null;
            if (!ops && window.showToast) window.showToast(t('This block cannot be changed to that.'));
        } else {
            const made = d.part ? await this._newBlock(d.part, doc, catalog, d.data ? await (await fetch(d.data)).blob() : null) : { block: null };
            if (!made) return { ok: true }; // ファイルを選ぶのをやめた
            const block = made.block;
            r = writeOps(doc, slots, { place, kind: d.kind, value: d.value, depth: d.depth, indent: d.indent, lang: d.lang, block });
            if (d.replace && r && findBlock(doc, d.replace)) {
                // 同じ場所のブロックどうしの入れ替えは、id を保つ (ほかの所からの参照が切れないように)
                const one = r.ops.length === 1 && r.ops[0].op === 'insert' && r.ops[0].block.part !== 'section' ? r.ops[0].block : null;
                if (one) {
                    const old = one.id, rename = (v) => JSON.parse(JSON.stringify(v || null).split(`"${old}"`).join(`"${d.replace}"`));
                    r = { ...r, ops: [{ op: 'replace', id: d.replace, block: { ...one, id: d.replace } }], id: d.replace, next: rename(r.next), after: rename(r.after), focus: rename(r.focus) };
                } else r.ops.push({ op: 'delete', id: d.replace });
            }
            if (r && made.ops) r = { ...r, ops: [...made.ops, ...r.ops] };
            if (d.part && r) this._pendingHighlight = r.id;
        }
        if (!r) return d.type === 'join' || d.type === 'indent' ? { ok: true } : null;
        if (r.ops.length && !await this._applyOps(r.ops)) { this._pendingHighlight = null; return null; }
        const out = { ok: true, id: r.id, next: r.next, after: r.after, focus: r.focus || null, range: r.range || null, ...(d.type === 'paste' ? { open: r.after } : {}) };
        if (d.key) (this._places = this._places || new Map()).set(d.key, out);
        return out;
    }

    /** 前の行 (まだ枠に id が返っていない) を指す場所を、本当の場所にする */
    _resolvePlace(place) {
        const ref = place && place.ref && this._places && this._places.get(place.ref);
        if (!place || !place.ref) return place || {};
        return (ref && (place.mode === 'next' ? ref.next : ref.after)) || {};
    }

    /** 図を文字で書いている間の見本 */
    async _figurePreview(text) {
        const n = this._figSeq = (this._figSeq || 0) + 1;
        const fig = parseFigure(text);
        let html = '';
        if (fig) {
            const { stringify } = await import('yaml');
            const cur = (this.result && this.result.doc) || {};
            const r = await buildDoc(stringify({ jhdoc: 1, type: 'document', catalog: 1, meta: { title: '-' }, theme: cur.theme || { base: 'default' }, body: [{ id: 'preview', part: 'diagram', ...fig }] }), this.file.path || null);
            if (r.html) {
                const el = new DOMParser().parseFromString(r.html, 'text/html').querySelector('[data-jh-id="preview"]');
                // 見本の中は直せない
                html = el ? el.outerHTML.replace(/ data-jh-(?:id|part|field)="[^"]*"/g, '') : '';
            }
        }
        if (n === this._figSeq) this._post({ type: 'preview', html });
    }

    /** / と Ctrl+Space の一覧。使いどころでまとめる。kind はその場で書ける種類、part は見本を入れる部品 */
    _palette() {
        const doc = this.result && this.result.doc, catalog = this.result && this.result.catalog;
        if (!doc || !catalog || doc.type !== 'document') return '[]';
        const groups = [
            [t('Text and headings'), [
                { kind: 'text', icon: 'file-text', name: t('Paragraph') },
                { kind: 'section', depth: 1, icon: 'flag', name: t('Chapter'), use: t('The content below goes into it'), mark: '#' },
                { kind: 'section', depth: 2, icon: 'tag', name: t('Subsection'), use: t('A heading inside a chapter'), mark: '##' },
                { kind: 'list', icon: 'list', name: t('Bulleted list'), mark: '-' }, { kind: 'num', icon: 'list', name: t('Numbered list'), mark: '1.' },
                { kind: 'check', icon: 'check-circle', name: t('Checklist'), mark: '[]' }, { kind: 'callout', icon: 'warning', name: t('Caution'), use: t('What must not be missed'), mark: '>' },
                { kind: 'code', icon: 'command', name: t('Code or command'), mark: '```' }, ['quote', 'quote', t('Quotation')], ['math', 'sigma', t('Formula')],
            ]],
            [t('Numbers and tables'), [{ kind: 'table', icon: 'file-table', name: t('Table') }, ['chart', 'layout-columns', t('Chart')], ['stats', 'coin', t('Big numbers')], ['calc', 'sliders', t('Try with your numbers')], ['glossary', 'search', t('Glossary')]]],
            [t('Flows and figures'), [
                { kind: 'diagram', icon: 'branch', name: t('Figure'), use: t('Write it as: A -> B: label') }, ['flow', 'play', t('Flow in a row')], ['swimlane', 'layout-rows', t('Work flow by role')],
                ['seq-diagram', 'swap', t('Sequence')], ['er-diagram', 'link', t('Table relations')], ['timeline', 'clock', t('Timeline')], ['layers', 'layers', t('Layers')], ['tree', 'folder', t('Folder tree')], ['scene', 'play', t('Moving scenes')], ['tour', 'pin', t('Screen guide')], ['image', 'file-plus', t('Image')],
            ]],
            [t('Side by side'), [['columns', 'layout-columns', t('Columns')], ['card', 'copy', t('Card')], ['compare', 'swap', t('Before and after')], ['tabs', 'layout-rows', t('Tabs')], ['pages', 'play', t('Slides in the page')], ['more', 'plus', t('Collapsible')], ['group', 'copy', t('Group')]]],
            [t('Work'), [{ kind: 'step', icon: 'tool', name: t('Procedure steps'), use: t('One action per step') }, ['vars', 'pencil', t('Values to fill in')], ['decision', 'check', t('Decision')], ['approval', 'pencil', t('Approval boxes')]]],
            [t('Contents and key points'), [['toc', 'scroll', t('Contents')], ['keypoints', 'lightbulb', t('Key points')], ['revision-history', 'commit', t('Revision history')]]],
            [t('Other'), [['attachment', 'paperclip', t('Attached file')], ['markdown', 'file-code', 'Markdown'], ['html', 'file-globe', 'HTML']]],
        ];
        const rules = (catalog.types && catalog.types.document) || {};
        const usable = (p) => p && !(rules.forbid || []).includes(p.name) && !p.topOnly && !p.parents && true;
        const useOf = (p) => String((p.guide && p.guide.use) || '').split('。')[0];
        const out = [];
        for (const [group, items] of groups) {
            for (const it of items) {
                if (!Array.isArray(it)) { out.push({ group, ...it }); continue; }
                const p = catalog.parts.get(it[0]);
                if (usable(p)) out.push({ group, part: it[0], icon: it[1], name: it[2], use: useOf(p) === it[2] ? '' : useOf(p) });
            }
        }
        // ここに並べていない部品 (足した部品・自作部品) も選べるようにする
        const known = new Set([...out.map((x) => x.part), 'section', 'text', 'list', 'checklist', 'callout', 'code', 'table', 'diagram', 'procedure', 'placeholder']);
        for (const p of catalog.parts.values()) {
            if (known.has(p.name) || !usable(p)) continue;
            out.push({ group: p.custom ? t('Custom parts') : t('Other'), part: p.name, icon: 'bolt', name: p.custom ? p.label || p.name : p.name, use: useOf(p) });
        }
        const used = JhDocView._partUse(), score = (c) => (used[c.id] || 0) + (FAVORITE_START[c.id] || 0);
        for (const c of out) c.id = c.part || (c.depth ? `${c.kind}-${c.depth}` : c.kind);
        // 並びは一覧と同じにする (使うたびに順番が変わると、手が覚えられない)
        const fav = new Set([...out].sort((a, b) => score(b) - score(a)).slice(0, FAVORITES));
        return JSON.stringify(out.map((c) => ({ ...c, fav: fav.has(c), also: ALSO[c.part || c.kind] || '' })));
    }

    /** 一覧の左に並べる種類。key は、打つとその種類が開く文字 (also はその読み) */
    _paletteCats() {
        return JSON.stringify([
            { fav: true, name: t('Often used'), icon: 'clock' },
            { name: t('Text and headings'), key: t('text'), also: 'text ぶん', icon: 'file-text' },
            { name: t('Numbers and tables'), key: t('table'), also: 'table ひょう', icon: 'file-table' },
            { name: t('Flows and figures'), key: t('figure'), also: 'figure ず', icon: 'branch' },
            { name: t('Side by side'), key: t('side'), also: 'side はいち ならべる', icon: 'layout-columns' },
            { name: t('Work'), key: t('work'), also: 'work てじゅん さぎょう', icon: 'tool' },
            { name: t('Contents and key points'), key: t('contents'), also: 'contents もくじ', icon: 'scroll' },
            { name: t('Other'), key: t('other'), also: 'other そのた', icon: 'plus' },
            { name: t('Custom parts'), key: t('custom'), also: 'custom じさく', icon: 'bolt' },
        ]);
    }

    static _partUse() {
        try { return JSON.parse(localStorage.getItem('jhdoc.partUse') || '{}') || {}; } catch { return {}; }
    }

    /** 一覧から選んだ回数を数える (「よく使う」に出すため) */
    _partUsed(id) {
        if (!JSON.parse(this._palette()).some((c) => c.id === id)) return;
        const used = JhDocView._partUse();
        used[id] = (used[id] || 0) + 1;
        try { localStorage.setItem('jhdoc.partUse', JSON.stringify(used)); } catch { /* 覚えられなくても動く */ }
        this._post({ type: 'labels', palette: this._palette() });
    }

    _writeLabels() {
        const names = { text: t('Paragraph'), list: t('Bulleted list'), num: t('Numbered list'), check: t('Checklist'), callout: t('Caution'), code: t('Code or command'), table: t('Table'), diagram: t('Figure'), section: t('Chapter'), step: t('Procedure steps') };
        return {
            ...Object.fromEntries(Object.entries(names).map(([k, v]) => [`k.${k}`, v])),
            'h.text': t('Write, or press / for parts'), 'h.section': t('Heading'), 'h.code': t('Code. Ctrl+Enter to finish'), 'h.diagram': t('Screen -> API: send (one arrow per line, Ctrl+Enter to finish)'),
            'pal.none': t('No part matches'), 'pal.more': t('In other groups'), 'pal.keys': t('←→ group · ↑↓ part · Enter insert · or type the underlined letters'), 'ph.write': t('Write as {kind}', { kind: '{kind}' }), 'write.failed': t('This line could not be written. Click to edit it again.'),
            'm.turn': t('Change to'), turnable: TURNABLE.join(','),
            starter: this._starterText || '',
        };
    }

    // -----------------------------------------------------------------
    // 白紙の始め方・AI と書く
    // -----------------------------------------------------------------

    /** 白紙なら、ひな形と AI の案内を出し、初めて開いたときは題から書き始める */
    async _beginBlank() {
        const doc = this.result && this.result.doc;
        if (!doc || doc.type !== 'document' || (Array.isArray(doc.body) && doc.body.length)) return;
        if (!this._starterText) {
            const all = await listBlueprintsFor(this._folder());
            const names = { document: t('Document'), work: t('Procedure / checklist'), slides: t('Slides') };
            this._blueprints = all;
            this._starterText = JSON.stringify({
                note: t('Start writing, or pick a structure. This disappears once there is content.'),
                groups: JHDOC_KINDS.map((k) => ({ name: names[k.id], items: blueprintsOf(k.id, all).map((b) => ({ id: b.id, label: b.label, use: b.use })) })),
                ai: t('Write with AI'),
            });
            this._post({ type: 'labels', starter: this._starterText });
        }
        if (!this.state.begun && !this.file.path) {
            this.state.begun = true;
            this.focus();
            this._post({ type: 'begin' });
        }
    }

    _folder() {
        const p = this.file && this.file.path;
        return p ? String(p).replace(/[\\/][^\\/]*$/, '') : State.currentDir || null;
    }

    /** 白紙に、ひな形の構成を入れる (書いてある題は残す) */
    async _startFrom(id) {
        const bp = (this._blueprints || []).find((b) => b.id === id);
        if (!bp) return;
        const meta = (this.result && this.result.doc && this.result.doc.meta) || {};
        const title = meta.title && meta.title !== t('Untitled') ? meta.title : bp.label;
        const before = this.file.content || '';
        const text = await newDocText(bp, { title });
        if ((this.file.content || '') !== before) return;
        this._commit(minimalChange(before, text));
        this._nameAfter(title);
    }

    /** まだ保存していない文書は、題をファイル名にする */
    _nameAfter(title) {
        const name = fileNameFor(title);
        if (!name || this.file.path || !/\.jhdoc$/i.test(this.file.name || '')) return;
        this.file.name = name;
        if (this.options.renderTabs) this.options.renderTabs();
    }

    /** AI と書く: 保存してから、このファイルに書く依頼を渡す (書く場所がないと、AI は書けない) */
    async _askToWrite() {
        const [{ showDialog }, { aiEnabled }, { aiClientBundled }] = await Promise.all([import('../ui/Dialog.js'), import('../utils/AiPrefs.js'), import('../ai/AgentConnection.js')]);
        const canAsk = aiEnabled() && aiClientBundled;
        const wrap = document.createElement('div');
        wrap.className = 'jhdoc-ask';
        const area = document.createElement('textarea');
        area.className = 'app-dialog-input jhdoc-ask-text';
        area.rows = 6;
        area.placeholder = t('e.g. The release procedure of jh-editor, from the build to checking the published page. Include how to go back when it fails.');
        const note = document.createElement('div');
        note.className = 'jhdoc-ask-note';
        note.textContent = this.file.path ? t('The AI writes into {name}. It is saved first.', { name: this.file.path }) : t('The AI writes into this document, so it is saved first. You choose where.');
        wrap.append(area, note);
        area.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            const ok = area.closest('.app-dialog') && area.closest('.app-dialog').querySelector('.app-dialog-btn.primary');
            if (ok) ok.click();
        });
        const buttons = [{ label: t('Cancel'), value: null, cancel: true }, { label: t('Copy the request'), value: 'copy', primary: !canAsk }];
        if (canAsk) buttons.push({ label: t('Open in J.H AI Agent'), value: 'agent', primary: true });
        const how = await showDialog({ title: t('What should it say?'), message: '', content: wrap, width: 'min(640px, 92vw)', buttons });
        const request = String(area.value || '').trim();
        if (!how || !request || !this.file) return;
        if (!await this._saved()) return;
        const doc = this.result && this.result.doc;
        const prompt = writeRequest({ path: this.file.path, request, blank: !(doc && Array.isArray(doc.body) && doc.body.length) });
        const toast = (text) => { if (window.showToast) window.showToast(text); };
        if (how === 'agent') {
            try {
                const { default: AIAgent } = await import('../ai/AIAgent.js');
                if (await AIAgent.openInAgent({ prompt, workspace: this._folder() })) { toast(t('The request is in J.H AI Agent. Send it from there.')); return; }
            } catch (err) { console.error('JhDocView: agent', err); }
        }
        try {
            await copyToClipboard(prompt);
            toast(how === 'agent' ? t('J.H AI Agent did not open, so the request was copied instead.') : t('Copied. Paste it into Claude or another AI that has the jhdoc MCP.'));
        } catch (_) { toast(t('Could not copy to the clipboard.')); }
    }

    /** 書きかけの行まで入れて保存する。保存先を選ばずに閉じたら false */
    async _saved() {
        await (this._writing || Promise.resolve());
        if (this.file.path && !this.file.isDirty) return true;
        await this._save();
        return !!this.file.path && !this.file.isDirty;
    }

    // -----------------------------------------------------------------
    // 文字を直す
    // -----------------------------------------------------------------

    _setEdit(on) {
        this.state.edit = !!on;
        this._syncButtons();
        this._post({ type: 'edit', on: this.state.edit });
    }

    /**
     * 自作部品の中の欄: 展開した id と欄 → 使う側のブロックの値 ({ id, field })。自作部品の外なら null
     */
    _alias(id, field) {
        const aliases = this.result && this.result.aliases;
        return (aliases && aliases.get(`${id}|${field}`)) || null;
    }

    /** 自作部品の中のブロック (d1--box) なら、使う側のブロックの id (d1) にする */
    _realBlockId(id) {
        const doc = this.result && this.result.doc;
        if (!doc || findBlock(doc, id)) return id;
        let cut = id.lastIndexOf('--');
        while (cut > 0) {
            const head = id.slice(0, cut);
            if (findBlock(doc, head)) return head;
            cut = head.lastIndexOf('--');
        }
        return id;
    }

    _editStart(id, field, alias = null) {
        if (alias) {
            // 自作部品の中の欄は、使う側のブロックの値として直す (送り返す id と欄は、枠のもののまま)
            const block = findBlock(this.result.doc, alias.id);
            const v = block ? fieldValue(block, alias.field) : undefined;
            this._post({ type: 'edit-value', id, field, value: typeof v === 'string' ? v : '' });
            return;
        }
        if (this._realBlockId(id) !== id) {
            // 自作部品の中で、値を差し込んでいない欄 (骨組みに書いた文字)
            this._post({ type: 'edit-refused' });
            if (window.showToast) window.showToast(t('This text is part of a custom part. Change it in the part file.'));
            return;
        }
        const doc = this.result && this.result.doc;
        const block = doc && findBlock(doc, id);
        // 未記入の場所 (placeholder): 空の枠で書き始め、確定すると本文 (text) に置き換える
        if (block && block.part === 'placeholder' && field === 'intent') {
            this._post({ type: 'edit-value', id, field, value: '', hint: block.intent });
            return;
        }
        const value = block ? fieldValue(block, field) : undefined;
        // 表のセル: 数は文字にして直し、空のセル (null) は空の枠で書き始める
        if (typeof value === 'number' || (value == null && block && isCell(block, field))) {
            this._post({ type: 'edit-value', id, field, value: value == null ? '' : String(value) });
            return;
        }
        if (typeof value !== 'string') {
            this._post({ type: 'edit-refused' });
            if (window.showToast) window.showToast(t('This text cannot be changed here. Change it in the source.'));
            return;
        }
        this._post({ type: 'edit-value', id, field, value });
    }

    async _editCommit(id, field, value, alias = null) {
        if (alias) { id = alias.id; field = alias.field; }
        const before = this.file.content || '';
        const doc = this.result && this.result.doc;
        const block = doc && findBlock(doc, id);
        let next = value;
        const old = block ? fieldValue(block, field) : undefined;
        // 数だったセルは、数のまま直したら数で書く (12 → 15)。数でない文字になったら文字で書く
        if (typeof old === 'number' && /^-?\d+(\.\d+)?$/.test(value.trim())) next = Number(value.trim());
        // 最後に改行を持つ値 (コードの | ブロック) は、直したあとも最後の改行を残す
        if (typeof old === 'string' && old.endsWith('\n') && typeof next === 'string' && next && !next.endsWith('\n')) next += '\n';
        // 表のセルに < や ^ だけを書いたときは、つなげる印ではなく、その文字にする
        if (block && block.part === 'table' && isJoin(next)) next = `\\${next}`;
        // 空だったセルに何も書かなかったときは、何もしない
        if (old == null && value === '') { this._rebuild(); return; }
        // 文の部品の本文・箇条書きの項目を空にしたら、そのブロック (項目) を消す (Ctrl+Z で戻せる)
        const gone = !String(value).trim() ? emptyTextOps(block, field) : null;
        if (gone) {
            if (!await this._applyOps(gone.ops)) this._rebuild();
            else if (window.showToast) {
                window.showToast(gone.what === 'block' ? t('Deleted {id}. Ctrl+Z brings it back.', { id }) : t('Deleted the empty item. Ctrl+Z brings it back.'));
            }
            return;
        }
        const op = block && block.part === 'placeholder' && field === 'intent'
            ? { op: 'replace', id, block: { id, part: 'text', text: value } }
            : { op: 'set', id, field, value: next };
        const r = await applyOps(before, [op], this.file.path || null);
        if (r.error) {
            if (window.showToast) window.showToast(t('Not applied: {reason}', { reason: r.error }));
            this._rebuild();
            return;
        }
        // 書き換えを待つ間にバッファが変わっていたら当てない (古い原文への書き換えになるため)
        if ((this.file.content || '') !== before) { this._rebuild(); return; }
        this._commit(minimalChange(before, r.text));
    }

    // -----------------------------------------------------------------
    // ブロックの操作
    // -----------------------------------------------------------------

    /** patch の操作を当てて、原文の書き換えにする (誤りなら知らせて false) */
    async _applyOps(ops) {
        const before = this.file.content || '';
        const r = await applyOps(before, ops, this.file.path || null);
        if (r.error) {
            if (window.showToast) window.showToast(t('Not applied: {reason}', { reason: r.error }));
            return false;
        }
        if ((this.file.content || '') !== before) { this._rebuild(); return false; }
        this._commit(minimalChange(before, r.text));
        return true;
    }

    async _blockAction(id, action) {
        const doc = this.result && this.result.doc;
        if (!doc || !id) return;
        // 自作部品の中のブロックの取っ手は、自作部品のブロックそのものに当てる
        id = this._realBlockId(id);
        if (action === 'up' || action === 'down') {
            const { catalog } = await loadEngine();
            const op = moveOp(doc, id, action === 'up' ? -1 : 1, blockSlots(catalog));
            if (!op) { if (window.showToast) window.showToast(t('It cannot move further.')); return; }
            await this._applyOps([op]);
        } else if (action === 'delete') {
            if (await this._applyOps([{ op: 'delete', id }]) && window.showToast) window.showToast(t('Deleted {id}. Ctrl+Z brings it back.', { id }));
        } else if (action === 'add') {
            const { parts, place } = await partChoices(doc, id, this.result.catalog || null);
            if (!place || !parts.length) { if (window.showToast) window.showToast(t('No part can be added here.')); return; }
            const { JhDocPartPicker } = await import('../ui/JhDocPartPicker.js');
            JhDocPartPicker.show({
                parts,
                preview: (name) => this._partPreview(name),
                onPick: async (name) => {
                    const cur = (this.result && this.result.doc) || doc;
                    const made = await this._newBlock(name, cur, (this.result && this.result.catalog) || null);
                    if (!made) return;
                    const block = made.block;
                    const where = place.parent ? { parent: place.parent.id, slot: place.slot } : {};
                    // 描き直したプレビューが ready を返したところで、足したブロックを見せる
                    this._pendingHighlight = block.id;
                    if (!await this._applyOps([...(made.ops || []), { op: 'insert', block, ...where, after: id }])) this._pendingHighlight = null;
                },
            });
        } else if (action === 'flip') {
            const b = findBlock(doc, id);
            if (b && b.part === 'timeline') await this._applyOps([{ op: 'set', id, field: 'view', value: b.view === 'row' ? null : 'row' }]);
        } else if (action === 'data') {
            this._openData(id);
        } else if (action === 'duplicate' || action === 'paste') {
            await this._insertCopy(id, action === 'duplicate' ? findBlock(doc, id) : await this._clipBlock());
        } else if (action === 'copy') {
            await this._copyBlock(findBlock(doc, id));
        } else if (action === 'request') {
            const text = await this._requestDialog({ about: id, placeholder: t('e.g. Make this shorter, in three bullet points') });
            if (text == null) return;
            if (await this._applyOps([{ op: 'request', target: id, text: String(text).trim() }])) this._openRequests(true);
        }
    }

    /**
     * 部品を選ぶ枠の見本: その部品の見本のブロックだけの文書を、今の文書のテーマで描く。
     * 表紙・目次・上の帯は隠し、縮めて見せる。描けなければ null
     */
    async _partPreview(name) {
        const cur = this.result && this.result.doc;
        if (!cur) return null;
        const look = lookCss({ ...cur, type: 'document' });
        const key = `${name}|${JSON.stringify(cur.theme || {})}|${look}`;
        this._pvCache = this._pvCache || new Map();
        if (this._pvCache.has(key)) return this._pvCache.get(key);
        let html = null;
        try {
            const catalog = (this.result && this.result.catalog) || null;
            const block = await newBlockFor(name, cur, catalog);
            const doc = { jhdoc: 1, type: 'document', catalog: 1, meta: { title: t('Preview') }, theme: cur.theme || { base: 'default' }, body: [block] };
            if (cur.assets) doc.assets = cur.assets;
            const { stringify } = await import('yaml');
            const r = await buildDoc(stringify(doc, { lineWidth: 0 }), this.file.path || this.file.name || null, {});
            if (r && r.html) {
                const css = '<style>.jh-doc-bar,.jh-doc-nav,.jh-nav-resizer,.jh-cover,.jh-change-toggle,.jh-fig-full{display:none!important}'
                    + '.jh-doc-layout{display:block!important;padding:14px 18px!important;max-width:none!important}.jh-doc-main{padding:0!important;max-width:none!important}'
                    + 'html{zoom:.72;overflow-x:hidden}</style>';
                html = withLook(/<\/head>/i.test(r.html) ? r.html.replace(/<\/head>/i, `${css}</head>`) : css + r.html, look);
            }
        } catch (_) { html = null; }
        this._pvCache.set(key, html);
        return html;
    }

    /**
     * 足すブロックを作る。画像・操作の案内・添付は、先にファイルを選んでもらい (blob があれば貼り付けた画像)、
     * 文書の隣に置いて assets に登録する。
     * @returns {Promise<{ block: object, ops?: object[] } | null>} やめたら null
     */
    async _newBlock(name, doc, catalog, blob = null) {
        const block = await newBlockFor(name, doc, catalog);
        const kind = { image: 'image', tour: 'image', attachment: 'file' }[name];
        if (!kind) return { block };
        // 画像はファイルのまま隣に置くので、置き場所が決まっていないと足せない
        if (!this.file.path) {
            if (window.showToast) window.showToast(t('Save this document first. Images and files are kept in a folder next to it.'));
            return null;
        }
        try {
            const path = blob ? null : await pickFile(kind);
            if (!blob && !path) return null;
            const got = await addAsset(doc, this.file.path, { path, blob }, kind);
            forgetDirs();
            if (kind === 'file') block.items = [{ asset: got.asset, label: got.label }];
            else { block.asset = got.asset; block.alt = blob ? t('Image') : got.label; }
            return { block, ops: got.ops };
        } catch (e) {
            console.error('JhDocView: adding a file failed', e);
            if (window.showToast) window.showToast(t('The file could not be added: {reason}', { reason: String((e && e.message) || e) }));
            return null;
        }
    }

    /** ブロックの写しを id のブロックの後ろに入れる (中のブロックの id は、かぶらない名前にする) */
    async _insertCopy(id, block) {
        const doc = this.result && this.result.doc;
        if (!doc || !block) {
            if (!block && window.showToast) window.showToast(t('Nothing to paste. Copy a block first.'));
            return;
        }
        const { catalog } = await loadEngine();
        const place = blockPlace(doc, id, blockSlots(catalog));
        if (!place) return;
        const copy = freshCopy(block, doc);
        const where = place.parent ? { parent: place.parent.id, slot: place.slot } : {};
        this._pendingHighlight = copy.id;
        if (!await this._applyOps([{ op: 'insert', block: copy, ...where, after: id }])) this._pendingHighlight = null;
    }

    /** ブロックをコピーする (エディタの中で覚え、クリップボードにも YAML で入れる。ほかの文書にも貼れる) */
    async _copyBlock(block) {
        if (!block) return;
        JhDocView._clip = JSON.parse(JSON.stringify(block));
        try {
            const { stringify } = await import('yaml');
            await copyToClipboard(stringify(block, { lineWidth: 0 }));
        } catch { /* クリップボードに書けなくても、エディタの中では貼れる */ }
        if (window.showToast) window.showToast(t('Copied {id}. Paste it from the right-click menu of another block.', { id: block.id }));
    }

    async _clipBlock() {
        return JhDocView._clip ? JSON.parse(JSON.stringify(JhDocView._clip)) : null;
    }

    /** 図の文字をクリックした: ブロックの中の場所と今の値を返す。探せなければデータの表を開く */
    _figureEdit({ id, node = null, edge = null, from = null, to = null, msg = null }) {
        const doc = this.result && this.result.doc;
        const block = doc && id ? findBlock(doc, id) : null;
        const hit = block && this._realBlockId(id) === id ? figureLabel(block, { node, edge, from, to, msg }) : null;
        if (!hit) {
            this._post({ type: 'figure-refused' });
            if (block) this._openData(id);
            return;
        }
        this._post({ type: 'figure-value', id, field: hit.field, value: hit.value });
    }

    async _figureCommit({ id, field, value }) {
        if (!id || typeof field !== 'string') return;
        const v = String(value == null ? '' : value).trim();
        if (!v) { if (window.showToast) window.showToast(t('A label cannot be empty.')); return; }
        await this._applyOps([{ op: 'set', id, field, value: v }]);
    }

    /** 左の取っ手のドラッグ: target のブロックの前 (before) か後 (after) へ移す。置けない所なら検証が理由を知らせる */
    async _moveTo(id, target, pos) {
        const doc = this.result && this.result.doc;
        if (!doc || !id || !target) return;
        id = this._realBlockId(id);
        target = this._realBlockId(target);
        if (id === target) return;
        const { catalog } = await loadEngine();
        const place = blockPlace(doc, target, blockSlots(catalog));
        if (!place) return;
        const where = place.parent ? { parent: place.parent.id, slot: place.slot } : {};
        await this._applyOps([{ op: 'move', id, ...where, [pos === 'after' ? 'after' : 'before']: target }]);
    }

    /** 部品の中の項目 (チェックリストの行・数字・箇条書きの項目など) を、その並びの中で足す・消す・動かす */
    async _itemAction({ id, list, index, action, to = null, key = null }) {
        const doc = this.result && this.result.doc;
        const catalog = this.result && this.result.catalog;
        if (!doc || !catalog || !id || typeof list !== 'string') return;
        if (this._realBlockId(id) !== id) {
            if (window.showToast) window.showToast(t('This text is part of a custom part. Change it in the part file.'));
            return;
        }
        const block = findBlock(doc, id);
        const def = block && catalog.parts.get(block.part);
        const l = def && itemList(def, block, list);
        if (!l) return;
        const op = itemOp(id, l, action, Number(index), { block, label: t('New item'), to: to == null ? null : Number(to), key });
        if (!op) { if (window.showToast) window.showToast(t('It cannot move further.')); return; }
        // 行をまたいでつながったセルがあると、並べ替えでつながりが壊れる
        if (l.table && block.rows.some((r) => r.includes(UP))) { if (window.showToast) window.showToast(t('Split the cells that span rows before moving or deleting rows here.')); return; }
        const ops = [op];
        // 表の行: 強調する行 (accentRows) の番号も、行と一緒に動かす
        if (l.table && Array.isArray(block.accentRows)) {
            const after = action === 'del' ? block.rows.filter((_, i) => i !== Number(index)) : op.value;
            const accent = remapAccentRows(block.accentRows, block.rows, after);
            if (accent) ops.push({ op: 'set', id, field: 'accentRows', value: accent.length ? accent : null });
        }
        await this._applyOps(ops);
    }

    /** 選んだ文言について AI に頼む (頼みに field と quote を残す) */
    async _askAi(id, field, quote, about = '') {
        if (!id) return;
        const alias = this._alias(id, field);
        if (alias) { id = alias.id; field = alias.field; } else if (this._realBlockId(id) !== id) { id = this._realBlockId(id); field = null; }
        const q = String(quote || '').trim();
        const text = await this._requestDialog({ about: q ? `「${plainQuote(q)}」` : (about ? `「${clip(plainQuote(about), 40)}」` : id), placeholder: t('e.g. Say this more plainly') });
        if (text == null) return;
        const op = { op: 'request', target: id, text: String(text).trim(), ...(field ? { field, ...(q ? { quote: q } : {}) } : {}) };
        if (await this._applyOps([op])) this._openRequests(true);
    }

    /** 項目として動かせる並び。プレビューへは「部品/並びの形/真偽の欄,…」を ; でつないで渡す */
    _itemShapes() {
        const catalog = this.result && this.result.catalog;
        if (!catalog || !catalog.parts) return '';
        const out = [];
        for (const p of catalog.parts.values()) {
            if (p.custom) continue;
            for (const [shape, flags] of Object.entries(itemShapes(p))) out.push(`${p.name}/${shape}/${flags.join(',')}`);
        }
        return out.join(';');
    }

    /**
     * 表の行・列を足す・消す。cell はマウスを載せていたセルの欄 (rows.行.列 / columns.列 / columns.列.label)。
     * セルを指していなければ、行は最後に、列は右端に足す。blank なら、足した列の名前を空にする (すぐ書くため)
     */
    async _tableAction(id, action, cell, blank = false) {
        const block = findBlock((this.result && this.result.doc) || {}, id);
        if (!block || block.part !== 'table') return;
        const m = /^rows\.(\d+)\.(\d+)$/.exec(cell || '') || null;
        const h = /^columns\.(\d+)/.exec(cell || '') || null;
        const cols = block.columns ? block.columns.slice() : (block.rows[0] || ['']).map(() => ''); // 列の名前を省いた表もある
        let rows = block.rows.map((r) => r.slice());
        const row = m ? Number(m[1]) : -1;               // -1: 見出しの行
        const col = m ? Number(m[2]) : h ? Number(h[1]) : cols.length - 1;
        const ops = [];
        let accent = Array.isArray(block.accentRows) ? block.accentRows.slice() : null;
        if (action === 'row-add') {
            const at = m ? row + 1 : (h ? 0 : rows.length);
            rows = addRow(rows, at, cols.length);
            if (accent) accent = accent.map((n) => (n > at ? n + 1 : n));
        } else if (action === 'row-del') {
            if (!m) { if (window.showToast) window.showToast(t('Point at a cell of the row to delete.')); return; }
            rows = removeRow(rows, row, cols.length);
            if (accent) accent = accent.filter((n) => n !== row + 1).map((n) => (n > row + 1 ? n - 1 : n));
        } else if (action === 'col-add') {
            const at = col + 1;
            const label = blank ? '' : t('New column');
            rows = addColumn(rows, at, cols.length);
            // 見出しのつながりの途中に足した列は、つながりに入る
            const joined = cols[at] && (cols[at].label ?? cols[at]) === '<' ? '<' : label;
            cols.splice(at, 0, typeof cols[0] === 'string' || !cols.length ? joined : { label: joined });
        } else if (action === 'col-del') {
            if (cols.length <= 1) { if (window.showToast) window.showToast(t('A table needs at least one column.')); return; }
            rows = removeColumn(rows, col, cols.length);
            const name = (x) => (x && typeof x === 'object' ? x.label : x);
            if (cols[col + 1] !== undefined && name(cols[col + 1]) === '<' && name(cols[col]) !== '<') cols[col + 1] = cols[col];
            cols.splice(col, 1);
        } else if (h) { // 見出しのセルをつなげる・分ける
            const names = cols.map((x) => (x && typeof x === 'object' ? x.label : x));
            const next = action === 'cell-split' ? splitCells([names], 0, col, cols.length) : action === 'cell-left' ? joinCells([names], 0, col, '<', cols.length) : null;
            if (!next) { if (window.showToast) window.showToast(t('These cells cannot be joined or split.')); return; }
            await this._applyOps([{ op: 'set', id, field: 'columns', value: cols.map((x, i) => (x && typeof x === 'object' ? { ...x, label: next[0][i] } : next[0][i])) }]);
            return;
        } else {
            const next = !m ? null : action === 'cell-split' ? splitCells(rows, row, col, cols.length) : joinCells(rows, row, col, action === 'cell-left' ? '<' : '^', cols.length);
            if (!next) { if (window.showToast) window.showToast(t('These cells cannot be joined or split.')); return; }
            rows = next;
        }
        if (action.startsWith('col') && (block.columns || action === 'col-add')) ops.push({ op: 'set', id, field: 'columns', value: cols });
        ops.push({ op: 'set', id, field: 'rows', value: rows });
        if (accent && JSON.stringify(accent) !== JSON.stringify(block.accentRows)) ops.push({ op: 'set', id, field: 'accentRows', value: accent.length ? accent : null });
        await this._applyOps(ops);
    }

    // -----------------------------------------------------------------
    // 図・グラフのデータ (ノード・矢印・レーン・系列などを表で直す)
    // -----------------------------------------------------------------

    /** データの表で直せる部品の名前 (取っ手に「データ」を出す部品)。プレビューへは , 区切りで渡す */
    _dataParts() {
        const catalog = this.result && this.result.catalog;
        if (!catalog || !catalog.parts) return '';
        return [...catalog.parts.values()].filter((p) => !p.custom && hasDataPanel(p)).map((p) => p.name).join(',');
    }

    _openData(id) {
        if (!this.dataPanel) return;
        this._dataId = id || null;
        this.dataPanel.hidden = !id;
        this._syncSide();
        if (id) this._renderData();
    }

    _renderData() {
        const doc = this.result && this.result.doc;
        const catalog = this.result && this.result.catalog;
        const block = doc && this._dataId ? findBlock(doc, this._dataId) : null;
        const def = block && catalog && catalog.parts ? catalog.parts.get(block.part) : null;
        // 文書に誤りがある間 (doc がない) は、前の表を残す。ブロックが消えたら閉じる
        if (!doc) return;
        if (!block || !def || !hasDataPanel(def)) { this._openData(null); return; }
        const head = this._dockHead(this.dataPanel, t('Data of {id}', { id: `${block.id} (${block.part})` }), () => this._openData(null));
        // 表の枠は作り直さずに中身だけ入れ替える (入力していた枠へフォーカスを戻すため、枠を外さない)
        const box = this._body(this.dataPanel);
        let body = box.querySelector('.jhdoc-data-body');
        if (body) box.replaceChild(head, box.firstChild);
        else {
            body = document.createElement('div');
            body.className = 'jhdoc-data-body';
            box.replaceChildren(head, body);
        }
        renderDataPanel(body, {
            // 当たらなかったら (検証の誤りなど)、枠を今の値に戻す
            block, def, onOps: async (ops) => { if (!await this._applyOps(ops)) this._renderData(); },
            all: !!this._dataAll, onToggleAll: () => { this._dataAll = !this._dataAll; this._renderData(); },
        });
    }

    // -----------------------------------------------------------------
    // 見た目 (テーマ・スタイル・部品ごとの既定・自作テーマ・自作部品)
    // -----------------------------------------------------------------

    _openLook(on) {
        this.lookPanel.hidden = !on;
        this.lookBtn.classList.toggle('active', !!on);
        this._syncSide();
        if (on) this._renderLook();
    }

    /**
     * 見た目の枠: 左に分類 (テーマ・スタイル・部品ごとの既定 > 部品・自作部品)、右に選んだ分類の設定。
     * 選択肢が少ない設定はボタンを並べ、多いものは選ぶ枠にする。書いた値には印と「既定に戻す」を出す
     */
    async _renderLook() {
        const doc = this.result && this.result.doc;
        if (!doc || !this.lookPanel) return;
        const seq = (this._lookSeq = (this._lookSeq || 0) + 1);
        const choices = await themeChoices(this.file.path || null);
        if (seq !== this._lookSeq || !this.lookPanel) return;
        const theme = doc.theme || {};
        const base = theme.base || 'default';
        const style = theme.style || {};
        const own = theme.parts || {};
        const catalog = this.result.catalog || (await loadEngine()).catalog;
        const forbid = (catalog.types && catalog.types[doc.type] && catalog.types[doc.type].forbid) || [];
        const partChoices = Object.entries(partDefaultChoices(catalog)).filter(([name]) => !forbid.includes(name));
        const mine = [...catalog.parts.values()].filter((p) => p.custom);
        const setCount = (o) => Object.values(o || {}).filter((v) => v !== undefined && v !== null && v !== '').length;
        const cat = this._lookCat || 'theme';

        const el = (tag, cls, text) => {
            const e = document.createElement(tag);
            if (cls) e.className = cls;
            if (text != null) e.textContent = text;
            return e;
        };
        /** 選択肢: 6 個までならボタンを並べ、多ければ選ぶ枠 (buttons: 数によらずボタン) */
        const choice = (value, options, onChange, { buttons = false } = {}) => {
            if (options.length > 6 && !buttons) {
                const s = el('select', 'jhdoc-look-select');
                for (const [v, label] of options) { const o = el('option', null, label); o.value = v; s.append(o); }
                s.value = value;
                s.onchange = () => onChange(s.value);
                return s;
            }
            const g = el('div', 'jhdoc-look-seg');
            g.setAttribute('role', 'radiogroup');
            for (const [v, label, tip] of options) {
                const b = el('button', v === value ? 'is-on' : '', label);
                b.type = 'button';
                if (tip) b.title = tip;
                b.setAttribute('role', 'radio');
                b.setAttribute('aria-checked', String(v === value));
                b.onclick = () => { if (v !== value) onChange(v); };
                g.append(b);
            }
            return g;
        };
        const row = (label, control, { set = false, onReset = null, hint = '' } = {}) => {
            const r = el('div', `jhdoc-look-row${set ? ' is-set' : ''}`);
            const l = el('div', 'jhdoc-look-label', label);
            if (hint) l.title = hint;
            const c = el('div', 'jhdoc-look-control');
            c.append(control);
            r.append(l, c);
            if (set && onReset) {
                const x = this._button('', 'close', onReset, t('Back to the default'));
                x.classList.add('icon-only', 'jhdoc-look-reset');
                r.append(x);
            }
            return r;
        };

        // ---- 左: 分類 ----
        const nav = el('div', 'jhdoc-look-nav');
        nav.setAttribute('role', 'tree');
        const item = (id, label, { count = 0, depth = 0, sub = '' } = {}) => {
            const b = el('button', `jhdoc-look-cat${id === cat ? ' is-on' : ''}`);
            b.type = 'button';
            b.setAttribute('role', 'treeitem');
            b.style.paddingLeft = `${10 + depth * 14}px`;
            b.append(el('span', 'jhdoc-look-cat-name', label));
            if (sub) b.append(el('span', 'jhdoc-look-cat-sub', sub));
            if (count) b.append(el('span', 'jhdoc-look-count', String(count)));
            b.title = count ? t('{n} value(s) set in this document', { n: count }) : label;
            b.onclick = () => { this._lookCat = id; this._renderLook(); };
            nav.append(b);
        };
        item('theme', t('Theme'), { sub: themeLabel(base) });
        item('style', t('Style options'), { count: setCount(style) });
        const partsOpen = cat === 'parts' || cat.startsWith('part:');
        item('parts', t('Part defaults'), { count: Object.values(own).reduce((n, o) => n + setCount(o), 0) });
        if (partsOpen) for (const [name] of partChoices) item(`part:${name}`, name, { depth: 1, count: setCount(own[name]) });
        item('custom', t('Custom parts'), { count: mine.length });

        // ---- 右: 設定 ----
        const page = el('div', 'jhdoc-look-page');
        const title = (text, note) => {
            page.append(el('div', 'jhdoc-look-title', text));
            if (note) page.append(el('div', 'jhdoc-look-hint', note));
        };
        if (cat === 'theme') {
            title(t('Theme'), t('The base of colors, fonts and spacing. Style options and part defaults go on top of it.'));
            const opts = [...choices.selectable.map((id) => [id, themeLabel(id), id]), ...choices.custom.map((c) => [c.id, `${c.id} (${t('custom')})`])];
            // 一覧から外した同梱テーマも、この文書が使っていれば今の値として出す
            if (!opts.some(([v]) => v === base)) opts.push([base, choices.builtin.includes(base) ? themeLabel(base) : `${base} (${t('not found')})`, base]);
            page.append(choice(base, opts, (v) => this._applyLook([{ op: 'set-doc', path: 'theme.base', value: v === 'default' && !theme.base ? null : v }]), { buttons: true }));
            const save = this._button(t('Save this look as a custom theme…'), 'file-plus', () => this._saveCustomTheme(choices));
            save.classList.add('jhdoc-look-action');
            page.append(save);
            // 自作テーマの一覧。ファイルなので、開いて直すことも、ごみ箱へ移すこともできる
            if (choices.custom.length) {
                page.append(el('div', 'jhdoc-look-sub', t('Custom themes')));
                for (const c of choices.custom) {
                    const line = el('div', 'jhdoc-look-theme');
                    const open = this._button(c.id, 'file-code', () => window.app && window.app.openFile && window.app.openFile(c.file), c.file);
                    const del = this._button('', 'trash', () => this._deleteCustomTheme(c, base === c.id), t('Delete the custom theme {name}', { name: c.id }));
                    del.classList.add('icon-only');
                    line.append(open, del);
                    page.append(line);
                }
            }
        } else if (cat === 'style') {
            title(t('Style options'), t('Not set: the theme decides.'));
            const defaults = choices.styleDefaults[choices.builtin.includes(base) ? base : 'default'] || {};
            const LABELS = { heading: t('Headings'), card: t('Cards'), table: t('Tables'), density: t('Spacing'), radius: t('Corners'), cover: t('Cover'), numbering: t('Chapter numbers'), width: t('Width') };
            for (const [key, values] of Object.entries(choices.styleValues)) {
                const opts = [['', `${t('Theme default')} (${defaults[key] || '-'})`], ...values.map((v) => [v, v])];
                const setOne = (v) => this._applyLook([{ op: 'set-doc', path: `theme.style.${key}`, value: v || null }]);
                page.append(row(LABELS[key] || key, choice(style[key] || '', opts, setOne), { set: !!style[key], onReset: () => setOne(''), hint: key }));
            }
        } else if (cat === 'parts' || cat.startsWith('part:')) {
            const list = cat === 'parts' ? partChoices : partChoices.filter(([n]) => `part:${n}` === cat);
            if (cat === 'parts') title(t('Part defaults'), t('Applied to every block of the part that does not set the value itself. Pick a part on the left, or set them here.'));
            for (const [name, keys] of list) {
                const def = catalog.parts.get(name);
                const box = el('div', 'jhdoc-look-part');
                const h = el('div', 'jhdoc-look-part-name', name);
                if (def && def.guide && def.guide.use) h.append(el('span', 'jhdoc-look-part-use', def.guide.use));
                box.append(h);
                for (const [key, values] of Object.entries(keys)) {
                    const vals = values === 'boolean' ? ['true', 'false'] : values;
                    const cur = own[name] && own[name][key] !== undefined ? String(own[name][key]) : '';
                    const setOne = (v) => this._applyLook([{ op: 'set-doc', path: `theme.parts.${name}.${key}`, value: v === '' ? null : values === 'boolean' ? v === 'true' : v }]);
                    box.append(row(key, choice(cur, [['', t('(not set)')], ...vals.map((v) => [String(v), String(v)])], setOne), { set: cur !== '', onReset: () => setOne('') }));
                }
                page.append(box);
            }
        } else {
            title(t('Custom parts'), t('A custom part arranges built-in parts and fills in values; it goes in parts/ next to the document or the workspace.'));
            for (const p of mine) {
                const open = this._button(`${p.name} — ${p.label}`, 'file-code', () => window.app && window.app.openFile && window.app.openFile(p.file), p.file);
                open.classList.add('jhdoc-look-action');
                page.append(open);
            }
            if (!mine.length) page.append(el('div', 'jhdoc-look-hint', t('No custom parts yet.')));
            const create = this._button(t('Create a custom part…'), 'file-plus', () => this._createCustomPart());
            create.classList.add('jhdoc-look-action');
            page.append(create);
        }

        const head = this._dockHead(this.lookPanel, t('Look of this document'), () => this._openLook(false));
        const body = el('div', 'jhdoc-look-body');
        body.append(nav, page);
        // 右の設定の読んでいた位置を、描き直しても保つ
        const old = this.lookPanel.querySelector('.jhdoc-look-page');
        const keep = old && this._lookShown === cat ? old.scrollTop : 0;
        this._body(this.lookPanel).replaceChildren(head, body);
        page.scrollTop = keep;
        this._lookShown = cat;
    }

    async _applyLook(ops) {
        await this._applyOps(ops);
    }

    /** 自作テーマ・自作部品を置くフォルダ (開いているワークスペース、なければ文書のフォルダ) */
    _customRoot() {
        const p = this.file && this.file.path;
        if (!p) return null;
        const dir = String(p).replace(/[\\/][^\\/]*$/, '');
        const ws = State && State.currentDir ? String(State.currentDir) : null;
        const norm = (x) => x.replace(/\\/g, '/').toLowerCase();
        return ws && norm(dir).startsWith(norm(ws)) ? ws : dir;
    }

    async _saveCustomTheme(choices) {
        const root = this._customRoot();
        if (!root) { if (window.showToast) window.showToast(t('Save the file first.')); return; }
        const { showPrompt, showConfirm } = await import('../ui/Dialog.js');
        const id = await showPrompt(t('Name of the custom theme (lowercase letters, digits and -). The current theme, style options and part defaults go into it.'), {
            title: t('Save as a custom theme'), placeholder: 'acme', okLabel: t('Save'), cancelLabel: t('Cancel'),
        });
        if (id == null) return;
        const name = String(id).trim();
        if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name) || choices.builtin.includes(name)) {
            if (window.showToast) window.showToast(t('Use lowercase letters, digits and - (not a built-in theme name).'));
            return;
        }
        const file = `${root}/themes/${name}.theme.yaml`;
        const { exists, writeFile, createDirectory } = await import('../utils/FileSystem.js');
        if (await exists(file) && !(await showConfirm(t('{name} already exists. Overwrite it?', { name: `${name}.theme.yaml` }), { title: t('Save as a custom theme'), okLabel: t('Overwrite'), cancelLabel: t('Cancel') }))) return;
        try {
            await createDirectory(`${root}/themes`);
            await writeFile(file, await customThemeText(name, name, this.result.doc, choices.builtin));
        } catch (err) {
            if (window.showToast) window.showToast(String((err && err.message) || err));
            return;
        }
        // 文書はそのテーマを使い、文書に書いていた style と parts はテーマに移す
        await this._applyOps([
            { op: 'set-doc', path: 'theme.base', value: name },
            { op: 'set-doc', path: 'theme.style', value: null },
            { op: 'set-doc', path: 'theme.parts', value: null },
        ]);
        if (window.showToast) window.showToast(t('Saved {name}. This document now uses it.', { name: `themes/${name}.theme.yaml` }));
    }

    /** 自作テーマのファイルをごみ箱へ移す。この文書が使っているときは、見た目が変わらないよう、テーマの中身を文書へ移してから消す */
    async _deleteCustomTheme(theme, used) {
        const { showConfirm } = await import('../ui/Dialog.js');
        const ok = await showConfirm(t('Move {name} to the Recycle Bin? Other documents that use this theme will no longer find it.', { name: `${theme.id}.theme.yaml` })
            + (used ? `\n${t('This document uses it, so its settings are written into the document first and the look stays the same.')}` : ''),
        { title: t('Delete the custom theme {name}', { name: theme.id }), okLabel: t('Delete'), cancelLabel: t('Cancel') });
        if (!ok) return;
        try {
            const { readFileText, trashPaths } = await import('../utils/FileSystem.js');
            if (used) {
                const { parse } = await import('yaml');
                const text = await readFileText(theme.file);
                if (text == null) throw new Error(t('Cannot read {name}.', { name: theme.file })); // 中身を移せないまま消さない
                const own = parse(text) || {};
                const doc = (this.result && this.result.doc && this.result.doc.theme) || {};
                const ops = [{ op: 'set-doc', path: 'theme.base', value: own.base || null }];
                for (const key of ['style', 'tokens', 'parts']) if (own[key]) ops.push({ op: 'set-doc', path: `theme.${key}`, value: mergeLook(own[key], doc[key]) });
                if (!(await this._applyOps(ops))) return; // 書き写せなかったら消さない
            }
            await trashPaths([theme.file]);
        } catch (err) {
            if (window.showToast) window.showToast(String((err && err.message) || err));
            return;
        }
        forgetDirs();
        await this._renderLook();
        if (window.showToast) window.showToast(t('Moved {name} to the Recycle Bin.', { name: `${theme.id}.theme.yaml` }));
    }

    async _createCustomPart() {
        const root = this._customRoot();
        if (!root) { if (window.showToast) window.showToast(t('Save the file first.')); return; }
        const { showPrompt } = await import('../ui/Dialog.js');
        const id = await showPrompt(t('Name of the custom part (lowercase letters, digits and -). Documents use it as x-<name>.'), {
            title: t('Create a custom part'), placeholder: 'decision', okLabel: t('Create'), cancelLabel: t('Cancel'),
        });
        if (id == null) return;
        const name = String(id).trim();
        if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(name)) { if (window.showToast) window.showToast(t('Use lowercase letters, digits and -.')); return; }
        const file = `${root}/parts/${name}.part.yaml`;
        const { exists, writeFile, createDirectory } = await import('../utils/FileSystem.js');
        try {
            if (!(await exists(file))) {
                await createDirectory(`${root}/parts`);
                await writeFile(file, customPartText(name, name));
            }
        } catch (err) {
            if (window.showToast) window.showToast(String((err && err.message) || err));
            return;
        }
        if (window.app && window.app.openFile) await window.app.openFile(file);
        if (window.showToast) window.showToast(t('Created {name}. Edit the template, then add it from + on a block.', { name: `parts/${name}.part.yaml` }));
    }

    // -----------------------------------------------------------------
    // 頼み (requests)
    // -----------------------------------------------------------------

    _requests() {
        const doc = this.result && this.result.doc;
        return doc && Array.isArray(doc.requests) ? doc.requests.filter((q) => q && typeof q === 'object') : [];
    }

    /** 残っている頼みをプレビューへ (文言の印・ブロックの右の吹き出し・目次の件数になる) */
    _postRequests() {
        const items = this._requests().filter((q) => q.status === 'open')
            .map((q) => ({ id: q.id, target: q.target, text: q.text, field: q.field || null, quote: q.field ? q.quote || null : null }));
        this._post({ type: 'requests', items });
    }

    /**
     * 頼みを書く枠。about は何への頼みか (選んだ文言・ブロックの id)。value があれば直す。
     * 書いた文 (前後の空白を除く) を返す。やめたとき・空のときは null
     */
    async _requestDialog({ about = '', value = '', placeholder = '', edit = false } = {}) {
        const { showDialog } = await import('../ui/Dialog.js');
        const wrap = document.createElement('div');
        wrap.className = 'jhdoc-ask';
        if (about) {
            const a = document.createElement('div');
            a.className = 'jhdoc-ask-about';
            a.textContent = about;
            a.title = about;
            wrap.append(a);
        }
        const area = document.createElement('textarea');
        area.className = 'app-dialog-input jhdoc-ask-text';
        area.rows = 6;
        area.value = value;
        area.placeholder = placeholder;
        const note = document.createElement('div');
        note.className = 'jhdoc-ask-note';
        note.textContent = t('AI reads this through MCP. Ctrl+Enter to save.');
        wrap.append(area, note);
        area.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                const ok = area.closest('.app-dialog') && area.closest('.app-dialog').querySelector('.app-dialog-btn.primary');
                if (ok) ok.click();
            }
        });
        const res = await showDialog({
            title: edit ? t('Edit the request to AI') : t('Ask AI'), message: '', content: wrap, width: 'min(640px, 92vw)',
            buttons: [{ label: t('Cancel'), value: null, cancel: true }, { label: edit ? t('Save') : t('Add'), value: 'ok', primary: true }],
        });
        const text = String(area.value || '').trim();
        return res === 'ok' && text ? text : null;
    }

    /** 頼みの吹き出し・一覧のボタン: 直す・済みにする・消す */
    async _requestAct(id, action) {
        const all = this._requests();
        const i = all.findIndex((q) => q.id === id);
        if (i < 0) return;
        if (action === 'done') await this._applyOps([{ op: 'resolve-request', id }]);
        else if (action === 'delete') await this._applyOps([{ op: 'delete-request', id }]);
        else if (action === 'edit') await this._editRequest(id);
    }

    async _editRequest(id) {
        const doc = this.result && this.result.doc;
        const list = doc && Array.isArray(doc.requests) ? doc.requests : [];
        const i = list.findIndex((q) => q && q.id === id);
        if (i < 0) return;
        const q = list[i];
        const text = await this._requestDialog({ about: q.quote ? `「${plainQuote(q.quote)}」` : q.target, value: q.text || '', edit: true });
        if (text == null || text === q.text) return;
        await this._applyOps([{ op: 'set-doc', path: `requests.${i}.text`, value: text }]);
    }

    _openRequests(on) {
        this.requestsPanel.hidden = !on;
        this._syncSide();
        this._renderRequests();
    }

    _renderRequests() {
        if (!this.requestsBtn) return;
        const all = this._requests();
        const open = all.filter((q) => q.status === 'open').length;
        this.requestsBtn.lastChild.textContent = open ? `${t('Requests')} (${open})` : t('Requests');
        this.requestsBtn.classList.toggle('has-warnings', open > 0);
        if (this.ready) this._postRequests();
        if (this.requestsPanel.hidden) return;
        const head = this._dockHead(this.requestsPanel, all.length ? t('Requests to AI') : t('No requests. Select words and press Ask AI, or press AI on a block handle.'), () => this._openRequests(false));
        const list = document.createElement('ul');
        for (const q of all) {
            const li = document.createElement('li');
            li.className = `jhdoc-problem jhdoc-request is-${q.status === 'open' ? 'open' : 'done'}`;
            const msg = document.createElement('span');
            msg.className = 'jhdoc-problem-msg';
            msg.textContent = (q.quote ? `「${plainQuote(q.quote)}」 ` : '') + q.text + (q.reply ? `  →  ${q.reply}` : '');
            const where = document.createElement('span');
            where.className = 'jhdoc-problem-where';
            where.textContent = `${q.target}${q.field ? '.' + q.field : ''} · ${q.status === 'open' ? t('open') : t('done')}`;
            const acts = document.createElement('span');
            acts.className = 'jhdoc-request-acts';
            acts.append(this._button(t('Edit'), null, (e) => { e.stopPropagation(); this._editRequest(q.id); }, t('Change what this request asks')));
            if (q.status === 'open') acts.append(this._button(t('Done'), null, (e) => { e.stopPropagation(); this._applyOps([{ op: 'resolve-request', id: q.id }]); }, t('Mark this request as done')));
            const del = this._button('', 'close', (e) => { e.stopPropagation(); this._applyOps([{ op: 'delete-request', id: q.id }]); }, t('Delete this request'));
            del.classList.add('icon-only');
            acts.append(del);
            li.append(iconEl(q.status === 'open' ? 'sparkles' : 'check', { size: 12 }), msg, where, acts);
            li.title = t('Show the block. Double-click to edit the request.');
            li.onclick = () => this.highlight(q.target);
            li.ondblclick = (e) => { e.preventDefault(); this._editRequest(q.id); };
            list.append(li);
        }
        this._body(this.requestsPanel).replaceChildren(head, list);
    }

    // -----------------------------------------------------------------
    // ブロックの外の値 (表紙の題・文書番号・日付・作成者、改訂履歴の日付・作成者・内容)
    // -----------------------------------------------------------------

    _docEditStart(path) {
        const doc = this.result && this.result.doc;
        const value = doc ? fieldValue(doc, path) : undefined;
        if (typeof value !== 'string' && value != null) {
            this._post({ type: 'edit-refused' });
            if (window.showToast) window.showToast(t('This text cannot be changed here. Change it in the source.'));
            return;
        }
        // 日付は書き方を空の枠に薄く出す (今日の日付を例に)
        const hint = /(^|\.)date$/.test(path) ? `YYYY-MM-DD (${localDate()})` : /^meta\.revisions\.\d+\.summary$/.test(path) ? t('What changed in this version') : '';
        this._post({ type: 'edit-value', doc: path, value: value == null ? '' : value, hint });
    }

    /** 改訂を足す: 版を 1 つ上げ、改訂履歴の先頭に今日の行を入れて、内容を書き始める */
    async _addRevision(doc) {
        const meta = doc.meta || {};
        const revs = Array.isArray(meta.revisions) ? meta.revisions : [];
        const author = meta.author || (revs[0] && revs[0].author);
        const op = { op: 'bump', date: localDate(), summary: '', ...(author ? { author } : {}) };
        if (!revs.length && meta.version) op.version = meta.version; // 最初の行は、今の版のこと
        if (!await this._applyOps([op])) return null;
        const focus = { doc: 'meta.revisions.0.summary' };
        if (meta.status && meta.status !== 'draft') { // 透かしが変わると枠を読み直すので、そのあとで書き始める
            this._focusAfter = focus;
            if (window.showToast) window.showToast(t('A new version starts as a draft.'));
        }
        return { ok: true, focus };
    }

    async _docEditCommit(path, value) {
        const doc = this.result && this.result.doc;
        const old = doc ? fieldValue(doc, path) : undefined;
        if (old == null && value === '') { this._rebuild(); return; }
        if (path === 'meta.title' && !value.trim()) { this._rebuild(); return; } // 題は空にできない。元の題に戻す
        // 空にしたら、そのキーを消す (作成者・副題など書かなくてよい値)。題のように必要な値は検証が止める
        // 当たらなかったら (検証の誤りなど)、直す前の表示に戻す
        const keep = /^meta\.revisions\.\d+\.summary$/.test(path); // 改訂の内容は要るキーなので、空のまま残す
        if (!await this._applyOps([{ op: 'set-doc', path, value: value === '' && !keep ? null : value }])) this._rebuild();
        else if (path === 'meta.title') this._nameAfter(value);
    }

    /** 原文の書き換えを Undo 履歴に積み、バッファともう一方のペインに反映して描き直す */
    _commit(change) {
        if (!change) { this._rebuild(); return; }
        this.file.content = recordSourceEdit(this.file, this.pane, change);
        if (this.options.onDocChanged) this.options.onDocChanged(this.file, change, this);
        this._markDirty();
        this._rebuild();
    }

    undo() { this._undo(false); }

    redo() { this._undo(true); }

    _undo(redoIt) {
        const before = this.file.content || '';
        const r = undoSourceEdit(this.file, this.pane, redoIt);
        if (!r) return;
        this.file.content = r.source;
        const change = minimalChange(before, r.source);
        if (change && this.options.onDocChanged) this.options.onDocChanged(this.file, change, this);
        this._markDirty();
        this._rebuild();
    }

    _markDirty() {
        const dirty = !isAtSavedState(this.file);
        if (this.file.isDirty !== dirty) {
            this.file.isDirty = dirty;
            if (this.options.renderTabs) this.options.renderTabs();
        }
        if (this.options.updateStatusBar) this.options.updateStatusBar();
    }

    async _save() {
        if (this.options.saveFile) await this.options.saveFile();
    }

    /** もう一方のペイン (同じファイルのテキスト表示) での入力 */
    applyRemoteChanges() {
        clearTimeout(this._remoteTimer);
        this._remoteTimer = setTimeout(() => this._rebuild(), 300);
    }

    // -----------------------------------------------------------------
    // 変更点
    // -----------------------------------------------------------------

    /** 変更点: この画面に印を付けるか、前の版と並べて開く。印を付けているときに押すと、印を消す */
    _openChanges() {
        if (this.state.compare) { this._setCompare(false); return; }
        const r = this.compareBtn.getBoundingClientRect();
        ContextMenu.show({ preventDefault() {}, stopPropagation() {}, pageX: r.left, pageY: r.bottom + 4 }, [
            { icon: 'compare', label: t('Side by side with the last commit'), action: () => this._openDiff() },
            { icon: 'pencil', label: t('Mark the changes in this view'), action: () => this._setCompare(true) },
        ]);
    }

    /** 前のコミットと今のバッファを、比べる画面で開く */
    async _openDiff() {
        const file = this.file;
        const head = file.path ? await headVersion(file.path) : null;
        if (head == null) { if (window.showToast) window.showToast(t('No earlier version in git (the file is not committed yet).')); return; }
        if (!window.app || typeof window.app.openMergeTab !== 'function') return;
        const name = String(file.path).split(/[\\/]/).pop();
        window.app.openMergeTab({
            id: `jhdoc:${file.path}`,
            title: `Diff: ${name}`,
            path: file.path,
            left: { label: `${name} (HEAD)`, text: head, reload: () => headVersion(file.path) },
            right: { label: name, text: file.content || '', writable: true, target: { kind: 'buffer', file } },
        });
    }

    _setCompare(on) {
        this.state.compare = !!on;
        // HEAD は開くたびに読み直す (コミットしたあとで比べ直せるように)
        if (on) this.file._jhdocHead = undefined;
        this._warnedNoHead = false;
        this._syncButtons();
        this._rebuild();
    }

    // -----------------------------------------------------------------
    // 書き出し
    // -----------------------------------------------------------------

    _openExport() {
        const r = this.exportBtn.getBoundingClientRect();
        ContextMenu.show({ preventDefault() {}, stopPropagation() {}, pageX: r.left, pageY: r.bottom + 4 }, [
            { icon: 'file-code', label: t('HTML (one file, opens in any browser)'), action: () => this._export('html') },
            { icon: 'file-text', label: t('PDF'), action: () => this._export('pdf') },
        ]);
    }

    /** 横にある書き出し済みの HTML が、今の (保存した) 原文より古いかを調べ、ボタンに印を付ける */
    async _checkExport() {
        const file = this.file;
        if (!file || !file.path || !this.exportBtn) return;
        let state = null;
        try {
            const { exists, readFileText } = await import('../utils/FileSystem.js');
            const out = exportPath(file.path, 'html');
            if (await exists(out)) state = exportState(file.content || '', await readFileText(out) || '');
        } catch (_) { /* 読めなければ印を付けない */ }
        if (this.file !== file || !this.exportBtn) return;
        const old = !!(state && state.stale);
        this.exportBtn.classList.toggle('is-stale', old);
        this.exportBtn.title = old ? t('The exported HTML is older than this document. Export it again.') : t('Write an HTML or PDF file next to this document');
    }

    async _export(kind) {
        const file = this.file;
        const toast = (text) => { if (window.showToast) window.showToast(text); };
        if (!file.path) { toast(t('Save the file first.')); return; }
        const r = await buildExport(file.content || '', file.path);
        if (!r.html) {
            this._openProblems(true);
            toast(t('The document has errors, so it was not exported.'));
            return;
        }
        const out = exportPath(file.path, kind);
        const name = out.split(/[\\/]/).pop();
        try {
            const { exists, readFileText, writeFile } = await import('../utils/FileSystem.js');
            if (await exists(out)) {
                // 前に書き出した HTML は、そのまま新しくする。ブラウザで直した文言が残っているとき・JH Doc のものでないときは聞く
                const state = kind === 'html' ? exportState('', await readFileText(out) || '') : { edits: 0 };
                const left = state && state.edits ? (await mergeHtmlEdits(file.content || '', await readFileText(out))) : null;
                const pending = left ? left.applied + left.skipped.length : 0;
                if (!state || pending) {
                    const { showConfirm } = await import('../ui/Dialog.js');
                    const ok = await showConfirm(pending
                        ? t('{name} has {n} texts edited in the browser that are not in this document. Exporting discards them. To keep them, cancel and open {name} in the editor.', { name, n: pending })
                        : t('{name} already exists. Overwrite it?', { name }), {
                        title: t('Export'), okLabel: t('Overwrite'), cancelLabel: t('Cancel'),
                    });
                    if (!ok) return;
                }
            }
            if (kind === 'pdf') {
                toast(t('Writing {name}…', { name }));
                await invoke('export_jhdoc_pdf', { html: r.html, out, slides: !!(r.doc && r.doc.type === 'slides') });
            } else {
                await writeFile(out, r.html);
                this._checkExport();
            }
            toast(t('Exported {name}', { name }));
        } catch (err) {
            toast(t('Could not export {name}: {reason}', { name, reason: String((err && err.message) || err) }));
        }
    }

    // -----------------------------------------------------------------
    // ソース表示との行き来
    // -----------------------------------------------------------------

    /**
     * ソース表示に切り替える。id を渡すとそのブロックの行へ、line を渡すとその行へ
     */
    _showSource({ id = null, line = null } = {}) {
        let target = line;
        if (target == null && id) {
            const src = this.file.content || '';
            const r = blockRanges(src).get(id);
            if (r) target = src.slice(0, r.from).split('\n').length;
        }
        this.file.viewMode = 'text';
        if (this.options.renderEditor) this.options.renderEditor();
        if (this.options.renderTabs) this.options.renderTabs();
        if (target != null && window.app && typeof window.app.goToLine === 'function') window.app.goToLine(target);
    }

    /** ソース表示から来たとき: そのブロックを目立たせる */
    highlight(id) {
        if (!id) return;
        if (this.ready) this._post({ type: 'highlight', id });
        else this._pendingHighlight = id;
    }

    /** ほかの資料の 02-spec.html#id から来たとき */
    goToAnchor(id) { this.highlight(id); }

    focus() {
        if (this.frame) this.frame.focus();
    }

    getDiagnostics() {
        if (!this.result) return [];
        const { errors, warnings, src } = this.result;
        const ranges = blockRanges(src);
        const toDiag = (p, severity) => {
            const r = problemRange(src, p, ranges);
            const before = src.slice(0, r.from).split('\n');
            return { line: before.length - 1, character: before[before.length - 1].length, severity, message: problemText(p), source: 'JH Doc' };
        };
        return [...errors.map((p) => toDiag(p, 1)), ...warnings.map((p) => toDiag(p, 2))];
    }

    destroy() {
        this._seq++;
        clearTimeout(this._remoteTimer);
        window.removeEventListener('message', this._onMessage);
        window.removeEventListener('editor:file-saved', this._onSaved);
        window.removeEventListener('themeChanged', this._onThemeChanged);
        window.removeEventListener('fontSettingsChanged', this._onThemeChanged);
        window.removeEventListener('jhdoc:look', this._onThemeChanged);
        this.exportBtn = null;
        this.frame = null;
        this.editBtn = null;
        this.compareBtn = null;
        this.statusBtn = null;
        this.problems = null;
        this.requestsPanel = null;
        this.requestsBtn = null;
        this.lookPanel = null;
        this.lookBtn = null;
        this.dataPanel = null;
        this.banner = null;
    }
}
