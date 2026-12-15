/**
 * JhDocMarks.js — JH Doc を読む人が付けた印 (チェック・手順の完了・入れた値・選んだタブ) を、
 * エディタが覚えておく所。
 *
 * ブラウザで開いた HTML は自分の localStorage に残すが、エディタの中の表示は sandbox の枠で、それに触れない。
 * 枠が postMessage で知らせてきた印を、ファイルごとに分けて残す。原文 (.jhdoc) には書かない。
 * 枠の中身は信用しないので、受け取る形と大きさを絞り、ほかの設定には触れさせない。
 */
const KEY = 'jhdoc_marks';
const MAX_FILES = 100;
const MAX_KEYS = 500;
const MAX_CHARS = 4000;

const untitled = new Map(); // パスのない (未保存の) 文書は、開いている間だけ
const idOf = (path) => String(path || '').replace(/\\/g, '/').toLowerCase();

function readAll() {
    try {
        const list = JSON.parse(localStorage.getItem(KEY) || '[]');
        return Array.isArray(list) ? list.filter((e) => Array.isArray(e) && typeof e[0] === 'string' && e[1] && typeof e[1] === 'object') : [];
    } catch (_) {
        return [];
    }
}

/** このファイルの印 { キー: 値 } */
export function readMarks(path) {
    const id = idOf(path);
    if (!id) return { ...untitled.get('') };
    const hit = readAll().find((e) => e[0] === id);
    return hit ? { ...hit[1] } : {};
}

/** 印を 1 つ残す。value が null なら消す。受け取れない形なら何もしない */
export function writeMark(path, key, value) {
    if (typeof key !== 'string' || !key || key.length > 300) return;
    if (value !== null && (typeof value !== 'string' || value.length > MAX_CHARS)) return;
    const marks = new Map(Object.entries(readMarks(path)));
    if (value === null) marks.delete(key); else marks.set(key, value);
    if (marks.size > MAX_KEYS) return;
    const next = Object.fromEntries(marks);
    const id = idOf(path);
    if (!id) { untitled.set('', next); return; }
    // 新しく触ったファイルを先頭に。古いものから捨てる
    const rest = readAll().filter((e) => e[0] !== id);
    const list = marks.size ? [[id, next], ...rest] : rest;
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_FILES))); } catch (_) { /* いっぱいなら残さない */ }
}
