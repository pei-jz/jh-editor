// JH Doc の MCP の道具 (仕様 12 章)。server.mjs が登録する。中身はここだけで完結し、テストから直接呼べる。
//
//   get_guide        型の説明・書き方の規則・部品カタログ・ひな形の一覧 (指定した部品はスキーマと見本、指定したひな形は規則)
//   list_blueprints  資料の種類ごとのひな形の一覧と、それぞれの構成・規則 (仕様 15 章)
//   create_doc       新しい文書を作る (ひな形、または型・題・テーマ)
//   read_doc         文書を読む (全体、または id を指定してそのブロックだけ) と、ブロックの木
//   patch_doc        id を指定してブロックを追加・置き換え・移動・削除、値を書き換える、版を上げる、頼み (requests) を足す・済みにする (書き込む前に検証する)
//   validate_doc     検証 (スキーマ・参照・型の規則・版と承認)
//   render_doc       HTML (と PDF) を書き出す。前の版と比べた変更点も入れられる
//   diff_doc         2 つの版の差分 (追加・変更・削除) をデータで返す (仕様 16.3)
//   audit_doc        ブラウザで開いて監査する。指摘にはブロック id が付く
//   screenshot_doc   スクリーンショット
//   create_theme     自作テーマ (themes/<id>.theme.yaml) を作る (仕様 6.2)
//   create_part      自作部品 (parts/<name>.part.yaml) を作る。同梱の部品の骨組みと差し込む値だけ
//   preview_themes   資料を複数のテーマで描き、並べた 1 枚の画像を返す
//
// 作業フォルダは呼ぶたびに決める (getRoots。MCP の roots に追従する)。相対パスは最初の作業フォルダから数える。
// 読み書きできるのは、作業フォルダ (クライアントの roots のすべてと、--root / JHDOC_ROOTS で足したフォルダ) の中の
// .jhdoc (前の名前 .jhdoc.yaml / .jhdoc.json も) と、その出力・themes/・blueprints/ だけ。ほかのフォルダは絶対パスで指す。
// JH Doc から書き出した .html (原文の YAML を埋めたもの) も文書として読み書きできる。読むときはブラウザで直した文言を当て、
// 書くときは描き直した HTML に原文を埋めて書く (HTML を正にして持ち回る)。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stringify } from 'yaml';
import { z } from 'zod';
import {
  loadCatalog, parseSource, LoadError, validate, render, ValidationError, builtinThemes, loadPrevious,
  listBlueprints, findBlueprint, docFromBlueprint, diffDocs, diffSummary, checkCustomTheme, loadCustomTheme,
  withCustomParts, defaultableKeys, checkPartDefaults, checkCustomPart,
  DOC_NAME, skim, MAX_POINTS, sourceFromHtml, applyEditsToDoc, replaceSourceInHtml, engineModeOf, writeEngineFiles,
} from '../../jhdoc/src/index.js';
import { patchSource, PatchError } from '../../jhdoc/src/patch.js';
import { walkBlocks } from '../../jhdoc/src/walk.js';
import { partDataSchema, CATALOG_DIR } from '../../jhdoc/src/catalog.js';
import { blockLabel } from '../../jhdoc/src/diff.js';

const DOC_RE = DOC_NAME; // .jhdoc (正)。前の名前 .jhdoc.yaml / .yml / .json も読み書きできる
const HTML_RE = /\.html?$/i;
const STRINGIFY = { lineWidth: 0, flowCollectionPadding: false };
const text = (t) => ({ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) });
const result = (obj) => ({ content: [text(obj)] });
const fail = (message, extra = {}) => ({ isError: true, content: [text({ error: message, ...extra })] });
const today = () => new Date().toISOString().slice(0, 10);

/** 道具の誤り (isError で返す) */
export class ToolError extends Error {
  constructor(message, extra = {}) { super(message); this.extra = extra; }
}

const isInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const brief = (issues) => issues.map((e) => ({ code: e.code, id: e.id, message: e.message }));
const STYLE_VALUES = {
  heading: ['plain', 'underline', 'band', 'bar', 'numbered-box'], card: ['flat', 'shadow', 'outline', 'tint'], table: ['lined', 'striped', 'grid', 'minimal'],
  density: ['compact', 'normal', 'relaxed'], radius: ['none', 'small', 'large'], cover: ['classic', 'band', 'split', 'image', 'minimal'], numbering: ['decimal', 'chapter', 'none'], width: ['narrow', 'normal', 'wide'],
};

/** 1 回の呼び出しの作業フォルダと、その中のパスの扱い */
function makeEnv(rootDir, extraDirs = []) {
  const ROOT = path.resolve(rootDir);
  const ALLOWED = [ROOT, ...extraDirs.map((d) => path.resolve(d)).filter((d) => d !== ROOT)];
  const inAllowed = (abs) => ALLOWED.some((d) => isInside(abs, d));
  const outside = (p) => new ToolError(`作業フォルダの外のファイルは扱えません: ${p} (使えるフォルダ: ${ALLOWED.join(' / ')}。足すには MCP の設定で --root を増やす)`);
  const env = {
    root: ROOT,
    roots: ALLOWED,
    themeDirs: [path.join(ROOT, 'themes')],
    partDirs: [path.join(ROOT, 'parts')],
    blueprintDirs: [path.join(ROOT, 'blueprints')],
    /** 作業フォルダの中のパスにする (外を指していれば誤り) */
    resolve(p, { doc = false } = {}) {
      if (typeof p !== 'string' || !p.trim()) throw new ToolError('file を書いてください');
      const abs = path.resolve(ROOT, p);
      if (!inAllowed(abs)) throw outside(p);
      if (doc && !DOC_RE.test(abs) && !HTML_RE.test(abs)) throw new ToolError(`文書のファイル名は .jhdoc にしてください (前の .jhdoc.yaml / .jhdoc.json と、JH Doc から書き出した .html も開けます): ${p}`);
      return abs;
    },
    /** 返す値に書くパス。最初の作業フォルダの中なら相対、ほかのフォルダなら絶対 */
    rel(abs) { return (isInside(abs, ROOT) ? path.relative(ROOT, abs) : abs).split(path.sep).join('/'); },
    read(abs) {
      if (!fs.existsSync(abs)) throw new ToolError(`文書がありません: ${env.rel(abs)}`);
      const raw = fs.readFileSync(abs, 'utf8');
      try {
        if (HTML_RE.test(abs)) {
          // src は埋めた原文 (ブラウザで直した文言はまだ当てていない。edits を先に当てる)。doc は当てたあと
          const s = sourceFromHtml(raw);
          if (!s) throw new ToolError(`この HTML には JH Doc の原文が入っていません: ${env.rel(abs)}`);
          const src = s.format === 'json' ? stringify(JSON.parse(s.text), STRINGIFY) : s.text;
          return { src, doc: applyEditsToDoc(parseSource(src), s.edits), edits: s.edits, html: raw };
        }
        return { src: raw, doc: parseSource(raw, { format: /\.json$/i.test(abs) ? 'json' : 'yaml' }), edits: [] };
      } catch (e) {
        if (e instanceof LoadError) throw new ToolError('文書を読めません', { errors: e.errors });
        throw e;
      }
    },
    /** 前の版: 作業フォルダの中のファイル、または git の版 (HEAD~1:path) */
    previous(spec) {
      if (typeof spec !== 'string' || !spec) throw new ToolError('比べる前の版 (against / compare) を書いてください');
      const asFile = path.resolve(ROOT, spec);
      if (fs.existsSync(asFile)) {
        if (!inAllowed(asFile)) throw outside(spec);
        return env.read(asFile).doc;
      }
      try { return loadPrevious(spec, { cwd: ROOT }); } catch (e) { throw new ToolError(e.message); }
    },
  };
  return env;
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

/** 原文に、ブラウザで直した文言を当てる (当てたあとの原文) */
function withEdits(read, catalog, abs) {
  if (!read.edits || !read.edits.length) return read.src;
  return patchSource(read.src, read.edits, catalog, { baseDir: path.dirname(abs), validate: false }).text;
}

const SKIM_LABEL = { title: '題', subtitle: '副題', point: '要点', section: '章', slide: 'スライド', callout: '囲み' };
/** 拾い読みで目に入る 1 か所を 1 行にする (AI が読む量を減らし、読み手と同じ順で読めるように) */
function skimLine(s) {
  const kind = SKIM_LABEL[s.kind] || `図表 ${s.kind}`;
  return `[${kind}${s.id ? ' #' + s.id : ''}] ${s.text}${s.kind === 'section' ? ` — ${s.lead || '(一言なし)'}` : ''}${s.at ? ` → #${s.at}` : ''}`;
}

/** ブロックの木 (id・部品・題) */
/** まだ済んでいない頼み (requests の status: open) */
function openRequests(doc) {
  return (Array.isArray(doc.requests) ? doc.requests : []).filter((q) => q && q.status === 'open');
}

function outline(doc, catalog) {
  const slots = ['children', ...new Set([...catalog.parts.values()].flatMap((p) => p.slots || []))];
  const walk = (list) => (Array.isArray(list) ? list.filter((b) => b && typeof b === 'object').map((b) => {
    const node = { id: b.id, part: b.part };
    const label = b.title ?? b.caption ?? (typeof b.text === 'string' ? b.text.slice(0, 30) : undefined) ?? b.intent;
    if (label != null) node.title = String(label);
    if (b.hidden) node.hidden = true;
    const kids = slots.flatMap((s) => walk(b[s]));
    if (kids.length) node.children = kids;
    return node;
  }) : []);
  return walk(doc.body);
}

function renderOrFail(doc, catalog, opts) {
  try { return render(doc, catalog, opts); } catch (e) {
    if (e instanceof ValidationError) throw new ToolError('文書に誤りがあるので描画できません', { errors: brief(e.errors) });
    throw e;
  }
}

/** 一時フォルダに HTML を書いて fn に渡す */
async function withHtml(html, name, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-mcp-'));
  const file = path.join(dir, name + '.html');
  fs.writeFileSync(file, html);
  try { return await fn(file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** 差分を AI に返す形にする (削除したブロックは中身を省いて見出しだけ) */
function diffForAi(d, after, catalog) {
  return {
    summary: diffSummary(d, after, catalog),
    added: d.added,
    changed: d.changed.map((c) => ({ id: c.id, part: c.part, fields: c.fields.map(({ field, before, after: a }) => ({ field, before, after: a })) })),
    removed: d.removed.map((r) => ({ id: r.id, part: r.part, parent: r.parent, label: blockLabel(r.block) })),
    moved: d.moved,
    meta: d.meta,
  };
}

/**
 * @param {{ root?: string, roots?: string[], getRoot?: () => Promise<string|null>, getRoots?: () => Promise<string[]|null> }} [opts]
 *   getRoots: 呼ぶたびの作業フォルダ (MCP の roots のすべて)。最初のものが相対パスの起点。null なら root を使う
 *   roots:    いつも使えるフォルダ (--root を複数書いたもの・JHDOC_ROOTS)。root もいつも使える
 *   getRoot:  (古い形) 最初の作業フォルダだけを返す
 * @returns {Record<string, { description: string, inputSchema: object, handler: (args) => Promise<object> }>}
 */
export function createTools({ root = process.cwd(), roots = [], getRoot = null, getRoots = null } = {}) {
  const tools = {
    get_guide: {
      description: '資料を書く前に必ず呼ぶ。重点の決め方 (emphasis: 読み手に残すことを先に決め、それに合う形を選ぶ)、型 (slides / document) の説明、データの書き方の規則、部品カタログ (各部品の使いどころ・避けること)、ひな形の一覧を返す。parts に部品名を渡すとその部品のスキーマと見本、blueprint にひな形の id を渡すとそのひな形の書き方の規則も返す。',
      inputSchema: {
        type: z.enum(['slides', 'document']).optional().describe('作る資料の型。省略すると両方'),
        parts: z.array(z.string()).optional().describe('スキーマと見本を見たい部品名 (例: ["card", "diagram"])'),
        blueprint: z.string().optional().describe('書き方の規則を見たいひな形の id (list_blueprints の id)'),
      },
      async handler({ type, parts, blueprint }, env) {
        const builtin = await loadCatalog();
        const { catalog, errors: customErrors } = withCustomParts(builtin, env.partDirs);
        const forbid = type ? catalog.types[type]?.forbid || [] : [];
        const list = [...catalog.parts.values()].filter((p) => !forbid.includes(p.name) && !p.custom);
        const customList = [...catalog.parts.values()].filter((p) => p.custom);
        const bps = listBlueprints({ dirs: env.blueprintDirs }).blueprints.filter((b) => !type || b.type === type);
        const out = {
          emphasis: EMPHASIS,
          rules: GUIDE_RULES,
          types: {
            slides: 'スライド。body の最上位は slide だけ。slide の children に部品を置く。step: n で → キーの n 回目に出す',
            document: '縦に読む文書。body に section (章) を置き、中に部品を書く。toc / revision-history は章の前に置く。step は無視される',
          },
          themes: { builtin: builtinThemes(), custom: customThemeIds(env) },
          styleOptions: STYLE_VALUES,
          blueprints: bps.map((b) => ({ id: b.id, label: b.label, type: b.type, use: b.use })),
          parts: Object.fromEntries(list.map((p) => [p.name, {
            ...p.guide,
            ...(p.variants?.length ? { variants: p.variants } : {}),
            ...(p.children && p.children !== 'none' ? { children: p.children } : {}),
            ...(p.caption ? { caption: p.caption } : {}),
          }])),
          // 部品ごとの既定 (theme.parts / 自作テーマの parts) にできるキーと値
          partDefaults: Object.fromEntries(list.map((p) => [p.name, defaultableKeys(p)]).filter(([, k]) => Object.keys(k).length)),
          ...(customList.length || customErrors.length ? {
            customParts: Object.fromEntries(customList.map((p) => [p.name, {
              label: p.label, use: p.guide.use,
              params: Object.fromEntries(Object.entries(p.params).map(([k, v]) => [k, { label: (v && v.label) || k, ...(v && v.required ? { required: true } : {}) }])),
            }])),
            ...(customErrors.length ? { customPartErrors: customErrors.map((e) => `${path.basename(e.file)}: ${e.message}`) } : {}),
          } : {}),
        };
        if (parts?.length) {
          out.details = {};
          for (const name of parts) {
            const p = catalog.parts.get(name);
            if (!p) { out.details[name] = { error: 'カタログにない部品です' }; continue; }
            if (p.custom) { out.details[name] = { params: p.params, template: p.template, sample: `- { id: ${name.slice(2)}-1, part: ${name}, ${Object.keys(p.params).map((k) => `${k}: …`).join(', ')} }` }; continue; }
            out.details[name] = { schema: partDataSchema(p), sample: fs.readFileSync(path.join(CATALOG_DIR, 'parts', name, 'sample.yaml'), 'utf8') };
          }
        }
        if (blueprint) {
          const b = findBlueprint(blueprint, { dirs: env.blueprintDirs });
          out.blueprint = b ? { id: b.id, label: b.label, type: b.type, use: b.use, rules: b.rules } : { error: `ひな形がありません: ${blueprint}` };
        }
        return result(out);
      },
    },

    list_blueprints: {
      description: '資料の種類ごとのひな形 (設計書・手順書・業務フロー・チェックリスト・解説・アーキテクチャ・提案・進捗報告など) の一覧。それぞれの構成 (章・スライドの並び) と書き方の規則を返す。資料を作るときは、合うひな形を選んで create_doc の blueprint に渡す。',
      inputSchema: { type: z.enum(['slides', 'document']).optional() },
      async handler({ type }, env) {
        const { blueprints, errors } = listBlueprints({ dirs: env.blueprintDirs });
        const catalog = await loadCatalog();
        return result({
          blueprints: blueprints.filter((b) => !type || b.type === type).map((b) => ({
            id: b.id, label: b.label, type: b.type, use: b.use, rules: b.rules, source: b.source,
            outline: outline({ body: b.body }, catalog).map((n) => ({ id: n.id, part: n.part, title: n.title })),
          })),
          ...(errors.length ? { errors: errors.map((e) => ({ file: env.rel(e.file), message: e.message })) } : {}),
        });
      },
    },

    create_doc: {
      description: '新しい文書 (.jhdoc。中身は YAML) を作る。人に渡す HTML と PDF は render_doc で書き出す。blueprint にひな形の id を渡すと、ひな形の構成 (未記入の場所 placeholder 入り) で作る。渡さなければ型の骨組み (slides: 表紙と結び / document: 目次と章 1 つ)。中身は patch_doc で足していく。',
      inputSchema: {
        file: z.string().describe('作るファイル (作業フォルダからの相対パス。例 docs/plan.jhdoc)'),
        blueprint: z.string().optional().describe('ひな形の id (list_blueprints)'),
        type: z.enum(['slides', 'document']).optional().describe('ひな形を使わないときの型'),
        title: z.string().min(1),
        reader: z.string().optional().describe('誰が、どんなときに読むか (例: リリースを承認する部長。5 分で判断する)。分からなければユーザーに聞く'),
        goal: z.string().optional().describe('読んだ人に、何を分かって・決めて・してほしいか (例: 今週の公開を承認する)'),
        points: z.array(z.string().min(1)).max(MAX_POINTS).optional().describe('必須。読み手に残したいことを、大事な順に 1〜3 個。1 つ 50 文字までの言い切る文 (例: 「保存の失敗は 3 件とも同じ原因」。「保存の失敗について」は不可)。文書の一番上に出る。4 つ以上あるなら、どれが一番困るかで選ぶ'),
        subtitle: z.string().optional(),
        theme: z.string().optional().describe('テーマ (同梱: default / corporate / dark / mono / pop、J.H のアプリと同じ色の jh-light / jh-dark / jh-paper (白黒) / jh-old-paper / jh-washi / jh-kakejiku、または themes/ の自作テーマ)'),
        docNo: z.string().optional().describe('document の文書番号'),
        author: z.string().optional(),
        overwrite: z.boolean().optional().describe('既にあるファイルを上書きする (既定 false)'),
      },
      async handler({ file, blueprint, type, title, subtitle, theme, docNo, author, overwrite, reader, goal, points }, env) {
        if (!points?.length) throw new ToolError('points (読み手に残したいことを大事な順に 1〜3 個) を決めてから作ってください。全部が大事なままでは、何も伝わりません', { how: EMPHASIS.steps.slice(0, 2) });
        const abs = env.resolve(file, { doc: true });
        if (fs.existsSync(abs) && !overwrite) throw new ToolError(`既にあります: ${env.rel(abs)} (上書きするなら overwrite: true)`);
        let doc;
        if (blueprint) {
          const bp = findBlueprint(blueprint, { dirs: env.blueprintDirs });
          if (!bp) throw new ToolError(`ひな形がありません: ${blueprint} (list_blueprints で一覧を見る)`);
          doc = docFromBlueprint(bp, { title, subtitle, docNo, author, theme, date: today() });
        } else {
          if (!type) throw new ToolError('blueprint か type を書いてください');
          const meta = { title, ...(subtitle ? { subtitle } : {}), ...(docNo ? { docNo } : {}), ...(author ? { author } : {}), lang: 'ja', status: 'draft' };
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
        return result({
          file: env.rel(abs),
          outline: outline(doc, catalog),
          ...(bp ? { rules: bp.rules } : {}),
          next: '1) 章ごとに lead (その章の結論を 1 文) を書く 2) 未記入の場所 (placeholder) を patch_doc の replace で中身に置き換える 3) 要点ごとに、根拠の章か図の id を set-doc の meta.focus.points.N.at に書く 4) skim_doc で、拾い読みだけで伝わるかを確かめる 5) render_doc → audit_doc',
        });
      },
    },

    read_doc: {
      description: '文書を読む。id を渡すとそのブロックだけを返す。outline はブロックの木 (id・部品・題) で、patch_doc の id を探すのに使う。requests は人が残した頼み (まだ済んでいないもの) で、対象のブロックを直したら patch_doc の resolve-request で済みにする。',
      inputSchema: { file: z.string(), id: z.string().optional().describe('ブロック id。省略すると文書全体') },
      async handler({ file, id }, env) {
        const abs = env.resolve(file, { doc: true });
        const read = env.read(abs);
        const { doc } = read;
        const catalog = await loadCatalog();
        const requests = openRequests(doc);
        if (!id) return result({ file: env.rel(abs), outline: outline(doc, catalog), ...(requests.length ? { requests } : {}), source: withEdits(read, catalog, abs) });
        let found = null;
        walkBlocks(doc, catalog, (b, info) => { if (!found && b.id === id) found = { block: b, path: info.path }; });
        if (!found) throw new ToolError(`ブロックがありません: ${id}`, { outline: outline(doc, catalog) });
        const mine = requests.filter((q) => q.target === id);
        return result({ file: env.rel(abs), id, path: found.path, block: stringify(found.block, STRINGIFY), ...(mine.length ? { requests: mine } : {}) });
      },
    },

    patch_doc: {
      description: 'ブロック id を指定して文書を部分的に書き換える。書き込む前に文書全体を検証し、誤りがあれば書き込まない。原文の該当範囲だけを差し替えるので、ほかの行 (コメント・並び) は変わらない。bump で版を上げる (改訂履歴に 1 行足し、summary を省くと差分から下書きを作る)。final の文書の中身は bump と一緒でなければ変えられない。request / resolve-request / delete-request は人と AI の頼み (requests、描画には出ない) を足す・済みにする・消す。',
      inputSchema: {
        file: z.string(),
        ops: z.array(z.object({
          op: z.enum(['set', 'replace', 'insert', 'move', 'delete', 'set-doc', 'bump', 'request', 'resolve-request', 'delete-request']),
          id: z.string().optional().describe('対象のブロック id (set / replace / move / delete)。resolve-request / delete-request では頼みの id (req-N)'),
          target: z.string().optional().describe('request: 頼みの対象のブロック id'),
          text: z.string().optional().describe('request: 頼みの文 (何をどう直してほしいか)'),
          reply: z.string().optional().describe('resolve-request: 何をしたか (人が読む)'),
          field: z.string().optional().describe('set: ブロックの中のキー (入れ子は . で区切る。例: items.0.text)。request: 頼みの対象のキー'),
          quote: z.string().optional().describe('request: field の中で頼みの対象にする文言 (原文のまま)'),
          path: z.string().optional().describe('set-doc: 文書のキー (例: meta.title, theme.style.heading)'),
          value: z.any().optional().describe('set / set-doc: 新しい値 (null でキーを消す)'),
          block: z.record(z.string(), z.any()).optional().describe('replace / insert: ブロック (id と part を含む)'),
          parent: z.string().optional().describe('insert / move: 親のブロック id (省略すると body の最上位)'),
          slot: z.string().optional().describe('insert / move: 親のどのキーに入れるか (既定 children。compare は before / after)'),
          index: z.number().int().optional(),
          before: z.string().optional().describe('このブロックの前に入れる'),
          after: z.string().optional().describe('このブロックの後に入れる'),
          version: z.string().optional().describe('bump: 新しい版 (省略すると最後の数を 1 つ進める)'),
          date: z.string().optional().describe('bump: 日付 (省略すると今日)'),
          author: z.string().optional().describe('bump: 改訂した人'),
          summary: z.string().optional().describe('bump: 改訂の内容 (省略すると差分から下書きを作る。人が直して確定する)'),
        })).min(1),
        dry_run: z.boolean().optional().describe('true なら書き込まずに結果だけ返す'),
      },
      async handler({ file, ops, dry_run }, env) {
        const abs = env.resolve(file, { doc: true });
        const read = env.read(abs);
        const { doc: before } = read;
        if (/\.json$/i.test(abs)) throw new ToolError('patch_doc は .jhdoc (と JH Doc の .html) だけを書き換えられます');
        const catalog = await loadCatalog();
        const src = withEdits(read, catalog, abs);
        let r;
        try { r = patchSource(src, ops, catalog, { baseDir: path.dirname(abs), themeDirs: env.themeDirs, partDirs: env.partDirs, today: today() }); } catch (e) {
          if (e instanceof PatchError) throw new ToolError(e.message, { ...(e.index != null ? { op: e.index } : {}), errors: brief(e.errors) });
          throw e;
        }
        if (!dry_run) writeDoc(abs, r.text, r.doc, catalog, env, read.html);
        const d = diffDocs(before, r.doc, catalog);
        return result({
          file: env.rel(abs),
          written: !dry_run,
          changes: diffSummary(d, r.doc, catalog),
          ...(ops.some((o) => o.op === 'bump') ? { version: r.doc.meta.version, revision: r.doc.meta.revisions?.[0] } : {}),
          ...(r.reformatted.length ? { reformatted: r.reformatted, note: 'これらの操作は原文の差し替えができず、書式を整え直した' } : {}),
          warnings: brief(r.warnings),
          ...(r.doc.meta?.focus ? {} : { focus: '要点 (meta.focus) がまだない文書です。大きく書き足すときは、先に set-doc で決めてください' }),
          ...(dry_run ? { source: r.text } : {}),
        });
      },
    },

    validate_doc: {
      description: '文書を検証する (スキーマ・ブロック id・#id 参照・assets・型の規則・版と承認・図の中の id)。誤りにはブロック id が付く。',
      inputSchema: { file: z.string() },
      async handler({ file }, env) {
        const abs = env.resolve(file, { doc: true });
        const { doc } = env.read(abs);
        const catalog = await loadCatalog();
        const v = validate(doc, catalog, { baseDir: path.dirname(abs), themeDirs: env.themeDirs, partDirs: env.partDirs });
        return result({ file: env.rel(abs), ok: v.ok, errors: brief(v.errors), warnings: brief(v.warnings) });
      },
    },

    skim_doc: {
      description: '急いでいる人が拾い読みしたときに目に入る所だけ (題・要点・章の題と一言・図の題・囲み) を、出てくる順に返す。本文は返さない。書き終えたら必ず呼び、これだけを読んで goal が伝わるかを自分で判断する。伝わらなければ、本文を足すのではなく、要点・lead・図を直す。重みの崩れ (文の壁・強調のしすぎ・要点と関係ない長い章など) も issues で返す。',
      inputSchema: { file: z.string() },
      async handler({ file }, env) {
        const abs = env.resolve(file, { doc: true });
        const { doc } = env.read(abs);
        const { catalog } = withCustomParts(await loadCatalog(), env.partDirs);
        const r = skim(doc, catalog);
        return result({
          file: env.rel(abs),
          ...(r.focus ? { reader: r.focus.reader, goal: r.focus.goal } : {}),
          skim: r.skim.map(skimLine),
          seconds: r.seconds,
          fullReadMinutes: r.minutes,
          weight: r.weight,
          issues: r.issues,
          check: [
            r.focus?.goal ? `skim だけを読んで、「${r.focus.goal}」ができるか` : 'skim だけを読んで、読み手が何をすればよいか分かるか',
            '題と lead が、話題の名前ではなく、分かったことを言っているか',
            '要点と lead が、本文の事実より強くなっていないか (「必ず」「だけ」、未確認を断定にしたもの)',
            '要点の 1 つ目が、読み手に一番困ることか。ほかと同じ重さになっていないか',
            'なくても goal に困らない段落はどれか (消すか、more に入れる)',
          ],
        });
      },
    },

    render_doc: {
      description: 'HTML を書き出す (そのままブラウザで開ける 1 ファイル)。pdf: true で PDF も作る (document は A4 縦、slides は 1 枚 1 ページ)。compare に前の版 (ファイルか git の版 HEAD~1:path) を渡すと、「変更点を表示」の切り替えと変更の印を入れる。',
      inputSchema: {
        file: z.string(),
        out: z.string().optional().describe('HTML の出力先 (省略すると文書と同じ名前の .html)'),
        pdf: z.boolean().optional(),
        no_source: z.boolean().optional().describe('元データを HTML に埋め込まない'),
        compare: z.string().optional().describe('前の版: 作業フォルダの中のファイル、または git の版 (例 HEAD~1:docs/plan.jhdoc)'),
        draw: z.enum(['server', 'client']).optional().describe('本文の描き方。server (既定) は描いた本文を HTML に書く。client は本文を書かず、開いたときにブラウザが元データから描く (HTML はデータと仕組みだけになり、差分はデータだけに出る。JavaScript が要る)。省略すると、出力先が既にあればその描き方に合わせる'),
        engine: z.enum(['inline', 'shared']).optional().describe('表示の仕組み (CSS・JS)。inline (既定) は HTML に埋めた 1 ファイル。shared は出力先の横の jhdoc-engine/ に別ファイルで置き、HTML はデータと本文だけになる (同じフォルダの資料で共有でき、差分はデータだけに出る)。省略すると、出力先が既にあればその持ち方に合わせる'),
      },
      async handler({ file, out, pdf, no_source, compare, engine, draw }, env) {
        const abs = env.resolve(file, { doc: true });
        const outAbs = env.resolve(out || abs.replace(DOC_RE, '.html'));
        if (!/\.html?$/i.test(outAbs)) throw new ToolError('out は .html で終わるファイルにしてください');
        if (no_source && outAbs === abs) throw new ToolError('原文を埋めた HTML を、原文なしで上書きすると直せなくなります。out に別のファイルを渡してください');
        const read = env.read(abs);
        const { doc } = read;
        const catalog = await loadCatalog();
        const prev = compare ? env.previous(compare) : null;
        const sourceText = no_source || /\.json$/i.test(abs) ? null : withEdits(read, catalog, abs);
        const prevMode = fs.existsSync(outAbs) ? engineModeOf(fs.readFileSync(outAbs, 'utf8')) : { engine: 'inline', draw: 'server' };
        const mode = { ...prevMode, ...(engine ? { engine } : {}), ...(draw ? { draw } : {}) };
        if (engine === 'inline') delete mode.engineDir;
        const r = renderOrFail(doc, catalog, { baseDir: path.dirname(abs), source: !no_source, sourceText, themeDirs: env.themeDirs, partDirs: env.partDirs, compare: prev, minify: true, sourceName: DOC_RE.test(abs) ? path.basename(abs) : '', ...mode });
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, r.html);
        const engineWritten = writeEngineFiles(outAbs, r.engineFiles);
        const res = { html: env.rel(outAbs), bytes: Buffer.byteLength(r.html), engine: mode.engine, draw: r.draw, warnings: brief(r.warnings) };
        if (r.engineFiles) res.engineFiles = r.engineFiles.map((f) => f.name);
        if (engineWritten.length) res.engineWritten = engineWritten.map((f) => env.rel(f));
        if (r.diff) res.changes = diffSummary(r.diff, doc, catalog);
        if (pdf) {
          const { pdfHtml } = await import('../../jhdoc/src/browser.js');
          const pdfFile = outAbs.replace(/\.html?$/i, '.pdf');
          await pdfHtml(outAbs, pdfFile);
          res.pdf = env.rel(pdfFile);
        }
        return result(res);
      },
    },

    diff_doc: {
      description: '2 つの版を比べ、追加・変更・削除されたブロックをデータで返す (ブロックを id で突き合わせる。並べ替えだけは変更にしない)。summary は改訂履歴の下書きに使える。against は前の版のファイルか git の版 (HEAD~1:path)。',
      inputSchema: {
        file: z.string().describe('今の版'),
        against: z.string().describe('前の版: 作業フォルダの中のファイル、または git の版 (例 HEAD:docs/plan.jhdoc)'),
      },
      async handler({ file, against }, env) {
        const abs = env.resolve(file, { doc: true });
        const { doc } = env.read(abs);
        const prev = env.previous(against);
        const catalog = await loadCatalog();
        return result({ file: env.rel(abs), against, ...diffForAi(diffDocs(prev, doc, catalog), doc, catalog) });
      },
    },

    audit_doc: {
      description: 'ブラウザで開いて監査する。slides: はみ出し・切れ・重なり・コントラスト・図のデータ。document: 未記入・壊れた参照・横スクロール・長すぎる文・章の組み立て。どちらも JS のエラーと外部通信。指摘にはブロック id が付くので、その id を patch_doc で直す。',
      inputSchema: { file: z.string() },
      async handler({ file }, env) {
        const abs = env.resolve(file, { doc: true });
        const { doc } = env.read(abs);
        const catalog = await loadCatalog();
        const { html } = renderOrFail(doc, catalog, { baseDir: path.dirname(abs), themeDirs: env.themeDirs, partDirs: env.partDirs });
        const { auditHtml } = await import('../../jhdoc/src/browser.js');
        const r = await withHtml(html, 'audit', (f) => auditHtml(f));
        return result({ file: env.rel(abs), ...r });
      },
    },

    screenshot_doc: {
      description: 'スクリーンショットを返す。slides: スライド番号 (pages) ごとの最終状態。document: 上から画面の高さごと (mobile: true でスマホ幅)。見た目を確かめるときに使う。',
      inputSchema: {
        file: z.string(),
        pages: z.array(z.number().int().min(1)).optional().describe('slides はスライド番号、document は何画面目か。省略すると先頭から最大 8 枚'),
        mobile: z.boolean().optional(),
      },
      async handler({ file, pages, mobile }, env) {
        const abs = env.resolve(file, { doc: true });
        const { doc } = env.read(abs);
        const catalog = await loadCatalog();
        const { html } = renderOrFail(doc, catalog, { baseDir: path.dirname(abs), themeDirs: env.themeDirs, partDirs: env.partDirs });
        const { screenshotHtml } = await import('../../jhdoc/src/browser.js');
        const r = await withHtml(html, 'shot', (f) => screenshotHtml(f, { pages, mobile }));
        const content = [text({ file: env.rel(abs), type: r.type, total: r.total, images: r.images.map((i) => i.label) })];
        for (const img of r.images) content.push({ type: 'image', data: img.data.toString('base64'), mimeType: 'image/jpeg' });
        return { content };
      },
    },

    create_theme: {
      description: '自作テーマ (作業フォルダの themes/<id>.theme.yaml) を作る。CSS は書けず、同梱テーマ (base) の上にスタイルの選択肢 (style) とトークン (tokens: 色・フォント・長さ) と部品ごとの既定 (parts) を重ねる。文書からは theme.base: <id> で使う。「ロゴの色に合わせて」「落ち着いた感じで」と頼まれたら、accent などの色と style を選んで作り、preview_themes で確かめる。',
      inputSchema: {
        id: z.string().describe('テーマの id (英小文字・数字・-)'),
        label: z.string().optional().describe('テーマの名前 (例: ACME 社内標準)'),
        base: z.string().describe('土台にする同梱テーマ (default / corporate / dark / mono / pop / jh-light / jh-dark / jh-paper / jh-old-paper / jh-washi / jh-kakejiku)'),
        style: z.record(z.string(), z.string()).optional().describe('スタイルの選択肢 (heading / card / table / density / radius / cover / numbering / width)'),
        tokens: z.record(z.string(), z.string()).optional().describe('トークン (accent / accent-2 / bg / fg / font-heading など)'),
        parts: z.record(z.string(), z.record(z.string(), z.union([z.string(), z.boolean()]))).optional()
          .describe('部品ごとの既定 (例: { card: { variant: accent }, callout: { variant: warn } })。書けるキーは get_guide の partDefaults'),
        overwrite: z.boolean().optional(),
      },
      async handler({ id, label, base, style, tokens, parts, overwrite }, env) {
        const theme = { id, ...(label ? { label } : {}), base, ...(style ? { style } : {}), ...(tokens ? { tokens } : {}), ...(parts ? { parts } : {}) };
        const errors = [...checkCustomTheme(theme), ...(parts ? checkPartDefaults(parts, withCustomParts(await loadCatalog(), env.partDirs).catalog) : [])];
        if (errors.length) throw new ToolError('テーマを作れません', { errors });
        const file = path.join(env.themeDirs[0], `${id}.theme.yaml`);
        if (fs.existsSync(file) && !overwrite) throw new ToolError(`既にあります: ${env.rel(file)} (上書きするなら overwrite: true)`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `# JH Doc の自作テーマ (仕様 6.2)。CSS は書けない。文書からは theme.base: ${id} で使う\n${stringify(theme, STRINGIFY)}`);
        return result({ file: env.rel(file), theme, next: 'preview_themes で資料に当てた見た目を確かめる' });
      },
    },

    create_part: {
      description: '自作部品 (作業フォルダの parts/<name>.part.yaml) を作る。同梱の部品を並べた骨組み (template) と、差し込む値 (params) だけを書ける (HTML・CSS は書けない)。文書からは part: x-<name> で使い、params の値を書く。組織で繰り返し使う形 (決定事項・リスク・課題の票など) に使う。template の文字の中の {{値の名前}} に値が入る。値がまるごと {{名前}} の欄は、エディタで直接直せる。',
      inputSchema: {
        name: z.string().describe('部品の名前 (英小文字・数字・-)。文書からは x-<name>'),
        label: z.string().optional().describe('部品の名前 (人が読む。例: 決定事項)'),
        use: z.string().optional().describe('使いどころ (AI と人が読む)'),
        params: z.record(z.string(), z.object({ label: z.string().optional(), required: z.boolean().optional() })).optional().describe('差し込む値。{ 名前: { label, required } }。値はすべて文字 (インライン記法を書ける)'),
        template: z.array(z.record(z.string(), z.any())).min(1).describe('同梱の部品のブロックの並び (id と part を含む。section / slide / toc / revision-history / placeholder と caption は使えない)'),
        overwrite: z.boolean().optional(),
      },
      async handler({ name, label, use, params, template, overwrite }, env) {
        const def = { name, ...(label ? { label } : {}), ...(use ? { use } : {}), ...(params ? { params } : {}), template };
        const errors = checkCustomPart(def, await loadCatalog());
        if (errors.length) throw new ToolError('自作部品を作れません', { errors });
        const file = path.join(env.partDirs[0], `${name}.part.yaml`);
        if (fs.existsSync(file) && !overwrite) throw new ToolError(`既にあります: ${env.rel(file)} (上書きするなら overwrite: true)`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `# JH Doc の自作部品。HTML / CSS は書けない。文書からは part: x-${name} で使う
${stringify(def, STRINGIFY)}`);
        const example = `{ id: ${name}-1, part: x-${name}${Object.keys(params || {}).map((k) => `, ${k}: …`).join('')} }`;
        return result({ file: env.rel(file), part: `x-${name}`, example, next: 'patch_doc の insert で文書に置き、validate_doc で確かめる' });
      },
    },

    preview_themes: {
      description: '資料を複数のテーマで描き、並べた 1 枚の画像を返す (各テーマの既定の見た目を比べるため、文書の style と tokens は外して描く)。themes を省くと、同梱テーマと作業フォルダの自作テーマすべて。page は slides のスライド番号 (既定 1)、document は先頭の画面。',
      inputSchema: {
        file: z.string(),
        themes: z.array(z.string()).optional(),
        page: z.number().int().min(1).optional(),
      },
      async handler({ file, themes, page }, env) {
        const abs = env.resolve(file, { doc: true });
        const { doc } = env.read(abs);
        const catalog = await loadCatalog();
        const list = themes?.length ? themes : [...builtinThemes(), ...customThemeIds(env)];
        const browser = await import('../../jhdoc/src/browser.js');
        const tiles = [];
        const failed = [];
        for (const t of list) {
          const variant = { ...doc, theme: { base: t } };
          let html;
          try { ({ html } = render(variant, catalog, { baseDir: path.dirname(abs), themeDirs: env.themeDirs, partDirs: env.partDirs })); } catch (e) {
            failed.push({ theme: t, error: e instanceof ValidationError ? brief(e.errors).map((x) => x.message).join(' / ') : e.message });
            continue;
          }
          const shot = await withHtml(html, `theme-${t}`, (f) => browser.screenshotHtml(f, { pages: [page || 1], scale: 0.5 }));
          if (shot.images[0]) tiles.push({ label: t, data: shot.images[0].data });
        }
        if (!tiles.length) throw new ToolError('どのテーマでも描画できませんでした', { failed });
        const grid = await browser.composeImages(tiles, { columns: tiles.length > 4 ? 3 : 2 });
        return {
          content: [
            text({ file: env.rel(abs), themes: tiles.map((t) => t.label), ...(failed.length ? { failed } : {}) }),
            { type: 'image', data: grid.toString('base64'), mimeType: 'image/jpeg' },
          ],
        };
      },
    },
  };

  // 呼ぶたびに作業フォルダを決め、誤りは isError の結果にする (MCP のクライアントが AI に見せられるように)
  for (const t of Object.values(tools)) {
    const h = t.handler;
    t.handler = async (args) => {
      try {
        const client = (getRoots && (await getRoots())) || (getRoot && [await getRoot()].filter(Boolean)) || [];
        const primary = client[0] || root;
        return await h(args || {}, makeEnv(primary, [...client.slice(1), root, ...roots]));
      } catch (e) {
        if (e instanceof ToolError) return fail(e.message, e.extra);
        return fail(String(e && e.message ? e.message : e));
      }
    };
  }
  return tools;
}

/** 作業フォルダの themes/ にある自作テーマの id (読めるものだけ) */
function customThemeIds(env) {
  const out = [];
  for (const dir of env.themeDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      const m = /^([a-z0-9][a-z0-9-]*)\.theme\.yaml$/.exec(f);
      if (m && loadCustomTheme(m[1], env.themeDirs).theme) out.push(m[1]);
    }
  }
  return out;
}

/** 重点の決め方。get_guide の一番最初に返す */
export const EMPHASIS = {
  why: '正しいことを全部、同じ重さで並べた文書は、読み手が大事な所を探すことになる。書く量ではなく、重さの差を付ける。図にするのも、要点を速く伝えるため',
  steps: [
    '読み手と goal を決める: 誰が、読んだあと何をするか。goal に要らないことは書かない',
    '要点を 1〜3 個選ぶ: 「1 つしか覚えてもらえないなら何か」を 1 番にする。言い切る文にする (「性能について」→「検索は 500ms を超えると使われない」)。create_doc の points に渡す',
    '章ごとに lead を書く: その章の結論を 1 文で。題と lead だけをつないで読んで、話が通るようにする',
    '伝えたいことに合う形を選ぶ (forms)。形にできるものを文で説明しない。図を置いたら、同じことを文でくり返さない',
    '言い切っても、事実を強めない: 元の資料にない「必ず」「だけ」「すべて」を足さない。確かめていないことは「未確認」のまま短くする',
    '細かい話を more に畳む: 経緯・例外・全部の一覧・計算の内訳。全員に要る注意は畳まない',
    'skim_doc で、拾い読みだけで goal に届くかを確かめる。足りなければ本文を増やさず、要点・lead・図を直す',
  ],
  levels: {
    '1 要点': 'keypoints (meta.focus.points)。3 つまで。文書の一番上',
    '2 拾い読み': '章の題と lead・図の caption・callout。callout は読み飛ばすと困るものだけ (章の数まで)',
    '3 本文': '根拠。太字は 1 段落に 1 か所まで',
    '4 細かい話': 'more に畳む',
  },
  forms: {
    '全体のつながり': 'system-map / diagram',
    '順番・やり取り': 'diagram (steps の note)・seq-diagram。担当が分かれるなら swimlane',
    '上下の構成': 'layers',
    '1 つの操作がどの層を通るか': 'layers の view: 3d (flows)',
    'どこで動き、どの線が外へ出るか': 'system-map の view: 3d',
    '画面の重なりの順': 'screen-layers',
    '数の増え方': 'chart の line・area',
    '大きさの比べ・順位': 'chart の hbar・bar',
    '増減の理由': 'chart の waterfall',
    '内訳': 'chart の stacked・share',
    '目標に届いたか': 'chart の bullet',
    '良くなった度合い': 'chart の dumbbell。画面なら compare',
    '1〜4 個の数字': 'stats',
    '選ぶための比べ': 'table (勧める行を accentRows)',
    '実行すること': 'procedure',
    '決めたことと理由': 'card か table を 1 件 1 行',
    '条件や値を引く': 'deflist・table (filter)',
  },
  limits: '文だけを 400 文字より長く続けない。要点の根拠でない章を、全体の 3 割より大きくしない',
};

export const GUIDE_RULES = [
  'データ (YAML) だけを書く。HTML・CSS・JS は書けない (文字に書いた <b> などは文字のまま出る)',
  '決まった部品で書けない内容だけ、自由なブロックを使う。まとまった文章は markdown (テーマに合う)、それでも表せない見た目だけ html (HTML と CSS。スクリプトは動かず、外へ通信しない)。自由なブロックは細かく直す・比べる・検証することができないので、決まった部品で書けるならそちらを使う',
  '資料の種類に合うひな形があれば、create_doc の blueprint で作り、ひな形の規則 (rules) に従って placeholder を埋める',
  'すべてのブロックに id (英小文字・数字・-、1〜40 文字、文書全体で一意) を付ける。一度付けた id は変えない',
  'ブロックは { id, part, ...部品のデータ }。共通のキーは variant / step / hidden / note / children',
  '部品のデータは部品のスキーマに合わせる (知らないキーは誤りになる)。迷ったら get_guide の parts で見本を見る',
  '文字の装飾はインライン記法だけ: **太字** *斜体* `code` [文字](https://...) [文字](#id) [](#id) (番号に置き換わる) [文字](02-other.html) (同じフォルダの別の資料) [文字]{.accent} [Ctrl]{.kbd} [NEW]{.badge} {{name}} (vars の変数)',
  '読む人が貼り付けるコマンドは command (手順の中なら procedure の run) に書き、結果は expect に書く。code はコードを説明するときだけ。手順書の procedure は interactive: true にすると、読む人が手順ごとに「完了」を付けられる。手順の間に code を挟まない',
  '版番号・環境名など読む人が決める値は vars で宣言し、本文・command・expect では {{name}} と書く (読む人が入れた値に置き換わる)',
  '読む人が選ぶ分かれ道 (公開の方法・OS など) は tabs にする。並べて両方を読ませない。同じ選択の tabs には同じ group を付ける',
  'システム関連図と画面遷移図は system-map。箱を at: [列, 行] に置き (自動配置はしない)、代表的な流れを scenarios に書く。図の文字が重なったら bend / labelAt で直し、screenshot_doc で確かめる',
  '画像は assets に名前で登録し、部品からは名前で参照する (URL を直接書かない)',
  '見た目は theme (base・style・tokens) だけで変える。tokens は色・フォント・長さだけ。組織の見た目は create_theme で自作テーマにする',
  '数値・実行結果は与えられた事実だけを書く。作らない',
  '直すときは patch_doc で id を指定する (文書全体を書き直さない)。書いたら validate_doc → render_doc → audit_doc で確かめる',
  '正式な文書の版を上げるときは patch_doc の bump を使う (改訂履歴の summary は差分から下書きされるので、人に確かめてもらう)',
  '組織の決まった形 (決定事項・リスクなど) は、ワークスペースの parts/ に自作部品 (x-名前) があればそれを使う。get_guide の customParts を見る',
  '部品の見た目の既定 (いつも accent のカードなど) は theme.parts か自作テーマの parts で決める。ブロックごとに同じ variant を書き並べない',
  '文書の requests は人が残した頼み。read_doc で読み、target のブロックを直したら resolve-request で済みにし、reply に何をしたかを書く。field と quote があれば、そのブロックの欄の中のその文言についての頼み。頼みを消すのは人に任せる',
];
