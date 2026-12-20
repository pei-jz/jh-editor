/**
 * JhDocFindHost.js — JH Doc のプレビューの検索の、エディタ側。
 *
 * 探すのも印を付けるのも枠の中 (JhDocFind.frame.js) で、返事は後から来る。
 * 枠を読み直したときは、同じ語で探し直す。
 */
export class JhDocFindHost {
    /**
     * @param {{ post: (m: object) => void, ready: () => boolean, changed: (count: number, index: number) => void }} io
     *   changed: 検索し直したのではなく、文書が変わって件数が変わった
     */
    constructor(io) { this.io = io; this._seq = 0; this.query = null; this._wait = null; this.index = 0; }

    /** @returns {Promise<{ count: number, index: number }|null>} 次の検索に替わったら null */
    find(regex) {
        this._drop();
        this.index = 0;
        this.query = { source: regex.source, flags: regex.flags.includes('g') ? regex.flags : `${regex.flags}g`, seq: ++this._seq };
        return new Promise((done) => {
            this._wait = done;
            if (this.io.ready()) this.io.post({ type: 'find', ...this.query });
        });
    }

    go(index) {
        this.index = index;
        this.io.post({ type: 'find-go', index });
    }

    clear() {
        this._drop();
        if (!this.query) return;
        this.query = null;
        this.io.post({ type: 'find-clear' });
    }

    /** 枠を読み終えた */
    ready() {
        if (this.query) this.io.post({ type: 'find', ...this.query, quiet: !this._wait, index: this.index });
    }

    /** 枠からの返事 */
    found(d) {
        if (!this.query || d.seq !== this.query.seq) return;
        const count = Math.max(0, Number(d.count) || 0), index = Math.max(0, Number(d.index) || 0);
        this.index = index;
        if (d.quiet) { this.io.changed(count, index); return; }
        const done = this._wait;
        this._wait = null;
        if (done) done({ count, index });
    }

    _drop() {
        const done = this._wait;
        this._wait = null;
        if (done) done(null);
    }
}
