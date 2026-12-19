/**
 * JhDocImages.js — JH Doc に画像と添付のファイルを足す。
 *
 * 文書の中では、ファイルは assets に名前で登録し、部品はその名前で指す。ここでは、選んだ・貼り付けたファイルを
 * 文書の隣のフォルダ (Markdown の画像と同じ assets) に置き、登録する操作 (set-doc) と名前を作る。
 * 文書のフォルダの中にもうあるファイルは、写さずにその場所を指す。
 */
import * as FS from './FileSystem.js';
import { getAssetDirName } from './MarkdownAssets.js';
import { t } from './I18n.js';

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'];
export const FILE_EXT = ['pdf', 'xlsx', 'docx', 'pptx', 'csv', 'tsv', 'txt', 'md', 'json', 'yaml', 'yml', 'xml', 'sql', 'zip'];

const norm = (p) => String(p || '').replace(/\\/g, '/');

/** assets の名前: 英小文字・数字・- だけ。日本語だけの名前は base にする。かぶれば番号を付ける */
export function assetName(file, used = {}, base = 'image') {
    const stem = norm(file).split('/').pop().replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || base;
    let name = stem;
    for (let n = 2; Object.prototype.hasOwnProperty.call(used, name); n++) name = `${stem}-${n}`;
    return name;
}

/** 文書のフォルダから見た相対パス。外なら null */
export function insideDoc(docPath, path) {
    const dir = `${norm(FS.getParentDir(docPath))}/`, p = norm(path);
    return p.toLowerCase().startsWith(dir.toLowerCase()) ? p.slice(dir.length) : null;
}

/** まだない場所 (同じ名前があれば番号を付ける) */
async function freePath(dir, file) {
    const m = /^(.*?)(\.[^.]*)?$/.exec(file);
    for (let n = 1; ; n++) {
        const name = n === 1 ? file : `${m[1]}-${n}${m[2] || ''}`;
        if (!await FS.exists(`${dir}/${name}`)) return name;
    }
}

/**
 * @param {object} doc 今の文書
 * @param {string} docPath 文書のファイル (保存してあること)
 * @param {{ path?: string, blob?: Blob }} src 選んだファイルか、貼り付けた画像
 * @returns {Promise<{ asset: string, label: string, ops: object[] }>}
 */
export async function addAsset(doc, docPath, { path = null, blob = null }, base = 'image') {
    const assets = (doc && doc.assets) || {};
    let rel = path ? insideDoc(docPath, path) : null;
    if (!rel) {
        const folder = getAssetDirName(), dir = `${norm(FS.getParentDir(docPath))}/${folder}`;
        const ext = blob ? ({ 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' }[blob.type] || 'png') : '';
        const stamp = new Date(), p = (n) => String(n).padStart(2, '0');
        const want = path ? norm(path).split('/').pop()
            : `clip-${stamp.getFullYear()}${p(stamp.getMonth() + 1)}${p(stamp.getDate())}-${p(stamp.getHours())}${p(stamp.getMinutes())}${p(stamp.getSeconds())}.${ext}`;
        const name = await freePath(dir, want);
        if (path) { await FS.createDirectory(dir); await FS.copyFile(path, `${dir}/${name}`); } else await FS.writeFileBytes(`${dir}/${name}`, new Uint8Array(await blob.arrayBuffer()));
        rel = `${folder}/${name}`;
    }
    const label = norm(path || rel).split('/').pop().replace(/\.[^.]*$/, '');
    const same = Object.keys(assets).find((k) => norm(assets[k]).toLowerCase() === rel.toLowerCase());
    if (same) return { asset: same, label, ops: [] };
    const asset = assetName(rel, assets, base);
    return { asset, label, ops: [{ op: 'set-doc', path: `assets.${asset}`, value: rel }] };
}

/** ファイルを選ぶ。やめたら null */
export async function pickFile(kind = 'image') {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const path = await open({
        multiple: false, directory: false, title: kind === 'image' ? t('Choose an image') : t('Choose a file to attach'),
        filters: [kind === 'image' ? { name: t('Image'), extensions: IMAGE_EXT } : { name: t('File'), extensions: [...FILE_EXT, ...IMAGE_EXT] }],
    });
    return typeof path === 'string' ? path : null;
}
