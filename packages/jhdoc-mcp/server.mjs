#!/usr/bin/env node
// JH Doc の MCP サーバー (stdio)
//
//   node packages/jhdoc-mcp/server.mjs [--root <作業フォルダ>]
//
// 作業フォルダ (既定はカレント) の中の .jhdoc.yaml だけを読み書きする。道具の中身は src/tools.mjs。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createTools } from './src/tools.mjs';

const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8'));

export const INSTRUCTIONS =
  'JH Doc (データと部品とテーマで作る 1 ファイルの HTML 資料: スライド・設計書・手順書など) を作成・編集・確認する道具。' +
  '資料を書く前に必ず get_guide を呼び、部品とルールに従う。HTML や CSS は書かず、YAML のデータだけを書く。' +
  '新しい資料は create_doc、直すときは read_doc で id を確かめてから patch_doc で該当するブロックだけを直す (文書全体を書き直さない)。' +
  '書いたら validate_doc → render_doc → audit_doc で確かめ、指摘のブロック id を直してから完了を伝える。PDF はユーザーが求めたときだけ作る。';

/** サーバーを作る (テストからは transport を差し替えて使う) */
export function createServer({ root } = {}) {
  const server = new McpServer({ name: 'jhdoc', version: pkg.version }, { instructions: INSTRUCTIONS });
  const tools = createTools({ root });
  for (const [name, t] of Object.entries(tools)) {
    server.registerTool(name, { description: t.description, inputSchema: t.inputSchema }, t.handler);
  }
  return server;
}

function argRoot(argv) {
  const i = argv.indexOf('--root');
  return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : process.env.JHDOC_ROOT || process.cwd();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = argRoot(process.argv.slice(2));
  const server = createServer({ root });
  await server.connect(new StdioServerTransport());
  console.error(`[jhdoc-mcp] 作業フォルダ: ${root}`);
}
