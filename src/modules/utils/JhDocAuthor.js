/**
 * JhDocAuthor.js — 新しい JH Doc の始め方と、AI に書いてもらう依頼文。
 *
 * 先にファイルを作り、書く場所を決めてから AI に頼む。AI は J.H AI Agent か、jhdoc の MCP を持つほかの AI で、
 * 書き方は MCP の get_guide が渡す。ここで作るのは「どのファイルに・何を」だけの短い文。
 */
import { t } from './I18n.js';

/** 画面に出す分類と、その中で AI が選ぶひな形 */
export const JHDOC_KINDS = [
    { id: 'document', type: 'document', blueprints: ['design-doc', 'architecture', 'business-flow', 'explainer'] },
    { id: 'work', type: 'document', blueprints: ['procedure', 'checklist', 'review'] },
    { id: 'slides', type: 'slides', blueprints: ['proposal', 'progress-report'] },
];

/** 分類に合うひな形 (同梱のものと、ワークスペースの blueprints/ のもの) */
export function blueprintsOf(kind, all) {
    const k = JHDOC_KINDS.find((x) => x.id === kind) || JHDOC_KINDS[0];
    const known = new Set(JHDOC_KINDS.flatMap((x) => x.blueprints));
    return [
        ...k.blueprints.map((id) => all.find((b) => b.id === id)).filter(Boolean),
        // ワークスペースの独自のものは、型の同じ分類の最初のところに出す
        ...all.filter((b) => !known.has(b.id) && b.type === k.type && JHDOC_KINDS.find((x) => x.type === b.type) === k),
    ];
}

/** 白紙の文書の原文。章も置かず、書き始めると中身ができる */
export function blankDocText(title = t('Untitled')) {
    return `# JH Doc (document)。データだけを書く (HTML / CSS は書けない)。書き方は MCP の get_guide を参照
jhdoc: 1
type: document
catalog: 1
meta:
  title: ${JSON.stringify(String(title))}
  lang: ja
  status: draft
theme:
  base: default
body: []
`;
}

/** 文書の題から、保存するときのファイル名を作る。使えない文字は除く */
export function fileNameFor(title) {
    const name = [...String(title || '')].filter((c) => c >= ' ' && !'\\/:*?"<>|'.includes(c)).join('').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80);
    return name ? `${name}.jhdoc` : '';
}

/**
 * 作ってあるファイルに書いてもらう依頼文
 * @param {{ path: string, request: string, blank?: boolean }} o blank は、まだ何も書いていない文書か
 */
export function writeRequest({ path, request, blank = false }) {
    return [
        `次の JH Doc に書いてください。\n\nファイル: ${path}\n(作成済み。新しいファイルは作らず、ここに書く)`,
        `# 頼みたいこと\n${String(request || '').trim()}`,
        `# 進め方\njhdoc の MCP の get_guide を読み、read_doc で今の中身を確かめてから patch_doc で書く。${blank ? 'まだ白紙なので、読み手に残す要点を 1〜3 個決めてから章を組み立てる (合うひな形は list_blueprints にある)。' : '今ある文は、頼まれた所のほかは残す。'}書き終えたら skim_doc と audit_doc で確かめて直す。`,
        'jhdoc の道具がこのフォルダを扱えないと返したときは、このファイルを直接読み書きする (中身は YAML)。',
    ].join('\n\n');
}
