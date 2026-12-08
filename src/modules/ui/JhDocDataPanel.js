/**
 * JhDocDataPanel.js — 図・グラフのブロックの data を、表の形で直す画面 (JH Doc 表示の下の枠)。
 *
 * 形は utils/JhDocData.js が部品の schema から作る。ここは入力の枠を並べ、
 * 変えた値を patch の set にして onOps に渡すだけ (書き込みと描き直しは JhDocView)。
 * 描き直すたびに作り直すので、入力していた枠は data-path で探してフォーカスを戻す。
 */
import { t } from '../utils/I18n.js';
import { dataModel, visibleModel, cellText, cellOp, rowOp } from '../utils/JhDocData.js';

let listSeq = 0;

/**
 * @param {HTMLElement} body  中身を入れる枠 (中身は置き換える)
 * @param {{ block: object, def: object, onOps: (ops: object[]) => void, all?: boolean, onToggleAll?: () => void }} o
 * @returns {boolean} 表にできたか
 */
export function renderDataPanel(body, { block, def, onOps, all = false, onToggleAll = null }) {
    const active = document.activeElement;
    const focusPath = active && body.contains(active) ? active.getAttribute('data-path') : null;
    const full = dataModel(def, block.data);
    if (!full) { body.replaceChildren(); return false; }
    const model = visibleModel(full, all);
    const id = block.id;
    const data = block.data || {};

    const input = (col, value, path, onCommit, list) => {
        let el;
        if (col.kind === 'enum') {
            el = document.createElement('select');
            const opts = [...(col.required ? [] : [['', '-']]), ...col.values.map((v) => [v, v])];
            for (const [v, label] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = label; el.append(o); }
            el.value = value == null ? '' : String(value);
            el.onchange = () => onCommit(el.value);
        } else if (col.kind === 'bool') {
            el = document.createElement('input');
            el.type = 'checkbox';
            el.checked = !!value;
            el.onchange = () => onCommit(el.checked ? 'true' : '');
        } else {
            el = document.createElement('input');
            el.type = 'text';
            const c = cellText(col, value);
            el.value = c.text;
            if (c.readOnly) { el.readOnly = true; el.title = t('Change this in the source.'); el.classList.add('is-readonly'); }
            const refs = list && list.refs && list.refs[col.key];
            if (refs && refs.length) {
                const dl = document.createElement('datalist');
                dl.id = `jhdoc-data-refs-${++listSeq}`;
                for (const r of refs) { const o = document.createElement('option'); o.value = r; dl.append(o); }
                el.setAttribute('list', dl.id);
                el._jhList = dl;
            }
            const before = el.value;
            el.onchange = () => { if (el.value !== before && !el.readOnly) onCommit(el.value); };
            el.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); el.blur(); } };
        }
        el.className = (el.className ? el.className + ' ' : '') + 'jhdoc-data-input';
        el.setAttribute('data-path', path);
        return el;
    };
    const iconBtn = (text, title, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'jhdoc-data-btn';
        b.textContent = text;
        b.title = title;
        b.onclick = onClick;
        return b;
    };

    const parts = [];
    // data の直下の値 (向き・グラフの種類・単位など)
    if (model.scalars.length) {
        const sec = document.createElement('div');
        sec.className = 'jhdoc-data-scalars';
        for (const col of model.scalars) {
            const l = document.createElement('label');
            l.className = 'jhdoc-data-scalar';
            const name = document.createElement('span');
            name.textContent = col.key;
            l.append(name, input({ ...col, required: false }, col.value, `data.${col.key}`, (text) => onOps([cellOp(id, null, null, col, text)])));
            sec.append(l);
        }
        parts.push(sec);
    }
    // 並び (ノード・矢印・レーン・参加者・メッセージ・テーブル・系列など)
    for (const list of model.lists) {
        const sec = document.createElement('div');
        sec.className = 'jhdoc-data-list';
        const title = document.createElement('div');
        title.className = 'jhdoc-look-title';
        title.textContent = `${list.key} (${list.rows.length})`;
        const table = document.createElement('table');
        table.className = 'jhdoc-data-table';
        const head = document.createElement('tr');
        for (const c of list.columns) {
            const th = document.createElement('th');
            th.textContent = list.strings ? list.key : c.key + (c.required ? ' *' : '');
            head.append(th);
        }
        head.append(document.createElement('th'));
        table.append(head);
        list.rows.forEach((row, i) => {
            const tr = document.createElement('tr');
            for (const c of list.columns) {
                const td = document.createElement('td');
                const v = list.strings ? row : row && row[c.key];
                const el = input(c, v, list.strings ? `data.${list.key}.${i}` : `data.${list.key}.${i}.${c.key}`,
                    (text) => onOps([cellOp(id, list, i, c, text)]), list);
                td.append(el);
                if (el._jhList) td.append(el._jhList);
                tr.append(td);
            }
            const act = document.createElement('td');
            act.className = 'jhdoc-data-actions';
            const run = (action) => { const op = rowOp(id, list, action, i, data, t('New item')); if (op) onOps([op]); };
            act.append(
                iconBtn('↑', t('Move up'), () => run('up')),
                iconBtn('↓', t('Move down'), () => run('down')),
                iconBtn('+', t('Add a row below'), () => run('add')),
                iconBtn('×', t('Delete this row'), () => run('del')),
            );
            tr.append(act);
            table.append(tr);
        });
        const add = iconBtn(`+ ${t('Add a row')}`, t('Add a row'), () => { const op = rowOp(id, list, 'add', null, data, t('New item')); if (op) onOps([op]); });
        add.classList.add('jhdoc-data-add');
        sec.append(title, table, add);
        parts.push(sec);
    }
    if (onToggleAll && (all || model.hidden)) {
        const more = iconBtn(all ? t('Show the main fields only') : t('Show all fields ({n} more)', { n: model.hidden }), '', onToggleAll);
        more.classList.add('jhdoc-data-add');
        parts.push(more);
    }
    const hint = document.createElement('div');
    hint.className = 'jhdoc-look-hint';
    hint.textContent = t('Values not listed here (steps, nested items, notes with formatting) are changed in the source.');
    parts.push(hint);
    body.replaceChildren(...parts);

    if (focusPath) {
        const again = body.querySelector(`[data-path="${focusPath.replace(/["\\]/g, '')}"]`);
        if (again) again.focus();
    }
    return true;
}
