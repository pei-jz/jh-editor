#!/usr/bin/env node
// JH Doc の CLI の入口。使い方は src/cli.js。MCP サーバーも含む入口は packages/jhdoc-mcp/cli.mjs
import { runCli } from '../src/cli.js';

process.exitCode = await runCli(process.argv.slice(2));
