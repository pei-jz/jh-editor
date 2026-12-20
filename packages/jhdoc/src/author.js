// 文書を作る・ブロック id を指定して書き換える。MCP の create_doc / patch_doc と、CLI の create / patch が、ここを呼ぶ。
// 戻り値は MCP がそのまま返すデータ。env は workspace.js の makeEnv
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import {
  loadCatalog, parseSource, validate, render, ValidationError, findBlueprint, docFromBlueprint, diffDocs, diffSummary,
  withCustomParts, tidyBlock, replaceSourceInHtml, engineModeOf, writeEngineFiles,
} from './index.js';
import { patchSource, PatchError } from './patch.js';
import { walkBlocks } from './walk.js';
import { CATALOG_DIR } from './catalog.js';
import { EMPHASIS, quickGuide } from './guide.js';
import { ToolError, DOC_RE, HTML_RE, STRINGIFY, brief, outline, withEdits } from './workspace.js';

const today = () => new Date().toISOString().slice(0, 10);

/** 部品の名前や欄の誤りに添える手がかり。次の 1 回で直せるように、使える部品の名前と、間違えた部品の書き方を返す */
function partHints(errors, catalog) {
  const out = {};
  if (errors.some((e) => e.code === 'unknown-part')) out.availableParts = [...catalog.parts.keys()];
  const names = new Set(errors.filter((e) => e.code === 'part-data' || e.code === 'data').map((e) => /^([a-z0-9-]+): /.exec(e.message)?.[1]).filter((n) => catalog.parts.get(n)?.guide));
  if (names.size) out.howToWrite = Object.fromEntries([...names].map((n) => { const p = catalog.parts.get(n); return [n, p.custom ? { params: Object.keys(p.params) } : { ...(p.guide.keys ? { keys: p.guide.keys } : {}), sample: fs.readFileSync(path.join(CATALOG_DIR, 'parts', n, 'sample.yaml'), 'utf8') }]; }));
  return out;
}

/** 同じフォルダの資料で一番多いテーマ (同じ数なら名前の順)。資料どうしの見た目をそろえるため。なければ default */
function commonTheme(dir) {
  const count = new Map();
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => DOC_RE.test(n)).slice(0, 60); } catch { /* まだないフォルダ */ }
  for (const n of names) {
    try {
      const base = parseSource(fs.readFileSync(path.join(dir, n), 'utf8'), { format: /\.json$/i.test(n) ? 'json' : 'yaml' })?.theme?.base;
      if (typeof base === 'string') count.set(base, (count.get(base) || 0) + 1);
    } catch { /* 読めない資料は数えない */ }
  }
  return [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] || 'default';
}

/**
 * 文書を書く。.html なら描き直した HTML に原文を埋める (描けなければ、前の HTML の原文だけを差し替える)
 */
function writeDoc(abs, text, doc, catalog, env, prevHtml = '') {
  if (!HTML_RE.test(abs)) { fs.writeFileSync(abs, text); return; }
  let html;
  try {
    // 前の HTML が表示の仕組みを別ファイルにしていれば (engine: shared)、同じ持ち方で書き直す
    const r = render(doc, catalog, { baseDir: path.dirname(abs), themeDirs: env.themeDirs, partDirs: env.partDirs, sourceText: text, minify: true, ...engineModeOf(prevHtml) });
    html = r.html;
    writeEngineFiles(abs, r.engineFiles);
  } catch (e) {
    if (!(e instanceof ValidationError) || !prevHtml) throw e;
    html = replaceSourceInHtml(prevHtml, text);
  }
  fs.writeFileSync(abs, html);
}

/** 新しい文書を作る (create_doc) */
export async function createDoc({ file, blueprint, type, title, subtitle, theme, docNo, author, owner, due, overwrite, reader, goal, points }, env) {
  if (!points?.length) throw new ToolError('points (読み手に残したいことを大事な順に 1〜3 個) を決めてから作ってください。全部が大事なままでは、何も伝わりません', { how: EMPHASIS.steps.slice(0, 2) });
  const abs = env.resolve(file, { doc: true });
  if (fs.existsSync(abs) && !overwrite) throw new ToolError(`既にあります: ${env.rel(abs)} (上書きするなら overwrite: true)`);
  theme = theme || commonTheme(path.dirname(abs));
  let doc;
  if (blueprint) {
    const bp = findBlueprint(blueprint, { dirs: env.blueprintDirs });
    if (!bp) throw new ToolError(`ひな形がありません: ${blueprint} (list_blueprints で一覧を見る)`);
    doc = docFromBlueprint(bp, { title, subtitle, docNo, author, owner, due, theme, date: today() });
  } else {
    if (!type) throw new ToolError('blueprint か type を書いてください');
    const meta = { title, ...(subtitle ? { subtitle } : {}), ...(docNo ? { docNo } : {}), ...(author ? { author } : {}), ...(owner ? { owner } : {}), ...(due ? { due } : {}), lang: 'ja', status: 'draft' };
    doc = { jhdoc: 1, type, catalog: 1, meta, theme: { base: theme || 'default' } };
    doc.body = type === 'slides'
      ? [
        { id: 'cover', part: 'slide', layout: 'title', title, ...(subtitle ? { subtitle } : {}) },
        { id: 'end', part: 'slide', layout: 'end', title: 'ご清聴ありがとうございました' },
      ]
      : [
        { id: 'toc', part: 'toc', depth: 2 },
        { id: 'intro', part: 'section', title: '目的', children: [{ id: 'intro-body', part: 'placeholder', intent: 'この文書の目的と範囲' }] },
      ];
  }
  doc.meta.focus = { ...(reader ? { reader } : {}), ...(goal ? { goal } : {}), points: points.map((t) => ({ text: t })) };
  // 要点は一番最初に見える所へ: 文書は本文の頭、スライドは表紙の次
  const kp = { id: 'keypoints', part: 'keypoints' };
  if (doc.type === 'slides') doc.body.splice(doc.body[0]?.layout === 'title' ? 1 : 0, 0, { id: 'keypoints-slide', part: 'slide', title: '要点', children: [kp] });
  else doc.body.unshift(kp);
  const catalog = await loadCatalog();
  const v = validate(doc, catalog, { baseDir: path.dirname(abs), themeDirs: env.themeDirs, partDirs: env.partDirs });
  if (!v.ok) throw new ToolError('文書を作れません', { errors: brief(v.errors) });
  const head = `# JH Doc (${doc.type})${blueprint ? `。ひな形 ${blueprint} から作成` : ''}。データだけを書く (HTML / CSS は書けない)。書き方は MCP の get_guide を参照\n`;
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  writeDoc(abs, head + stringify(doc, STRINGIFY), doc, catalog, env);
  const bp = blueprint ? findBlueprint(blueprint, { dirs: env.blueprintDirs }) : null;
  return {
    file: env.rel(abs),
    outline: outline(doc, catalog),
    ...(bp ? { rules: bp.rules } : {}),
    guide: quickGuide(catalog, doc.type),
    next: '1) 章ごとに lead (その章の結論を 1 文) を書く 2) 未記入の場所 (placeholder) を patch_doc の replace で中身に置き換える 3) 要点ごとに、根拠の章か図の id を set-doc の meta.focus.points.N.at に書く 4) skim_doc で、拾い読みだけで伝わるかを確かめる 5) render_doc → audit_doc',
  };
}

/** ブロック id を指定して書き換える (patch_doc) */
export async function patchDoc({ file, ops, dry_run }, env) {
  const abs = env.resolve(file, { doc: true });
  const read = env.read(abs);
  const { doc: before } = read;
  if (/\.json$/i.test(abs)) throw new ToolError('patch_doc は .jhdoc (と JH Doc の .html) だけを書き換えられます');
  const catalog = await loadCatalog();
  const src = withEdits(read, catalog, abs);
  // 名前の言い換え (desc → text など) や data の包みは、書き込む前に決まった形に直す
  const tidied = [];
  ops = ops.map((o) => {
    const parts = withCustomParts(catalog, env.partDirs).catalog;
    if (o.block && typeof o.block === 'object') { const t = tidyBlock(o.block, parts); tidied.push(...t.fixed); return { ...o, block: t.block }; }
    if (o.op !== 'set' || !o.value || typeof o.value !== 'object' || !/^[a-zA-Z]+$/.test(o.field || '')) return o;
    let part = null;
    walkBlocks(before, parts, (b) => { if (b.id === o.id) part = b.part; });
    const t = tidyBlock({ id: o.id, part, [o.field]: o.value }, parts);
    tidied.push(...t.fixed);
    return o.field in t.block ? { ...o, value: t.block[o.field] } : o;
  });
  let r;
  try { r = patchSource(src, ops, catalog, { baseDir: path.dirname(abs), themeDirs: env.themeDirs, partDirs: env.partDirs, today: today() }); } catch (e) {
    if (e instanceof PatchError) throw new ToolError(e.message, { ...(e.index != null ? { op: e.index } : {}), errors: brief(e.errors), ...partHints(e.errors || [], withCustomParts(catalog, env.partDirs).catalog) });
    throw e;
  }
  if (!dry_run) writeDoc(abs, r.text, r.doc, catalog, env, read.html);
  const d = diffDocs(before, r.doc, catalog);
  return {
    file: env.rel(abs),
    written: !dry_run,
    changes: diffSummary(d, r.doc, catalog),
    ...(tidied.length ? { tidied, tidiedNote: '決まった名前に直して書き込みました。次からは直した名前で書いてください' } : {}),
    ...(ops.some((o) => o.op === 'bump') ? { version: r.doc.meta.version, revision: r.doc.meta.revisions?.[0] } : {}),
    ...(r.reformatted.length ? { reformatted: r.reformatted, note: 'これらの操作は原文の差し替えができず、書式を整え直した' } : {}),
    warnings: brief(r.warnings),
    ...(r.doc.meta?.focus ? {} : { focus: '要点 (meta.focus) がまだない文書です。大きく書き足すときは、先に set-doc で決めてください' }),
    ...(dry_run ? { source: r.text } : {}),
  };
}
