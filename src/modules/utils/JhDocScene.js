/**
 * JhDocScene.js — 動く場面 (scene 部品) のデータを、エディタの「データ」の表から直すための計算。DOM は使わない。
 *
 * 場面のデータは「その場面で変わること」だけを id で書く (packages/jhdoc/src/scene.js)。人は id を書かずに、
 * 「この物は、この場面でどこにあるか」を選ぶだけにしたいので、次をここで引き受ける:
 *   - 足した物は、すぐ最初の場面に出す (どこにも出ない物は文書の誤りになる)
 *   - 物・場所・場面を消す・並べ替える・id を変えると、それを指している所も直す
 * どの操作も、結果をそのまま保存できる形にして返す。
 */
import { newRow } from './JhDocData.js';

/** 物を消す印 (データでは null) */
export const GONE = '-';

const clone = (v) => JSON.parse(JSON.stringify(v == null ? null : v));
const own = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

/** 同じ名前が 2 つ以上あれば番号を付けて見分ける。[{ id, name }] */
export function namesOf(rows) {
    const all = (rows || []).map((r) => r.label);
    return (rows || []).map((r, i) => {
        const same = all.filter((x) => x === r.label).length > 1;
        return { id: r.id, name: same ? `${r.label} (${all.slice(0, i + 1).filter((x) => x === r.label).length})` : r.label };
    });
}

/**
 * 表に出す形。場面ごとに、物がどこにあるか。
 * before: 前の場面からいる場所 (いなければ null)。value: この場面で選んであるもの ('' は前のまま、GONE は消す)。
 * only: その物が出るのがこの場面だけ (外すと、どこにも出なくなる)
 */
export function sceneTable(data) {
    const now = {};
    const shown = {};
    for (const s of data.scenes || []) for (const [k, to] of Object.entries(s.put || {})) if (to != null) shown[k] = (shown[k] || 0) + 1;
    return (data.scenes || []).map((s) => ({
        text: s.text,
        cells: (data.items || []).map((x) => {
            const put = own(s.put, x.id) ? s.put[x.id] : undefined;
            const cell = { item: x.id, before: now[x.id] || null, value: put === undefined ? '' : put === null ? GONE : put, only: put != null && shown[x.id] === 1 };
            if (put !== undefined) now[x.id] = put;
            return cell;
        }),
        states: Object.entries(s.set || {}).map(([id, v]) => ({ id, state: v.state || '', tone: v.tone || '' })),
        says: Object.entries(s.say || {}).map(([id, text]) => ({ id, text })),
    }));
}

/** 消えた物・場所を指す所を外し、出ていない物を消す指定を外し、どこにも出ない物を最初の場面に出す */
function settle(d, lost = {}) {
    const places = new Set(d.places.map((p) => p.id));
    const items = new Set(d.items.map((x) => x.id));
    const out = new Set();
    const keep = (s, key, ok) => {
        if (!s[key]) return;
        const left = Object.entries(s[key]).filter(([k, v]) => ok(k, v));
        if (left.length) s[key] = Object.fromEntries(left); else delete s[key];
    };
    for (const s of d.scenes) {
        keep(s, 'put', (k, to) => {
            if (!items.has(k)) return false;
            if (to === null) return out.delete(k);
            if (!places.has(to)) return false;
            out.add(k);
            return true;
        });
        keep(s, 'set', (k, v) => (items.has(k) || places.has(k)) && v && (v.state || v.tone));
        keep(s, 'say', (k, v) => places.has(k) && !!v);
    }
    for (const x of d.items) {
        if (!d.places.length || !d.scenes.length || d.scenes.some((s) => s.put && s.put[x.id] != null)) continue;
        const s = d.scenes[Math.min(lost[x.id] || 0, d.scenes.length - 1)];
        s.put = { ...(s.put || {}), [x.id]: d.places[0].id };
    }
    return d;
}

/** 名前 (キー) を変える。並びは保つ */
const renameKey = (o, from, to) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));

/**
 * 操作を当てた新しいデータ ({ places, items, scenes })。
 *   { type: 'add' | 'del' | 'up' | 'down', list, index }   行 (index を省いた add は末尾)
 *   { type: 'id', list, index, value }                     id を変える
 *   { type: 'where', scene, item, value }                  物の場所
 *   { type: 'state', scene, id, to?, state?, tone? } / { type: 'say', scene, id, to?, text? }
 *        状態と吹き出し。to は相手を替える。値を全部空にすると消える
 */
export function sceneEdit(data, a, label = 'New') {
    const d = { places: clone(data.places || []), items: clone(data.items || []), scenes: clone(data.scenes || []) };
    const lost = {};
    const s = d.scenes[a.scene];
    if (a.type === 'where') {
        const before = sceneTable(d)[a.scene].cells.find((c) => c.item === a.item).before;
        const put = { ...(s.put || {}) };
        delete put[a.item]; // 選び直した物は、その場所の下に並ぶ
        if (a.value === GONE) put[a.item] = null;
        else if (a.value && a.value !== before) put[a.item] = a.value;
        s.put = put;
    } else if (a.type === 'state') {
        const v = { ...((s.set || {})[a.id] || {}) };
        for (const k of ['state', 'tone']) if (own(a, k)) { if (a[k]) v[k] = a[k]; else delete v[k]; }
        s.set = { ...(s.set || {}), [a.id]: v };
        if (a.to && a.to !== a.id && !own(s.set, a.to)) s.set = renameKey(s.set, a.id, a.to);
    } else if (a.type === 'say') {
        s.say = { ...(s.say || {}), [a.id]: own(a, 'text') ? a.text : (s.say || {})[a.id] };
        if (a.to && a.to !== a.id && !own(s.say, a.to)) s.say = renameKey(s.say, a.id, a.to);
    } else if (a.type === 'id') {
        const from = d[a.list][a.index].id;
        // 空や、ほかと同じ id にはしない
        if (!a.value || [...d.places, ...d.items].some((x) => x.id === a.value)) return d;
        d[a.list][a.index].id = a.value;
        for (const x of d.scenes) {
            for (const k of ['put', 'set', 'say']) if (x[k]) x[k] = renameKey(x[k], from, a.value);
            if (x.put && a.list === 'places') for (const [k, to] of Object.entries(x.put)) if (to === from) x.put[k] = a.value;
        }
    } else {
        const rows = d[a.list];
        if (a.type === 'add') {
            const columns = a.list === 'scenes' ? [{ key: 'text', kind: 'text', required: true }]
                : [{ key: 'id', kind: 'text', required: true }, { key: 'label', kind: 'text', required: true }];
            rows.splice(a.index == null ? rows.length : a.index + 1, 0, newRow({ key: a.list, rows, columns }, data, label));
        } else if (a.type === 'del') {
            const [gone] = rows.splice(a.index, 1);
            // 場面を消しても、あとの場面の様子は変えない (変わることを次の場面へ移す)
            const next = a.list === 'scenes' ? rows[a.index] : null;
            if (next) for (const k of ['put', 'set']) {
                if (!gone[k]) continue;
                const both = { ...gone[k], ...(next[k] || {}) };
                if (k === 'set') for (const id of Object.keys(both)) both[id] = { ...(gone.set[id] || {}), ...((next.set || {})[id] || {}) };
                next[k] = both;
            }
            if (a.list === 'scenes') for (const k of Object.keys(gone.put || {})) lost[k] = a.index;
        } else {
            const j = a.index + (a.type === 'up' ? -1 : 1);
            if (j < 0 || j >= rows.length) return d;
            [rows[a.index], rows[j]] = [rows[j], rows[a.index]];
        }
    }
    return settle(d, lost);
}

/** 操作を、変わった所だけを書き換える patch の set にする。変わらなければ空 */
export function sceneOps(block, action, label) {
    const next = sceneEdit(block, action, label);
    const ops = [];
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    for (const list of ['places', 'items', 'scenes']) {
        const was = block[list] || [];
        if (same(was, next[list])) continue;
        if (was.length !== next[list].length || action.type === 'up' || action.type === 'down') { ops.push({ op: 'set', id: block.id, field: list, value: next[list] }); continue; }
        next[list].forEach((row, i) => {
            for (const k of new Set([...Object.keys(was[i]), ...Object.keys(row)])) {
                if (!same(was[i][k], row[k])) ops.push({ op: 'set', id: block.id, field: `${list}.${i}.${k}`, value: row[k] === undefined ? null : row[k] });
            }
        });
    }
    return ops;
}
