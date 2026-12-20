/**
 * JhDocSlideParts.js — スライドの中に部品を足す・未記入の所を部品に替える操作の組み立て。
 *
 * スライド型の文書では、最上位に置けるのは slide だけ。スライドを選んで「足す」を押したときは、
 * 次の 1 枚 (slide) と、そのスライドの中に入れる部品の両方から選べるようにする (JhDocHost の partChoices の into)。
 * DOM にも原文にも触らない。
 */

/** スライドに、あとから書き足せる欄 (レイアウトごと)。発表者ノートは画面に出ないので入れない */
const SLIDE_FIELDS = {
    title: ['eyebrow', 'title', 'subtitle', 'meta'],
    section: ['eyebrow', 'title', 'subtitle'],
    end: ['title', 'subtitle'],
    normal: ['title'],
    center: ['title'],
};

/** まだ書いていない欄で、その場で書き始めてよいものか */
export function isSlideField(block, field) {
    return !!block && block.part === 'slide' && (SLIDE_FIELDS[block.layout || 'normal'] || []).includes(field);
}

/** 部品 def を、親のブロック parent の中に置けるか (最上位だけの部品・親を選ぶ部品で絞る) */
export function fitsInside(def, parent) {
    return !def.topOnly && (!def.parents || def.parents.includes(parent.part));
}

/**
 * 選んだ部品を入れる操作。
 * @param {{ id: string, place: object, into?: boolean, fill?: boolean }} at
 *   into: id のスライドの中の最後に入れる。fill: id のブロック (未記入の所) と入れ替える。どちらでもなければ id の後ろ
 */
export function addPartOp(block, { id, place, into = false, fill = false }) {
    if (fill) return { op: 'replace', id, block: { ...block, id } }; // id は変えない (ほかの所からの参照が切れないように)
    if (into) return { op: 'insert', block, parent: id, slot: 'children' };
    const where = place.parent ? { parent: place.parent.id, slot: place.slot } : {};
    return { op: 'insert', block, ...where, after: id };
}

/** 部品の見本を描く文書。slide は文書型に置けないので、スライド 1 枚だけの文書にする */
export function previewDoc(block, cur, title) {
    const type = block.part === 'slide' ? 'slides' : 'document';
    return {
        jhdoc: 1, type, catalog: 1, meta: { title }, theme: cur.theme || { base: 'default' },
        ...(cur.assets ? { assets: cur.assets } : {}), body: [block],
    };
}
