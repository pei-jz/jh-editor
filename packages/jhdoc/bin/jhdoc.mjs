#!/usr/bin/env node
// JH Doc の CLI
//
//   node packages/jhdoc/bin/jhdoc.mjs render <in.jhdoc.yaml> -o <out.html> [--no-source] [--brand <dir>]
//   node packages/jhdoc/bin/jhdoc.mjs validate <in.jhdoc.yaml>
//
// 終了コード: 0 = 成功、1 = 検証の誤り、2 = 使い方の誤り・読めないファイル
import fs from 'node:fs';
import path from 'node:path';
import { renderFile, validateFile, loadBrand, LoadError, ValidationError } from '../src/index.js';

const USAGE = `使い方:
  jhdoc render <in.jhdoc.yaml> [-o <out.html>] [--no-source] [--brand <brand フォルダ>]
  jhdoc validate <in.jhdoc.yaml>`;

function formatIssue(e) {
  const where = [e.id && `[${e.id}]`, e.line && `${e.line} 行目`].filter(Boolean).join(' ');
  return `  ${where ? where + ' ' : ''}${e.message}`;
}

function report(errors = [], warnings = []) {
  if (errors.length) console.error(`誤り ${errors.length} 件:\n${errors.map(formatIssue).join('\n')}`);
  if (warnings.length) console.error(`注意 ${warnings.length} 件:\n${warnings.map(formatIssue).join('\n')}`);
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  const args = { _: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '-o' || a === '--out') args.out = rest[++i];
    else if (a === '--no-source') args.noSource = true;
    else if (a === '--brand') args.brand = rest[++i];
    else if (a.startsWith('-')) { console.error(`知らないオプションです: ${a}\n${USAGE}`); return 2; }
    else args._.push(a);
  }
  const input = args._[0];
  if (!cmd || !input || !['render', 'validate'].includes(cmd)) { console.error(USAGE); return 2; }
  if (!fs.existsSync(input)) { console.error(`ファイルがありません: ${input}`); return 2; }

  if (cmd === 'validate') {
    const r = await validateFile(input);
    report(r.errors, r.warnings);
    if (r.ok) console.log(`OK: ${input}`);
    return r.ok ? 0 : 1;
  }

  const out = args.out || input.replace(/\.jhdoc\.(ya?ml|json)$/i, '') + '.html';
  try {
    const brand = args.brand ? loadBrand(args.brand) : null;
    const { html, warnings } = await renderFile(input, { source: !args.noSource, brand });
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, html);
    report([], warnings);
    console.log(`書き出しました: ${out}`);
    return 0;
  } catch (e) {
    if (e instanceof LoadError || e instanceof ValidationError) { report(e.errors, e.warnings); return 1; }
    throw e;
  }
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e); process.exitCode = 2; });
