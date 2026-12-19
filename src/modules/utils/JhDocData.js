/**
 * JhDocData.js — 図・グラフの部品 (diagram / swimlane / seq-diagram / er-diagram / chart) のデータを、
 * 表の形で直すための下ごしらえ。DOM は使わない (画面は ui/JhDocDataPanel.js)。
 *
 * 部品 (part.json に dataPanel: true があるもの) の schema から、次の形を作る:
 *   scalars  ブロックに直接書く値 (direction・type・unit など)
 *   lists    ブロックに直接書く配列。項目が文字なら 1 列、オブジェクトなら値の欄を列にする
 * 入れ子の配列 (グラフの数の並び・ER の列の名前) は「a, b, c」の 1 つの欄にする。
 * 文字とオブジェクトが混ざる並び (ER の列に型や pk を書いたもの) は、ソースで直す欄として読むだけにする。
 *
 * 書き込みは、ほかの編集と同じ patch の set (field は nodes.1.label のような道筋)。
 * null を入れるとキーを消し、配列の項目なら詰める (patch の決まり)。
 */

/** $ref (#/$defs/名前) をたどる */
function resolve(s, root) {
    let cur = s;
    for (let i = 0; cur && cur.$ref && i < 8; i++) {
        const name = String(cur.$ref).replace(/^#\/\$defs\//, '');
        cur = root && root.$defs ? root.$defs[name] : null;
    }
    return cur || {};
}

/** 1 つの値の欄の種類。直せない形なら null */
function kindOf(s0, root) {
    const s = resolve(s0, root);
    if (Array.isArray(s.enum)) return { kind: 'enum', values: s.enum.map(String) };
    if (s.type === 'string') return { kind: 'text' };
    // 文字でも数でも書ける欄 (年表の時期)
    if (Array.isArray(s.anyOf) && s.anyOf.every((x) => ['string', 'number', 'integer'].includes(resolve(x, root).type))) return { kind: 'text' };
    if (s.type === 'number' || s.type === 'integer') return { kind: 'number' };
    if (s.type === 'boolean') return { kind: 'bool' };
    if (s.type === 'array') {
        const it = resolve(s.items, root);
        if ([].concat(it.type).some((x) => x === 'number' || x === 'integer')) return { kind: 'list', item: 'number' }; // グラフの値は、抜け (null) も書ける
        if (it.type === 'string') return { kind: 'list', item: 'text' };
        // 文字かオブジェクト (ER の列): 全部が文字のときだけ直せる
        if (Array.isArray(it.anyOf) && it.anyOf.some((x) => resolve(x, root).type === 'string')) return { kind: 'list', item: 'text', mixed: true };
    }
    return null;
}

/** データの表で直す部品の schema。そうでない部品なら null */
export function dataSchema(def) {
    return def && def.dataPanel && def.schema && def.schema.properties ? def.schema : null;
}

/** データの表で直せる部品か */
export function hasDataPanel(def) {
    return !!dataSchema(def);
}

// 項目の名前に使うキー (ほかの欄から指される値)
const ID_KEYS = ['id', 'name'];
// 指す側の欄と、指される並び
const REF_LISTS = { lane: ['lanes'] };
const ENTITY_LISTS = ['nodes', 'participants', 'tables'];

/**
 * 配列の schema と値から、表の形 (lists の 1 つ) を作る。直せない形なら null。
 * 形が何通りかあるオブジェクト (今の部品にはないが、自作の形を足しても読めるように) は、欄を合わせた 1 つの表にする。
 * どの欄も必須にはせず、足す行は最初の形の必須の欄で始める
 */
function buildList(key, p, value, root, { mixed = false } = {}) {
    const it = resolve(p.items, root);
    const rows = Array.isArray(value) ? value : [];
    // 文字か { text, ... } のどちらでも書ける並び (箇条書きの項目など)。項目の操作でだけ使う
    if (mixed && Array.isArray(it.anyOf)) {
        const bs = it.anyOf.map((b) => resolve(b, root));
        const obj = bs.find((b) => b.type === 'object' && b.properties);
        if (obj && bs.some((b) => b.type === 'string')) {
            const columns = Object.entries(obj.properties).map(([ck, cs]) => ({ key: ck, ...(kindOf(cs, root) || { kind: 'other' }), required: (obj.required || []).includes(ck) }));
            return { key, strings: false, mixed: true, columns, rows, starts: [] };
        }
    }
    if (it.type === 'string' || it.type === 'number' || it.type === 'integer' || Array.isArray(it.enum)) {
        const k = kindOf(it, root);
        return k ? { key, strings: true, columns: [{ key: '', ...k, required: true }], rows, starts: [] } : null;
    }
    const branches = Array.isArray(it.anyOf) ? it.anyOf.map((b) => resolve(b, root)) : [it];
    if (!branches.every((b) => b.type === 'object' && b.properties)) return null;
    const req = branches.length === 1 ? (it.required || []) : [];
    const columns = [];
    let partial = false; // 表に出せない欄がある
    for (const b of branches) {
        for (const [ck, cs] of Object.entries(b.properties)) {
            if (columns.some((c) => c.key === ck)) continue;
            const k = kindOf(cs, root);
            if (k) columns.push({ key: ck, ...k, required: req.includes(ck), auto: resolve(cs, root)['x-jh-auto'] === true });
            else partial = true;
        }
    }
    const starts = branches.length > 1 ? (branches[0].required || []) : [];
    return columns.length ? { key, strings: false, columns, rows, starts, partial, min: p.minItems || 0, max: p.maxItems || Infinity } : null;
}

/**
 * data を表の形にする。
 * @returns {{ scalars: object[], lists: object[] } | null}
 *   lists[i] = { key, strings, item?, columns: [{ key, kind, values?, item?, mixed?, required }], rows, refs }
 */
export function dataModel(def, data) {
    const ds = dataSchema(def);
    if (!ds) return null;
    const root = def.schema;
    const d = data && typeof data === 'object' ? data : {};
    const scalars = [];
    const lists = [];
    let partial = false;
    for (const [key, p0] of Object.entries(ds.properties)) {
        const p = resolve(p0, root);
        if (p.type !== 'array') {
            const k = kindOf(p, root);
            if (k) scalars.push({ key, ...k, value: d[key] });
            else partial = true;
            continue;
        }
        const l = buildList(key, p, d[key], root);
        if (l) lists.push(l);
        if (!l || l.partial) partial = true;
    }
    // 指す欄 (from / to / lane) に出す候補
    const idsOf = (name) => {
        const l = lists.find((x) => x.key === name);
        if (!l) return [];
        if (l.strings) return l.rows.filter((v) => typeof v === 'string');
        const idKey = ID_KEYS.find((k) => l.columns.some((c) => c.key === k));
        return idKey ? l.rows.map((r) => r && r[idKey]).filter((v) => typeof v === 'string') : [];
    };
    const entity = ENTITY_LISTS.find((n) => lists.some((l) => l.key === n));
    for (const l of lists) {
        l.refs = {};
        for (const c of l.columns) {
            if (REF_LISTS[c.key]) l.refs[c.key] = REF_LISTS[c.key].flatMap(idsOf);
            else if ((c.key === 'from' || c.key === 'to') && entity && entity !== l.key) l.refs[c.key] = idsOf(entity);
        }
    }
    return { scalars, lists, partial };
}

/** 欄の値を、入力の枠に出す文字にする。直せない値なら { text, readOnly: true } */
export function cellText(col, v) {
    if (v == null) return { text: '' };
    if (col.kind === 'list') {
        if (!Array.isArray(v)) return { text: '', readOnly: true };
        if (v.some((x) => x !== null && typeof x === 'object')) {
            return { text: v.map((x) => (x && typeof x === 'object' ? x.name || '?' : String(x))).join(', '), readOnly: true };
        }
        return { text: v.map((x) => (x === null ? '-' : x)).join(', ') };
    }
    if (typeof v === 'object') return { text: JSON.stringify(v), readOnly: true };
    return { text: String(v) };
}

/**
 * 入力の枠の文字を、書き込む値にする。空は null (キーを消す)。
 * 数の欄に数でない文字を書いたら、文字のまま返す (検証が誤りとして知らせる)
 */
export function parseCell(col, text) {
    if (col.kind === 'bool') return !!text;
    const s = String(text == null ? '' : text);
    if (col.kind === 'list') {
        const items = s.split(/[,、]/).map((x) => x.trim()).filter(Boolean);
        if (!items.length) return null;
        return col.item === 'number' ? items.map((x) => (x === '-' ? null : /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x)) : items;
    }
    if (s === '') return null;
    if (col.kind === 'number') return /^-?\d+(\.\d+)?$/.test(s.trim()) ? Number(s.trim()) : s;
    return s;
}

// 最初から出す欄 (ほかは値を書いた欄と必須の欄だけ。残りは「全部の欄」で出す)
const MAIN_KEYS = ['id', 'name', 'label', 'from', 'to', 'lane', 'kind', 'type', 'card', 'direction', 'title', 'unit', 'text', 'values', 'when', 'status'];

/**
 * 画面に出す形に絞る。all でなければ、主な欄・必須の欄・値を書いた欄だけにする。
 * hidden は隠した欄の数 (「全部の欄」のボタンに出す)
 */
export function visibleModel(model, all = false) {
    if (!model || all) return { ...model, hidden: 0 };
    let hidden = 0;
    const scalars = model.scalars.filter((c) => {
        const keep = MAIN_KEYS.includes(c.key) || c.value !== undefined;
        if (!keep) hidden++;
        return keep;
    });
    const lists = model.lists.map((l) => {
        if (l.strings) return l;
        const columns = l.columns.filter((c) => {
            const keep = c.required && !c.auto || MAIN_KEYS.includes(c.key) && !c.auto || !c.auto && l.rows.some((r) => r && r[c.key] !== undefined);
            if (!keep) hidden++;
            return keep;
        });
        return { ...l, columns };
    });
    return { ...model, scalars, lists, hidden };
}

/** ブロックの中の道筋 (nodes.1.label) */
export function dataPath(list, index, col) {
    return [list, index, col].filter((x) => x !== '' && x != null).join('.');
}

/** 欄を書き換える set。文字の並びの項目は空にしない (消すのは行の × で) */
export function cellOp(id, list, index, col, text) {
    let value = parseCell(col, text);
    if (list && list.strings && value == null) value = '';
    return { op: 'set', id, field: dataPath(list ? list.key : '', index, list && list.strings ? '' : col.key), value };
}

/** data の中で使われている名前 (id / name) */
function usedIds(v, out = new Set()) {
    if (Array.isArray(v)) v.forEach((x) => (typeof x === 'string' ? out.add(x) : usedIds(x, out)));
    else if (v && typeof v === 'object') {
        for (const k of ID_KEYS) if (typeof v[k] === 'string') out.add(v[k]);
        Object.values(v).forEach((x) => { if (x && typeof x === 'object') usedIds(x, out); });
    }
    return out;
}

const SINGULAR = { nodes: 'node', lanes: 'lane', tables: 'table', participants: 'actor', edges: 'edge', messages: 'message', relations: 'rel', items: 'item', places: 'place', steps: 'step', layers: 'layer' };

/** 足す行。必須の欄は埋め、名前は data の中でかぶらないものにする */
export function newRow(list, data, label = 'New') {
    const used = usedIds(data);
    const fresh = () => {
        const base = SINGULAR[String(list.key).split('.').pop()] || 'item';
        let n = list.rows.length + 1;
        while (used.has(`${base}-${n}`)) n++;
        return `${base}-${n}`;
    };
    // 表の行は、列の数だけ空のセル
    if (list.table) return ((data && data.columns) || list.rows[0] || ['']).map(() => '');
    // 文字でも書ける並びは、今の項目がみな文字なら文字で足す
    if (list.mixed && list.rows.every((r) => typeof r === 'string')) return label;
    if (list.strings) {
        const c = list.columns[0];
        if (c.kind === 'number') return 0;
        if (c.kind === 'enum') return c.values[0];
        // 参加者のように名前として指される並びは、かぶらない名前にする
        return ENTITY_LISTS.includes(list.key) ? fresh() : label;
    }
    const row = {};
    for (const c of list.columns) {
        const refs = list.refs && list.refs[c.key];
        const need = c.required || (list.starts || []).includes(c.key);
        if (ID_KEYS.includes(c.key) && (need || c.key === 'id')) row[c.key] = fresh();
        else if (refs && refs.length && need) row[c.key] = c.key === 'to' ? refs[Math.min(1, refs.length - 1)] : refs[0];
        else if (c.key === 'label') row.label = label;
        else if (need) {
            if (c.kind === 'other') continue;
            if (c.kind === 'number') row[c.key] = 0;
            else if (c.kind === 'enum') row[c.key] = c.values[0];
            else if (c.kind === 'bool') row[c.key] = false;
            else if (c.kind === 'list') row[c.key] = c.item === 'number' ? [0] : [label];
            else row[c.key] = label;
        }
    }
    return row;
}

/** 行を足す・消す・上へ・下へ の set */
export function rowOp(id, list, action, index, data, label) {
    const rows = list.rows.slice();
    if (action === 'add') {
        const at = index == null ? rows.length : index + 1;
        rows.splice(at, 0, newRow(list, data, label));
    } else if (action === 'del') {
        return { op: 'set', id, field: dataPath(list.key, index), value: null };
    } else {
        const j = index + (action === 'up' ? -1 : 1);
        if (j < 0 || j >= rows.length) return null;
        [rows[index], rows[j]] = [rows[j], rows[index]];
    }
    return { op: 'set', id, field: dataPath(list.key), value: rows };
}

// ---------------------------------------------------------------------------
// 部品の中の項目 (チェックリストの行・数字の並び・箇条書きの項目など)
// ブロックの欄の道筋 (items.3.text) から、項目の並び (items) と番号 (3) を読み、
// その並びの中だけで足す・消す・動かす。並びの外へは動かさない
// ---------------------------------------------------------------------------

/** ブロックの中の道筋 (items.0.items) の schema */
function schemaAt(def, path) {
    const root = def && def.schema;
    let s = root;
    for (const seg of String(path).split('.')) {
        s = resolve(s, root);
        if (Array.isArray(s.anyOf) && !s.properties && !/^\d+$/.test(seg)) s = s.anyOf.map((b) => resolve(b, root)).find((b) => b.properties) || s;
        if (/^\d+$/.test(seg)) s = s.type === 'array' ? s.items : null;
        else s = s.properties ? s.properties[seg] : null;
        if (!s) return null;
    }
    return resolve(s, root);
}

/** 道筋の値 */
function valueAt(block, path) {
    let v = block;
    for (const seg of String(path).split('.')) v = v == null ? undefined : v[seg];
    return v;
}

/** 欄の道筋 (items.0.items.1.text) → 項目の並びと番号 ({ list: 'items.0.items', index: 1 })。項目でなければ null */
export function itemOf(field) {
    const m = /^(.*[A-Za-z_][\w-]*)\.(\d+)(?:\.|$)/.exec(String(field || ''));
    return m ? { list: m[1], index: Number(m[2]) } : null;
}

/** 並びの道筋から番号を除いた形 (items.0.items → items.items)。プレビューに渡す名前 */
export function listShape(path) {
    return String(path).split('.').filter((x) => !/^\d+$/.test(x)).join('.');
}

/**
 * 部品の中で、項目として足す・消す・動かせる並び。{ 形 (items.items): [真偽の欄 (required など)] }。
 * 表は行 (rows) だけ (列は表の取っ手で足す・消す)。図・グラフ (データの表で直す) は、itemHandles がなければ含めない
 */
export function itemShapes(def) {
    const root = def && def.schema;
    const out = {};
    if (def && def.name === 'table') return { rows: [] };
    if (!root || !root.properties || (def.dataPanel && !def.itemHandles)) return out;
    const walk = (props, prefix, depth) => {
        for (const [k, p0] of Object.entries(props || {})) {
            const p = resolve(p0, root);
            if (p.type !== 'array' || depth > 3) continue;
            let it = resolve(p.items, root);
            const path = prefix ? `${prefix}.${k}` : k;
            if (it.type === 'string') { out[path] = []; continue; }
            // 文字か { text, ... } のどちらでも書ける並び (箇条書き)
            if (Array.isArray(it.anyOf)) it = it.anyOf.map((b) => resolve(b, root)).find((b) => b.type === 'object' && b.properties) || it;
            if (it.type !== 'object' || !it.properties) continue;
            out[path] = Object.entries(it.properties).filter(([, v]) => resolve(v, root).type === 'boolean').map(([n]) => n);
            walk(it.properties, path, depth + 1);
        }
    };
    walk(root.properties, '', 0);
    return out;
}

/** ブロックの中の並びを、表の形 (newRow に渡せる形) にする。なければ null */
export function itemList(def, block, path) {
    // 表の行はセルの並び (名前のない配列) なので、行をそのまま項目にする
    if (def && def.name === 'table' && path === 'rows') {
        return Array.isArray(block && block.rows) ? { key: 'rows', strings: false, table: true, columns: [], rows: block.rows, starts: [], refs: {} } : null;
    }
    const s = schemaAt(def, path);
    if (!s || s.type !== 'array') return null;
    const l = buildList(path, s, valueAt(block, path), def.schema, { mixed: true });
    if (l) l.refs = {};
    return l;
}

/**
 * 項目の操作の set。action: up / down / add / del / move (to: 動かす先の番号) / flag (key: 真偽の欄を切り替える)。
 * 動かせないときは null
 */
export function itemOp(id, list, action, index, { block = null, label = 'New', to = null, key = null } = {}) {
    const rows = list.rows.slice();
    if (action === 'del') return { op: 'set', id, field: `${list.key}.${index}`, value: null };
    if (action === 'flag') {
        const row = rows[index];
        if (!row || typeof row !== 'object' || !key) return null;
        return { op: 'set', id, field: `${list.key}.${index}.${key}`, value: row[key] ? null : true };
    }
    if (action === 'add') {
        rows.splice(index == null ? rows.length : index + 1, 0, newRow(list, block || {}, label));
    } else {
        const j = action === 'move' ? to : index + (action === 'up' ? -1 : 1);
        if (j == null || j < 0 || j >= rows.length || j === index) return null;
        const [it] = rows.splice(index, 1);
        rows.splice(j, 0, it);
    }
    return { op: 'set', id, field: list.key, value: rows };
}

/**
 * 図の上でクリックした文字 (ノード・矢印のラベル) の、ブロックの中の場所と今の値。
 * node はノードの id (図の data-id。業務フローのノードとレーン、シーケンス図の参加者も)、edge は矢印の番号 (図の data-idx)、
 * from / to は業務フローの矢印の両端、msg はシーケンス図のメッセージの番号。
 * ノードは data の中を深くたどって id (なければ name) で探す。矢印は入れ子のない図だけ
 * (入れ子の図の番号は、開いている階層の中の番号なので、data の場所に戻せない)。
 * 見つからなければ null (データの表で直してもらう)
 * @returns {{ field: string, value: string } | null}
 */
export function figureLabel(data, { node = null, edge = null, from = null, to = null, msg = null } = {}) {
    if (!data || typeof data !== 'object') return null;
    // 業務フローの矢印 (どの矢印かは from と to で分かる)
    if (from != null && to != null) {
        const i = Array.isArray(data.edges) ? data.edges.findIndex((e) => e && e.from === from && e.to === to) : -1;
        return i < 0 ? null : { field: `edges.${i}.label`, value: typeof data.edges[i].label === 'string' ? data.edges[i].label : '' };
    }
    // シーケンス図のメッセージ
    if (msg != null) {
        const i = Number(msg);
        const m = Array.isArray(data.messages) && Number.isInteger(i) ? data.messages[i] : null;
        return m && typeof m === 'object' ? { field: `messages.${i}.label`, value: typeof m.label === 'string' ? m.label : '' } : null;
    }
    const label = (obj, base, fallback) => {
        const key = ['label', 'name', 'title'].find((k) => typeof obj[k] === 'string') || 'label';
        return { field: `${base}${key}`, value: typeof obj[key] === 'string' ? obj[key] : fallback };
    };
    if (node != null) {
        const want = String(node);
        const walk = (v, path) => {
            if (Array.isArray(v)) {
                for (let i = 0; i < v.length; i++) { const r = walk(v[i], `${path}${i}.`); if (r) return r; }
            } else if (v && typeof v === 'object') {
                if (v.id === want) return label(v, path, want);
                // name で呼ばれるもの (ER 図の表など) は、名前を変えるとつながりが切れるので、ここでは直さない
                if (v.id == null && v.name === want) return null;
                for (const [k, x] of Object.entries(v)) {
                    if (x && typeof x === 'object') { const r = walk(x, `${path}${k}.`); if (r) return r; }
                }
            }
            return null;
        };
        return walk(data, '');
    }
    if (edge != null) {
        const nested = Array.isArray(data.nodes) && data.nodes.some((n) => n && n.children);
        const key = ['edges', 'relations', 'messages', 'links'].find((k) => Array.isArray(data[k]));
        const i = Number(edge);
        if (nested || !key || !Number.isInteger(i) || !data[key][i] || typeof data[key][i] !== 'object') return null;
        const e = data[key][i];
        return { field: `${key}.${i}.label`, value: typeof e.label === 'string' ? e.label : '' };
    }
    return null;
}

/**
 * ブロックの写し (複製・貼り付け用)。中のブロック (part と id を持つもの) の id は、
 * 文書の中でかぶらない「元の id-copy」「元の id-copy-2」… にする。項目の id (チェックリストの行など) はそのまま
 */
export function freshCopy(block, doc) {
    const used = new Set();
    const collect = (v) => {
        if (Array.isArray(v)) v.forEach(collect);
        else if (v && typeof v === 'object') {
            if (typeof v.id === 'string') used.add(v.id);
            Object.values(v).forEach(collect);
        }
    };
    collect(doc);
    const copy = JSON.parse(JSON.stringify(block));
    const rename = (v) => {
        if (Array.isArray(v)) v.forEach(rename);
        else if (v && typeof v === 'object') {
            if (typeof v.part === 'string' && typeof v.id === 'string') {
                const base = v.id.replace(/-copy(-\d+)?$/, '');
                let id = `${base}-copy`;
                for (let k = 2; used.has(id); k++) id = `${base}-copy-${k}`;
                used.add(id);
                v.id = id;
            }
            Object.values(v).forEach(rename);
        }
    };
    rename(copy);
    return copy;
}

/**
 * 表の行を動かした・足した・消したあとの accentRows (1 から数える行番号)。
 * before / after は行の並び (同じ行は同じもの)。消えた行の印は外す。変わらなければ null
 */
export function remapAccentRows(accent, before, after) {
    if (!Array.isArray(accent) || !accent.length) return null;
    const next = accent.map((n) => after.indexOf(before[n - 1]) + 1).filter((n) => n > 0).sort((a, b) => a - b);
    return JSON.stringify(next) === JSON.stringify(accent) ? null : next;
}

/** 中身を空にしたら、ブロックごと消す文の部品 (本文 text だけの部品) */
const TEXT_PARTS = ['text', 'callout', 'markdown'];

/**
 * 文字を空にして確定したときに消すもの。文の部品の本文ならブロック、箇条書きの項目なら項目。
 * それ以外 (表のセル・図や表の見出し・カードの題など) は null (今までどおり、空の値として扱う)。
 * 項目を消して並びが空になるときは、並びごと (いちばん外の並びならブロックごと) 消す
 * @returns {{ ops: object[], what: 'block' | 'item' } | null}
 */
export function emptyTextOps(block, field) {
    if (!block || typeof field !== 'string') return null;
    if (TEXT_PARTS.includes(block.part) && field === 'text') return { ops: [{ op: 'delete', id: block.id }], what: 'block' };
    if (block.part !== 'list') return null;
    const m = /^((?:items\.\d+\.)*items)\.(\d+)(\.text)?$/.exec(field);
    if (!m) return null;
    const list = m[1];
    const rows = list.split('.').reduce((v, k) => (v == null ? v : v[k]), block);
    if (!Array.isArray(rows)) return null;
    if (rows.length > 1) return { ops: [{ op: 'set', id: block.id, field: `${list}.${m[2]}`, value: null }], what: 'item' };
    if (list === 'items') return { ops: [{ op: 'delete', id: block.id }], what: 'block' };
    return { ops: [{ op: 'set', id: block.id, field: list, value: null }], what: 'item' };
}
