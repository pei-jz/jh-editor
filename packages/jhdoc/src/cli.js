// JH Doc の CLI (bin/jhdoc.mjs と、配布版の jhdoc.exe が runCli を呼ぶ)
//
//   jhdoc create <out.jhdoc> --title <題> --point <要点> [--point ...] (--type document|slides | --blueprint <id>)
//     [--subtitle --reader --goal --theme --doc-no --author --owner --due] [--overwrite]
//   jhdoc patch <in.jhdoc> --ops <操作の配列の JSON / YAML ファイル | -> [--dry-run]
//     操作は MCP の patch_doc の ops と同じ。- は標準入力から読む。--dry-run は書かずに、書き換えた原文を標準出力に出す
//   jhdoc render <in.jhdoc> [-o <out.html>] [--no-source] [--brand <dir>] [--compare <前の版のファイル | git の版>] [--engine shared] [--draw client]
//     --no-minify: 表示の仕組み (CSS・JS) の空白とコメントを残す (中を読みたいとき)
//     --draw client: 本文を HTML に書かず、開いたときにブラウザで描く (HTML はデータと仕組みだけになる)
//     --engine shared: 表示の仕組み (CSS・JS) を出力先の横の jhdoc-engine/ に別ファイルで置き、HTML はデータと本文だけにする
//   jhdoc validate <in.jhdoc>
//   jhdoc audit <in.jhdoc | out.html>                 ブラウザで開いて監査 (はみ出し・未記入など)
//   jhdoc pdf <in.jhdoc | out.html> [-o <out.pdf>]    PDF (document は A4 縦、slides は 1 枚 1 ページ)
//   jhdoc screenshot <in.jhdoc | out.html> [-o <dir>] [--pages 1,3] [--mobile]
//
// audit / pdf / screenshot は Chrome / Edge (または playwright の同梱ブラウザ) を使う。
// 入力が .jhdoc なら、一時ファイルに描画してから開く。
// 終了コード: 0 = 成功、1 = 検証の誤り・監査の指摘、2 = 使い方の誤り・読めないファイル
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { DOC_NAME, workspaceDirs, renderFile, validateFile, loadBrand, loadPrevious, LoadError, ValidationError, writeEngineFiles } from './index.js';
import { createDoc, patchDoc } from './author.js';
import { ToolError, makeEnv } from './workspace.js';

export const USAGE = `使い方:
  jhdoc create <out.jhdoc> --title <題> --point <要点> [--point <要点> ...] (--type document|slides | --blueprint <id>) [--overwrite]
               [--subtitle <副題>] [--reader <読み手>] [--goal <目的>] [--theme <id>] [--doc-no <番号>] [--author <人>] [--owner <担当>] [--due <期限>]
  jhdoc patch <in.jhdoc> --ops <ops.json | -> [--dry-run]
  jhdoc render <in.jhdoc> [-o <out.html>] [--no-source] [--brand <brand フォルダ>] [--compare <前の版 | HEAD~1:path>] [--engine inline|shared]
  jhdoc validate <in.jhdoc>
  jhdoc audit <in.jhdoc | out.html>
  jhdoc pdf <in.jhdoc | out.html> [-o <out.pdf>]
  jhdoc screenshot <in.jhdoc | out.html> [-o <出力フォルダ>] [--pages 1,3] [--mobile]`;

const COMMANDS = ['create', 'patch', 'render', 'validate', 'audit', 'pdf', 'screenshot'];

function formatIssue(e) {
  const where = [e.id && `[${e.id}]`, e.line && `${e.line} 行目`, e.slide && `スライド ${e.slide}`].filter(Boolean).join(' ');
  return `  ${where ? where + ' ' : ''}${e.message}`;
}

function report(errors = [], warnings = []) {
  if (errors.length) console.error(`誤り ${errors.length} 件:\n${errors.map(formatIssue).join('\n')}`);
  if (warnings.length) console.error(`注意 ${warnings.length} 件:\n${warnings.map(formatIssue).join('\n')}`);
}

const baseName = (input) => input.replace(DOC_NAME, '').replace(/\.html?$/i, '');

/** 入力が元データなら一時ファイルに描画して、その HTML のパスを返す */
async function htmlFor(input, args) {
  if (/\.html?$/i.test(input)) return { file: input, cleanup() {} };
  const brand = args.brand ? loadBrand(args.brand) : null;
  const { html } = await renderFile(input, { brand });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-'));
  const file = path.join(dir, path.basename(baseName(input)) + '.html');
  fs.writeFileSync(file, html);
  return { file, cleanup() { fs.rmSync(dir, { recursive: true, force: true }); } };
}

/** 監査の指摘を 1 行ずつの文にする */
export function describeIssue(x) {
  const detail = x.message || [x.text && `「${x.text}」`, x.overflowPx && `${x.overflowPx}px はみ出し`, x.clippedPx && `${x.clippedPx}px 切れ`, x.overlap && `${x.overlap} 重なり`, x.ratio && `コントラスト比 ${x.ratio}`].filter(Boolean).join(' ');
  return { id: x.id, slide: x.slide, message: `${x.type}: ${detail}` };
}

/** 値を 1 つ取る create のオプション → createDoc の引数 */
const CREATE_OPTIONS = {
  '--title': 'title', '--type': 'type', '--blueprint': 'blueprint', '--subtitle': 'subtitle', '--reader': 'reader', '--goal': 'goal',
  '--theme': 'theme', '--doc-no': 'docNo', '--author': 'author', '--owner': 'owner', '--due': 'due',
};

/** create / patch の作業フォルダ: カレントと、文書のあるフォルダ。themes/ などは render と同じ探し方をする */
function envFor(file) {
  return {
    ...makeEnv(process.cwd(), [path.dirname(path.resolve(file))]),
    themeDirs: workspaceDirs(file, 'themes'), partDirs: workspaceDirs(file, 'parts'), blueprintDirs: workspaceDirs(file, 'blueprints'),
  };
}

async function create(file, opts) {
  if (!opts.title || !opts.points?.length || !(opts.type || opts.blueprint)) { console.error(`--title と --point と、--type か --blueprint を書いてください\n${USAGE}`); return 2; }
  if (opts.type && !['document', 'slides'].includes(opts.type)) { console.error(`--type は document か slides です: ${opts.type}`); return 2; }
  if (fs.existsSync(file) && !opts.overwrite) { console.error(`既にあります: ${file} (上書きするなら --overwrite)`); return 2; }
  const r = await createDoc({ ...opts, file }, envFor(file));
  console.log(`作りました: ${r.file}`);
  return 0;
}

async function patch(file, args) {
  if (!args.ops) { console.error(`--ops に、操作の配列を書いたファイルか - を渡してください\n${USAGE}`); return 2; }
  if (args.ops !== '-' && !fs.existsSync(args.ops)) { console.error(`ファイルがありません: ${args.ops}`); return 2; }
  let ops;
  try { ops = parse(fs.readFileSync(args.ops === '-' ? 0 : args.ops, 'utf8')); } catch (e) { console.error(`--ops を読めません: ${e.message}`); return 2; }
  if (!Array.isArray(ops) || !ops.every((o) => o && typeof o === 'object')) { console.error('--ops は操作の配列にしてください (例: [{ "op": "set", "id": "intro", "field": "title", "value": "目的" }])'); return 2; }
  const r = await patchDoc({ file, ops, dry_run: args.dryRun }, envFor(file));
  report([], r.warnings);
  if (args.dryRun) { process.stdout.write(r.source); return 0; }
  console.log(`書き換えました: ${r.file} (${r.changes})`);
  return 0;
}

/** @returns {Promise<number>} 終了コード */
export async function runCli(argv) {
  try { return await run(argv); } catch (e) { console.error(e.message || e); return 2; }
}

async function run(argv) {
  const [cmd, ...rest] = argv;
  const args = { _: [] };
  const createArgs = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '-o' || a === '--out') args.out = rest[++i];
    else if (Object.hasOwn(CREATE_OPTIONS, a)) createArgs[CREATE_OPTIONS[a]] = rest[++i];
    else if (a === '--point') (createArgs.points ||= []).push(rest[++i]);
    else if (a === '--overwrite') createArgs.overwrite = true;
    else if (a === '--ops') args.ops = rest[++i];
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--no-source') args.noSource = true;
    else if (a === '--no-minify') args.noMinify = true;
    else if (a === '--brand') args.brand = rest[++i];
    else if (a === '--pages') args.pages = String(rest[++i] || '').split(',').map(Number).filter((n) => n > 0);
    else if (a === '--mobile') args.mobile = true;
    else if (a === '--compare') args.compare = rest[++i];
    else if (a === '--engine') args.engine = rest[++i];
    else if (a === '--draw') args.draw = rest[++i];
    else if (a.startsWith('-')) { console.error(`知らないオプションです: ${a}\n${USAGE}`); return 2; }
    else args._.push(a);
  }
  const input = args._[0];
  if (!cmd || !input || !COMMANDS.includes(cmd)) { console.error(USAGE); return 2; }
  if (cmd !== 'create' && !fs.existsSync(input)) { console.error(`ファイルがありません: ${input}`); return 2; }

  try {
    if (cmd === 'create') return await create(input, createArgs);
    if (cmd === 'patch') return await patch(input, args);

    if (cmd === 'validate') {
      const r = await validateFile(input);
      report(r.errors, r.warnings);
      if (r.ok) console.log(`OK: ${input}`);
      return r.ok ? 0 : 1;
    }

    if (cmd === 'render') {
      const out = args.out || baseName(input) + '.html';
      const brand = args.brand ? loadBrand(args.brand) : null;
      // --compare: 前の版と比べ、出力に「変更点を表示」の切り替えと印を入れる (仕様 16.3)
      const compare = args.compare ? loadPrevious(args.compare, { cwd: path.dirname(path.resolve(input)) }) : null;
      if (args.engine && !['inline', 'shared'].includes(args.engine)) { console.error(`--engine は inline か shared です: ${args.engine}`); return 2; }
      if (args.draw && !['server', 'client'].includes(args.draw)) { console.error(`--draw は server か client です: ${args.draw}`); return 2; }
      const { html, warnings, diff, engineFiles } = await renderFile(input, { source: !args.noSource, brand, compare, engine: args.engine || 'inline', draw: args.draw || 'server', minify: !args.noMinify });
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      fs.writeFileSync(out, html);
      for (const f of writeEngineFiles(out, engineFiles)) console.log(`表示の仕組みを書きました: ${path.relative(process.cwd(), f)}`);
      report([], warnings);
      console.log(`書き出しました: ${out}`);
      if (diff) console.log(`前の版からの変更: 追加 ${diff.added.length} / 変更 ${diff.changed.length} / 削除 ${diff.removed.length} / 文書の設定 ${diff.meta.length}`);
      return 0;
    }

    const browser = await import('./browser.js');
    const target = await htmlFor(input, args);
    try {
      if (cmd === 'audit') {
        const r = await browser.auditHtml(target.file);
        const issues = r.issues.map(describeIssue)
          .concat(r.errors.map((m) => ({ message: `JS のエラー: ${m}` })), r.warnings.map((m) => ({ message: `警告: ${m}` })), r.externalRequests.map((u) => ({ message: `外部への通信: ${u}` })));
        if (issues.length) console.error(`指摘 ${issues.length} 件:\n${issues.map(formatIssue).join('\n')}`);
        else console.log(`指摘なし (${r.type}): ${input}`);
        return issues.length ? 1 : 0;
      }
      if (cmd === 'pdf') {
        const out = args.out || baseName(input) + '.pdf';
        await browser.pdfHtml(target.file, out);
        console.log(`書き出しました: ${out}`);
        return 0;
      }
      // screenshot
      const dir = args.out || baseName(input) + '.shots';
      const r = await browser.screenshotHtml(target.file, { pages: args.pages, mobile: args.mobile });
      fs.mkdirSync(dir, { recursive: true });
      r.images.forEach((img, i) => {
        const file = path.join(dir, `${String((args.pages && args.pages[i]) || i + 1).padStart(2, '0')}.jpg`);
        fs.writeFileSync(file, img.data);
        console.log(`${img.label}: ${file}`);
      });
      return 0;
    } finally {
      target.cleanup();
      await browser.closeBrowser();
    }
  } catch (e) {
    if (e instanceof LoadError || e instanceof ValidationError) { report(e.errors, e.warnings); return 1; }
    if (e instanceof ToolError) { console.error(e.message); report(e.extra.errors); return 1; }
    throw e;
  }
}
