/**
 * JhDocSettingsHost.js — 「部品の設定」のエディタ側。プレビューの枠 (JhDocSettings.frame.js) の頼みに、
 * 今の文書から中身を作って返し、選んだ値を patch の操作にする。
 */
import { findBlock } from './JhDocHost.js';
import { settingOp } from './JhDocPartSettings.js';
import { settingRows } from './JhDocFrameLabels.js';

export class JhDocSettingsHost {
    /**
     * @param {{ result: () => object|null, post: (m: object) => void, realId: (id: string) => string,
     *   queue: (fn: (doc: object) => Promise) => Promise, apply: (ops: object[]) => Promise<boolean> }} io
     */
    constructor(io) { this.io = io; this.open = null; }

    /** 枠で設定を開いた・閉じた (id が null) */
    show(d) {
        this.open = d.id == null ? null : { id: this.io.realId(String(d.id)), x: Number(d.x) || 0, y: Number(d.y) || 0 };
        this.refresh();
    }

    /** 開いていれば、今の値で送り直す (描き直したあと・枠を読み直したあと)。ブロックがなくなっていたら閉じる */
    refresh() {
        if (!this.open) return;
        const r = this.io.result(), block = r && r.doc && findBlock(r.doc, this.open.id);
        const rows = block && r.catalog ? settingRows(block, r.catalog, r.doc.theme && r.doc.theme.parts) : [];
        this.io.post({ type: 'part-settings', ...this.open, title: block ? `${block.part} · ${block.id}` : '', rows });
        if (!rows.length) this.open = null;
    }

    /** 値を選んだ。value が null なら既定に戻す */
    set(d) {
        return this.io.queue(async (doc) => {
            const r = this.io.result(), block = r && findBlock(doc, d.id), op = block && settingOp(block, r.catalog, d.key, d.value);
            if (op && await this.io.apply([op])) return; // 描き直したあとに refresh が送る
            this.refresh();
        });
    }
}
