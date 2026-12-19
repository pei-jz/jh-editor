/**
 * JhDocDataPanel.js — 図・グラフのブロックのデータを、表の形で直す画面 (JH Doc 表示の下の枠)。
 *
 * 形は utils/JhDocData.js が部品の schema から作る。ここは入力の枠を並べ、
 * 変えた値を patch の set にして onOps に渡すだけ (書き込みと描き直しは JhDocView)。
 * 動く場面 (scene) の場面は、物の列で「どこにあるか」を選ぶ表にする (計算は utils/JhDocScene.js)。
 * 描き直すたびに作り直すので、入力していた枠は data-path で探してフォーカスを戻す。
 */
import { t } from '../utils/I18n.js';
import { iconEl } from './Icons.js';
import { dataModel, visibleModel, cellText, cellOp, rowOp } from '../utils/JhDocData.js';
import { GONE, namesOf, sceneTable, sceneOps } from '../utils/JhDocScene.js';

let listSeq = 0;

/** 欄と値を、画面の言葉で出す部品。ほかの部品はデータのキーのまま出す */
const NAMED = ['scene', 'timeline'];
const fieldNames = () => ({
    places: t('Places'), items: t('Moving things'), scenes: t('Scenes'), id: 'ID', label: t('Name'), text: t('Small note'), kind: t('Kind'), tone: t('Color'),
    when: t('When'), status: t('Status'), view: t('Layout'),
});
const valueNames = () => ({
    user: t('Person'), screen: t('Screen'), server: t('Server'), db: t('Data store'), queue: t('Queue'), ext: t('External service'), file: t('Paper document'),
    mail: t('Mail'), card: t('Payment card'), box: t('Goods'), key: t('Key'),
    wait: t('Waiting'), active: t('In progress'), done: t('Completed'), error: t('Failed'), now: t('Now'), col: t('Vertical'), row: t('Horizontal'),
});

/**
 * @param {HTMLElement} body  中身を入れる枠 (中身は置き換える)
 * @param {{ block: object, def: object, onOps: (ops: object[]) => void, all?: boolean, onToggleAll?: () => void }} o
 * @returns {boolean} 表にできたか
 */
export function renderDataPanel(body, { block, def, onOps, all = false, onToggleAll = null }) {
    const active = document.activeElement;
    const focusPath = active && body.contains(active) ? active.getAttribute('data-path') : null;
    const full = dataModel(def, block);
    if (!full) { body.replaceChildren(); return false; }
    const model = visibleModel(full, all);
    const id = block.id;
    const data = block;
    const isScene = block.part === 'scene';
    const named = NAMED.includes(block.part);
    const fields = { ...fieldNames(), ...(isScene ? {} : { items: t('Items') }) };
    const values = valueNames();
    const fieldName = (key) => (named && fields[key]) || key;
    const valueName = (v) => (named && values[v]) || v;
    /** 行を足す・消す・動かす。場面の部品では、ほかの所の指し先も合わせて直す */
    const rowOps = (list, action, i) => {
        if (isScene) return sceneOps(block, { type: action, list: list.key, index: i }, t('New item'));
        const op = rowOp(id, list, action, i, data, t('New item'));
        return op ? [op] : [];
    };
    const runRow = (list, action, i) => { const ops = rowOps(list, action, i); if (ops.length) onOps(ops); };

    const input = (col, value, path, onCommit, list) => {
        let el;
        if (col.kind === 'enum') {
            el = document.createElement('select');
            const opts = [...(col.required ? [] : [['', '-']]), ...col.values.map((v) => [v, valueName(v)])];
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
    /** 絵だけの小さいボタン */
    const picBtn = (name, title, onClick) => {
        const b = iconBtn('', title, onClick);
        b.classList.add('is-icon');
        b.setAttribute('aria-label', title);
        b.append(iconEl(name, { size: 14 }));
        return b;
    };
    /** 見出しと件数 */
    const listTitle = (list) => {
        const e = document.createElement('div');
        e.className = 'jhdoc-data-title';
        const n = document.createElement('span');
        n.textContent = String(list.rows.length);
        e.append(fieldName(list.key), n);
        return e;
    };
    const addBtn = (list) => {
        const add = iconBtn(`+ ${t('Add a row')}`, t('Add a row'), () => runRow(list, 'add', null));
        add.classList.add('jhdoc-data-add');
        add.disabled = list.rows.length >= list.max;
        return add;
    };
    const rowActions = (list, i) => {
        const act = document.createElement('td');
        act.className = 'jhdoc-data-actions';
        const run = (action) => () => runRow(list, action, i);
        const btns = [picBtn('arrow-up', t('Move up'), run('up')), picBtn('arrow-down', t('Move down'), run('down')),
            picBtn('plus', t('Add a row below'), run('add')), picBtn('close', t('Delete this row'), run('del'))];
        btns[0].disabled = i === 0;
        btns[1].disabled = i === list.rows.length - 1;
        btns[2].disabled = list.rows.length >= list.max;
        btns[3].disabled = list.rows.length <= list.min;
        act.append(...btns);
        return act;
    };
    const hintEl = (text) => {
        const e = document.createElement('div');
        e.className = 'jhdoc-look-hint';
        e.textContent = text;
        return e;
    };
    const headRow = (cells) => {
        const tr = document.createElement('tr');
        for (const c of cells) { const th = document.createElement('th'); th.textContent = c; tr.append(th); }
        return tr;
    };

    /** 場面の表: 説明と、物ごとの場所。下の段に、状態の変化と吹き出し */
    const scenesTable = (list) => {
        const items = namesOf(block.items);
        const places = namesOf(block.places);
        const placeName = (pid) => (places.find((p) => p.id === pid) || { name: pid }).name;
        const go = (action) => onOps(sceneOps(block, action));
        const select = (path, opts, value, title, onPick) => {
            const el = document.createElement('select');
            for (const [v, label, off] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = label; o.disabled = !!off; el.append(o); }
            el.value = value;
            el.className = 'jhdoc-data-input';
            el.title = title;
            el.setAttribute('aria-label', title);
            el.setAttribute('data-path', path);
            el.onchange = () => onPick(el.value);
            return el;
        };
        const words = (path, value, title, max, onCommit) => {
            const el = input({ kind: 'text' }, value, path, onCommit);
            el.maxLength = max;
            el.title = title;
            el.setAttribute('aria-label', title);
            return el;
        };
        const table = document.createElement('table');
        table.className = 'jhdoc-data-table jhdoc-data-scenes';
        table.append(headRow(['', t('What happens'), ...items.map((x) => t('Where is {name}', { name: x.name })), '']));
        sceneTable(block).forEach((s, i) => {
            const tr = document.createElement('tr');
            const cell = (el) => { const td = document.createElement('td'); td.append(el); tr.append(td); return td; };
            cell(String(i + 1)).className = 'jhdoc-data-no';
            cell(input({ key: 'text', kind: 'text' }, s.text, `scenes.${i}.text`, (text) => onOps([cellOp(id, list, i, { key: 'text', kind: 'text' }, text)]))).className = 'jhdoc-data-wide';
            s.cells.forEach((c, n) => {
                // その物が出るのがここだけなら、外す選択肢は選べない (どこにも出ない物は書けない)
                const stay = c.before ? t('Stays at {place}', { place: placeName(c.before) }) : t('Not there');
                const opts = [['', stay, c.only], ...places.map((p) => [p.id, p.name])];
                if (c.before || c.value === GONE) opts.push([GONE, t('Disappears')]);
                const el = select(`scenes.${i}.put.${c.item}`, opts, c.value, c.only ? t('This is the only scene where it appears. To remove it, delete it from the list above.') : t('Where is {name}', { name: items[n].name }),
                    (value) => go({ type: 'where', scene: i, item: c.item, value }));
                if (!c.value) el.classList.add('is-same');
                cell(el);
            });
            tr.append(rowActions(list, i));
            // 下の段
            tr.className = 'jhdoc-data-scene';
            const more = document.createElement('tr');
            const box = document.createElement('td');
            box.colSpan = items.length + 3;
            const line = document.createElement('div');
            line.className = 'jhdoc-data-changes';
            const group = (...els) => { const g = document.createElement('span'); g.className = 'jhdoc-data-change'; g.append(...els); line.append(g); };
            const name = (text) => { const e = document.createElement('span'); e.textContent = text; return e; };
            const free = (all, used, mine) => all.filter((x) => x.id === mine || !used.includes(x.id)).map((x) => [x.id, x.name]);
            const all = [...places, ...items];
            const setIds = s.states.map((x) => x.id);
            const sayIds = s.says.map((x) => x.id);
            const tones = [['', '-'], ...['wait', 'active', 'done', 'error'].map((v) => [v, values[v]])];
            for (const x of s.states) {
                const at = `scenes.${i}.set.${x.id}`;
                group(name(t('State')),
                    select(`${at}.to`, free(all, setIds, x.id), x.id, t('Whose state changes'), (to) => go({ type: 'state', scene: i, id: x.id, to })),
                    words(`${at}.state`, x.state, t('Words for the state'), 16, (state) => go({ type: 'state', scene: i, id: x.id, state })),
                    select(`${at}.tone`, tones, x.tone, t('Color'), (tone) => go({ type: 'state', scene: i, id: x.id, tone })),
                    picBtn('close', t('Remove'), () => go({ type: 'state', scene: i, id: x.id, state: '', tone: '' })));
            }
            for (const x of s.says) {
                const at = `scenes.${i}.say.${x.id}`;
                group(name(t('Speech bubble')),
                    select(`${at}.to`, free(places, sayIds, x.id), x.id, t('Which place speaks'), (to) => go({ type: 'say', scene: i, id: x.id, to })),
                    words(`${at}.text`, x.text, t('Words in the bubble'), 40, (text) => go({ type: 'say', scene: i, id: x.id, text })),
                    picBtn('close', t('Remove'), () => go({ type: 'say', scene: i, id: x.id, text: '' })));
            }
            const quiet = all.find((x) => !setIds.includes(x.id));
            const silent = places.find((x) => !sayIds.includes(x.id));
            if (quiet) line.append(iconBtn(`+ ${t('State')}`, t('Change the state of a place or a thing from this scene on'), () => go({ type: 'state', scene: i, id: quiet.id, state: t('State'), tone: 'active' })));
            if (silent) line.append(iconBtn(`+ ${t('Speech bubble')}`, t('Show a speech bubble in this scene only'), () => go({ type: 'say', scene: i, id: silent.id, text: t('Words') })));
            box.append(line);
            more.append(document.createElement('td'), box);
            box.colSpan = items.length + 2;
            table.append(tr, more);
        });
        return table;
    };

    const parts = [];
    // ブロックに直接書く値 (向き・グラフの種類・単位など)
    if (model.scalars.length) {
        const sec = document.createElement('div');
        sec.className = 'jhdoc-data-scalars';
        for (const col of model.scalars) {
            const l = document.createElement('label');
            l.className = 'jhdoc-data-scalar';
            const name = document.createElement('span');
            name.textContent = fieldName(col.key);
            l.append(name, input({ ...col, required: false }, col.value, col.key, (text) => onOps([cellOp(id, null, null, col, text)])));
            sec.append(l);
        }
        parts.push(sec);
    }
    // 並び (ノード・矢印・レーン・参加者・メッセージ・テーブル・系列など)
    for (const list of model.lists) {
        const sec = document.createElement('div');
        sec.className = 'jhdoc-data-list';
        const title = listTitle(list);
        if (isScene && list.key === 'scenes') {
            sec.append(title, hintEl(t('For each scene, choose where each thing is. It stays there until you move it. A new thing first appears in scene 1.')), scenesTable(list), addBtn(list));
            parts.push(sec);
            continue;
        }
        const table = document.createElement('table');
        table.className = 'jhdoc-data-table';
        if (list.rows.length) table.append(headRow([...list.columns.map((c) => (list.strings ? fieldName(list.key) : fieldName(c.key) + (c.required ? ' *' : ''))), '']));
        list.rows.forEach((row, i) => {
            const tr = document.createElement('tr');
            for (const c of list.columns) {
                const td = document.createElement('td');
                const v = list.strings ? row : row && row[c.key];
                const el = input(c, v, list.strings ? `${list.key}.${i}` : `${list.key}.${i}.${c.key}`,
                    (text) => {
                        const ops = isScene && c.key === 'id' ? sceneOps(block, { type: 'id', list: list.key, index: i, value: text.trim() }) : [cellOp(id, list, i, c, text)];
                        if (ops.length) onOps(ops); else el.value = v;
                    }, list);
                td.append(el);
                if (el._jhList) td.append(el._jhList);
                tr.append(td);
            }
            tr.append(rowActions(list, i));
            table.append(tr);
        });
        sec.append(title, table, addBtn(list));
        parts.push(sec);
    }
    if (onToggleAll && (all || model.hidden)) {
        const more = iconBtn(all ? t('Show the main fields only') : t('Show all fields ({n} more)', { n: model.hidden }), '', onToggleAll);
        more.classList.add('jhdoc-data-add');
        parts.push(more);
    }
    if (full.partial && !isScene) {
        const hint = hintEl(t('Values not listed here (steps, nested items, notes with formatting) are changed in the source.'));
        parts.push(hint);
    }
    body.replaceChildren(...parts);

    if (focusPath) {
        const again = body.querySelector(`[data-path="${focusPath.replace(/["\\]/g, '')}"]`);
        if (again) again.focus();
    }
    return true;
}
