// ブラウザを起動し、DevTools のメッセージを標準入出力とは別のパイプ 2 本でやり取りする (Node 用)。
// ポートは開かない。メッセージは NUL で区切った JSON。
// jhdoc.exe では、同じ形の packages/jhdoc-exe/js/cdp-launch.js (Rust がパイプを持つ) に差し替わる
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

/**
 * @param {string} exe
 * @param {string[]} args
 * @param {{ onMessage: (json: string) => void, onClose: () => void }} on
 * @returns {{ send: (json: string) => void, close: () => void }} close は終わらせて、一時フォルダを消す
 */
export function launch(exe, args, { onMessage, onClose }) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-browser-'));
  const child = spawn(exe, ['--remote-debugging-pipe', `--user-data-dir=${profile}`, ...args], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
  const [, , , input, output] = child.stdio;
  let chunks = [];
  let closed = false;
  const end = () => {
    if (closed) return;
    closed = true;
    onClose();
    // 子のプロセスがファイルを放すまで少しかかる。消せなくても困らない
    fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }, () => {});
  };
  output.on('data', (data) => {
    let from = 0;
    for (let at = data.indexOf(0); at >= 0; at = data.indexOf(0, from)) {
      chunks.push(data.subarray(from, at));
      onMessage(Buffer.concat(chunks).toString('utf8'));
      chunks = [];
      from = at + 1;
    }
    if (from < data.length) chunks.push(data.subarray(from));
  });
  for (const s of [input, output]) s.on('error', () => {});
  child.on('error', end);
  child.on('exit', end);
  return {
    send: (json) => { if (!closed) input.write(json + '\0'); },
    close: () => { if (!closed) child.kill(); },
  };
}
