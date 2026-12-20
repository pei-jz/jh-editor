// jhdoc.exe の入口。scripts/build-jhdoc-mcp.mjs が、部品の JS とまとめて 1 つにする
//
//   jhdoc mcp [--root <作業フォルダ> ...]      stdio の MCP サーバー
//   jhdoc create|patch|render|validate|audit|pdf|screenshot ...    packages/jhdoc/src/cli.js
import { deserializeMessage, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import { listeners } from './globals.js';
import { runCli } from '../../jhdoc/src/cli.js';
import { closeBrowser } from '../../jhdoc/src/browser.js';
import { createServer, argRoots } from '../../jhdoc-mcp/server.mjs';

const host = globalThis.__jhdocHost;

/** 標準入出力の transport。入力が終わったら、受けた分の返事を出し終えてから onclose を呼ぶ */
class StdioTransport {
  #waiting = new Set();
  #ended = false;

  async start() {
    listeners.stdin = (text) => {
      if (text === null) { this.#ended = true; this.#finish(); return; }
      if (!text.trim()) return;
      let message;
      try { message = deserializeMessage(text); } catch (e) { this.onerror?.(e); return; }
      if (message.method && message.id != null) this.#waiting.add(message.id);
      // 取り消された呼び出しには返事が出ない
      if (message.method === 'notifications/cancelled') this.#waiting.delete(message.params?.requestId);
      this.onmessage?.(message);
    };
    host.readLines();
  }

  async send(message) {
    host.stdout(serializeMessage(message));
    if (!message.method) { this.#waiting.delete(message.id); this.#finish(); }
  }

  #finish() { if (this.#ended && !this.#waiting.size) this.onclose?.(); }

  async close() { this.onclose?.(); }
}

async function serve(argv) {
  const [root, ...roots] = argRoots(argv);
  const server = createServer({ root, roots });
  const closed = new Promise((r) => { server.server.onclose = r; });
  await server.connect(new StdioTransport());
  console.error(`[jhdoc-mcp] 作業フォルダ: ${[root, ...roots].join(' / ')}`);
  await closed;
  await closeBrowser();
  return 0;
}

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd) console.error('  jhdoc mcp [--root <作業フォルダ> ...]   MCP サーバー (stdio)');
(cmd === 'mcp' ? serve(rest) : runCli(process.argv.slice(2)))
  .catch((e) => { console.error(e.message || e); return 2; })
  .then((code) => host.exit(code));
