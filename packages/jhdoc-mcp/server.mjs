#!/usr/bin/env node
// JH Doc の MCP サーバー (stdio)
//
//   node packages/jhdoc-mcp/server.mjs [--root <作業フォルダ>] [--root <ほかに使うフォルダ> ...]
//
// 作業フォルダ (既定はカレント) の中の .jhdoc だけを読み書きする。道具の中身は src/tools.mjs。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createTools } from './src/tools.mjs';

const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8'));

export const INSTRUCTIONS =
  'JH Doc (データと部品とテーマで作る 1 ファイルの HTML 資料: スライド・設計書・手順書など) を作成・編集・確認する道具。' +
  '資料を書く前に必ず get_guide を呼び、emphasis に従って、誰に何を残すか (要点 1〜3 個) を先に決める。正しいことを全部同じ重さで並べない。部品とルールに従う。HTML や CSS は書かず、YAML のデータだけを書く。' +
  '新しい資料は create_doc、直すときは read_doc で id を確かめてから patch_doc で該当するブロックだけを直す (文書全体を書き直さない)。' +
  '書いたら skim_doc (拾い読みで伝わるか) → render_doc → audit_doc で確かめ、指摘のブロック id を直してから完了を伝える。PDF はユーザーが求めたときだけ作る。';

/**
 * サーバーを作る (テストからは transport を差し替えて使う)。
 * 作業フォルダは、クライアントが roots を出していればその file: フォルダのすべて (最初のものが相対パスの起点)、
 * 出していなければ root。--root で書いたフォルダ (root と roots) は、どちらの場合もいつも使える。
 */
export function createServer({ root, roots = [], useRoots = true } = {}) {
  const server = new McpServer({ name: 'jhdoc', version: pkg.version }, { instructions: INSTRUCTIONS });
  async function clientRoots() {
    if (!useRoots) return null;
    const caps = server.server.getClientCapabilities && server.server.getClientCapabilities();
    if (!caps || !caps.roots) return null;
    try {
      const { roots } = await server.server.listRoots(undefined, { timeout: 3000 });
      const dirs = (roots || []).filter((r) => /^file:/i.test(r.uri)).map((r) => fileURLToPath(r.uri));
      return dirs.length ? dirs : null;
    } catch (e) {
      console.error('[jhdoc-mcp] roots を取得できません', e.message || e);
      return null;
    }
  }
  const tools = createTools({ root, roots, getRoots: clientRoots });
  for (const [name, t] of Object.entries(tools)) {
    server.registerTool(name, { description: t.description, inputSchema: t.inputSchema }, t.handler);
  }
  return server;
}

/** --root は何度でも書ける (最初のものが既定の作業フォルダ)。JHDOC_ROOTS (; 区切り) でも足せる */
export function argRoots(argv, env = process.env) {
  const out = [];
  argv.forEach((a, i) => { if (a === '--root' && argv[i + 1]) out.push(path.resolve(argv[i + 1])); });
  if (!out.length) out.push(path.resolve(env.JHDOC_ROOT || process.cwd()));
  for (const d of String(env.JHDOC_ROOTS || '').split(path.delimiter)) if (d.trim()) out.push(path.resolve(d.trim()));
  return [...new Set(out)];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, ...roots] = argRoots(process.argv.slice(2));
  const server = createServer({ root, roots });
  // jhdoc.exe の束 (scripts/build-jhdoc-mcp.mjs) にも入るので、top-level await は使えない
  server.connect(new StdioServerTransport()).then(() => console.error(`[jhdoc-mcp] 作業フォルダ: ${[root, ...roots].join(' / ')}`));
}
