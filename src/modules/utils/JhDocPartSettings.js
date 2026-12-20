/**
 * JhDocPartSettings.js — 部品の設定 (part.json の variants と、スキーマの最上位にある選択肢・真偽) をその場で変える。
 *
 * 部品の名前では分けず、どれもスキーマから作る。自作部品 (x-) は値が文字だけなので、骨組みの中で
 * 選択肢の欄にそのまま差し込んでいる値 (`variant: "{{level}}"`) を、その欄の選択肢から選べるようにする。
 * DOM には触らない。画面に出す言葉は JhDocFrameLabels.js
 */

/** 部品に書ける設定。{ キー: 値の一覧 | 'boolean' } */
export function settingKeys(def) {
    const out = {};
    if (!def) return out;
    if (def.variants && def.variants.length) out.variant = def.variants;
    for (const [k, s] of Object.entries((def.schema && def.schema.properties) || {})) {
        if (s && Array.isArray(s.enum)) out[k] = s.enum;
        else if (s && s.type === 'boolean') out[k] = 'boolean';
    }
    return out;
}

/** 自作部品の値のうち、骨組みの選択肢の欄に差し込むもの。{ 値の名前: 選択肢 } */
function templateKeys(def, catalog) {
    const out = {};
    const visit = (list) => (Array.isArray(list) ? list : []).forEach((b) => {
        for (const [k, values] of Object.entries(settingKeys(catalog.parts.get(b.part)))) {
            const m = /^\{\{(\w+)\}\}$/.exec(typeof b[k] === 'string' ? b[k] : '');
            if (!m || values === 'boolean') continue;
            // 2 か所で使う値は、どちらの欄にも書けるものだけ
            out[m[1]] = out[m[1]] ? out[m[1]].filter((v) => values.includes(v)) : values;
        }
        visit(b.children);
    });
    visit(def.template);
    return out;
}

function keysOf(def, catalog) {
    return def.custom ? { ...settingKeys(def), ...templateKeys(def, catalog) } : settingKeys(def);
}

/** 設定のある部品の名前 (プレビューの右クリックのメニューに「部品の設定」を出すもの) */
export function settableParts(catalog) {
    if (!catalog || !catalog.parts) return [];
    return [...catalog.parts.values()].filter((p) => Object.keys(keysOf(p, catalog)).length).map((p) => p.name);
}

/**
 * ブロックの設定と今の値。
 * @param {object} defaults 部品ごとの既定 (theme.parts)。書いていないときに効く値として示す
 * @returns {Array<{ key, values: Array, value, fallback, required }>} value は書いてある値 (なければ null)
 */
export function partSettings(block, catalog, defaults = null) {
    const def = block && catalog && catalog.parts.get(block.part);
    if (!def) return [];
    const base = (defaults && defaults[block.part]) || {}, need = (def.schema && def.schema.required) || [];
    return Object.entries(keysOf(def, catalog)).map(([key, values]) => ({
        key,
        values: values === 'boolean' ? [true, false] : [...values],
        value: block[key] ?? null,
        fallback: base[key] ?? null,
        required: need.includes(key),
    }));
}

/** 設定を変える操作。value が null なら既定に戻す (キーを消す)。書けない値・変わらない値は null */
export function settingOp(block, catalog, key, value) {
    const s = partSettings(block, catalog).find((x) => x.key === key), next = value ?? null;
    if (!s || s.value === next || (next === null ? s.required : !s.values.includes(next))) return null;
    return { op: 'set', id: block.id, field: key, value: next };
}

/**
 * 記法 (太字など) が効く欄の形 (番号を除いた道筋。箇条書きの中の箇条書きは 4 段まで)。プレビューの書式バーを出す欄
 */
export function formatShapes(def) {
    const root = def && def.schema, out = new Set(def && def.caption ? ['caption'] : []);
    const walk = (s, path, depth) => {
        if (!s || depth > 4) return;
        if (s.$ref) { walk(root.$defs && root.$defs[s.$ref.replace(/^#\/\$defs\//, '')], path, depth + 1); return; }
        if (s['x-jh-format'] === 'inline-markup' && path) out.add(path);
        for (const [k, p] of Object.entries(s.properties || {})) walk(p, path ? `${path}.${k}` : k, depth);
        if (s.items) walk(s.items, path, depth);
        for (const k of ['oneOf', 'anyOf', 'allOf']) for (const p of s[k] || []) walk(p, path, depth);
    };
    walk(root, '', 0);
    return [...out];
}

/** プレビューに渡す「部品/形,…」。未記入の所は、書くと本文の部品になる */
export function formatList(catalog) {
    if (!catalog || !catalog.parts) return '';
    return [...catalog.parts.values()].flatMap((p) => formatShapes(p).map((s) => `${p.name}/${s}`)).concat('placeholder/intent').join(',');
}
