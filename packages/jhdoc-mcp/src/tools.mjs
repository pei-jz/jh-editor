// JH Doc の MCP の道具 (仕様 12 章)。server.mjs が登録する。中身はここだけで完結し、テストから直接呼べる。
//
//   get_guide       型の説明・書き方の規則・部品カタログ (部品ごとの guide。指定した部品はスキーマと見本も)
//   create_doc      新しい文書を作る (型・題・テーマ)
//   read_doc        文書を読む (全体、または id を指定してそのブロックだけ) と、ブロックの木
//   patch_doc       id を指定してブロックを追加・置き換え・移動・削除、値を書き換える (書き込む前に検証する)
//   validate_doc    検証 (スキーマ・参照・型の規則・版と承認)
//   render_doc      HTML (と PDF) を書き出す
//   audit_doc       ブラウザで開いて監査する。指摘にはブロック id が付く
//   screenshot_doc  スクリーンショット
//
// 読み書きできるのは root (作業フォルダ) の中の .jhdoc.yaml / .jhdoc.json と、その出力だけ。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stringify } from 'yaml';
import { z } from 'zod';
import {
  loadCatalog, parseSource, LoadError, validate, render, ValidationError, builtinThemes,
} from '../../jhdoc/src/index.js';
import { patchSource, PatchError } from '../../jhdoc/src/patch.js';
import { walkBlocks } from '../../jhdoc/src/walk.js';
import { partDataSchema } from '../../jhdoc/src/catalog.js';
import { CATALOG_DIR } from '../../jhdoc/src/catalog.js';

const DOC_RE = /\.jhdoc\.(ya?ml|json)$/i;
const text = (t) => ({ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) });
const result = (obj) => ({ content: [text(obj)] });
const fail = (message, extra = {}) => ({ isError: true, content: [text({ error: message, ...extra })] });

/** 道具の誤り (isError で返す) */
export class ToolError extends Error {
  constructor(message, extra = {}) { super(message); this.extra = extra; }
}

const isInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * @param {{ root?: string }} [opts]
 * @returns {Record<string, { description: string, inputSchema: object, handler: (args) => Promise<object> }>}
 */
export function createTools({ root = process.cwd() } = {}) {
  const ROOT = path.resolve(root);

  /** 作業フォルダの中のパスにする (外を指していれば誤り) */
  function resolveIn(p, { doc = false } = {}) {
    if (typeof p !== 'string' || !p.trim()) throw new ToolError('file を書いてください');
    const abs = path.resolve(ROOT, p);
    if (!isInside(abs, ROOT)) throw new ToolError(`作業フォルダ (${ROOT}) の外のファイルは扱えません: ${p}`);
    if (doc && !DOC_RE.test(abs)) throw new ToolError(`文書のファイル名は .jhdoc.yaml (または .jhdoc.json) にしてください: ${p}`);
    return abs;
  }
  const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join('/');

  function readDocFile(abs) {
    if (!fs.existsSync(abs)) throw new ToolError(`文書がありません: ${rel(abs)}`);
    const src = fs.readFileSync(abs, 'utf8');
    try {
      return { src, doc: parseSource(src, { format: /\.json$/i.test(abs) ? 'json' : 'yaml' }) };
    } catch (e) {
      if (e instanceof LoadError) throw new ToolError('文書を読めません', { errors: e.errors });
      throw e;
    }
  }

  /** ブロックの木 (id・部品・題) */
  function outline(doc, catalog) {
    const slots = ['children', ...new Set([...catalog.parts.values()].flatMap((p) => p.slots || []))];
    const walk = (list) => (Array.isArray(list) ? list.filter((b) => b && typeof b === 'object').map((b) => {
      const node = { id: b.id, part: b.part };
      const label = b.title ?? b.caption ?? (typeof b.text === 'string' ? b.text.slice(0, 30) : undefined);
      if (label != null) node.title = String(label);
      if (b.hidden) node.hidden = true;
      const kids = slots.flatMap((s) => walk(b[s]));
      if (kids.length) node.children = kids;
      return node;
    }) : []);
    return walk(doc.body);
  }

  const brief = (issues) => issues.map((e) => ({ code: e.code, id: e.id, message: e.message }));

  async function withRendered(abs, fn) {
    const catalog = await loadCatalog();
    const { doc } = readDocFile(abs);
    let html;
    try { ({ html } = render(doc, catalog, { baseDir: path.dirname(abs) })); } catch (e) {
      if (e instanceof ValidationError) throw new ToolError('文書に誤りがあるので描画できません', { errors: brief(e.errors) });
      throw e;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc-mcp-'));
    const file = path.join(dir, path.basename(abs).replace(DOC_RE, '') + '.html');
    fs.writeFileSync(file, html);
    try { return await fn(file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  const tools = {
    get_guide: {
      description: '資料を書く前に必ず呼ぶ。型 (slides / document) の説明、データの書き方の規則、部品カタログ (各部品の使いどころ・避けること) を返す。parts に部品名を渡すと、その部品のデータのスキーマと見本も返す。',
      inputSchema: {
        type: z.enum(['slides', 'document']).optional().describe('作る資料の型。省略すると両方'),
        parts: z.array(z.string()).optional().describe('スキーマと見本を見たい部品名 (例: ["card", "diagram"])'),
      },
      async handler({ type, parts }) {
        const catalog = await loadCatalog();
        const forbid = type ? catalog.types[type]?.forbid || [] : [];
        const list = [...catalog.parts.values()].filter((p) => !forbid.includes(p.name));
        const out = {
          rules: GUIDE_RULES,
          types: {
            slides: 'スライド。body の最上位は slide だけ。slide の children に部品を置く。step: n で → キーの n 回目に出す',
            document: '縦に読む文書。body に section (章) を置き、中に部品を書く。toc / revision-history は章の前に置く。step は無視される',
          },
          themes: builtinThemes(),
          styleOptions: { heading: ['plain', 'underline', 'band', 'bar', 'numbered-box'], card: ['flat', 'shadow', 'outline', 'tint'], table: ['lined', 'striped', 'grid', 'minimal'], density: ['compact', 'normal', 'relaxed'], radius: ['none', 'small', 'large'], cover: ['classic', 'band', 'split', 'image', 'minimal'], numbering: ['decimal', 'chapter', 'none'] },
          parts: Object.fromEntries(list.map((p) => [p.name, {
            ...p.guide,
            ...(p.variants?.length ? { variants: p.variants } : {}),
            ...(p.children && p.children !== 'none' ? { children: p.children } : {}),
            ...(p.caption ? { caption: p.caption } : {}),
          }])),
        };
        if (parts?.length) {
          out.details = {};
          for (const name of parts) {
            const p = catalog.parts.get(name);
            if (!p) { out.details[name] = { error: 'カタログにない部品です' }; continue; }
            out.details[name] = {
              schema: partDataSchema(p),
              sample: fs.readFileSync(path.join(CATALOG_DIR, 'parts', name, 'sample.yaml'), 'utf8'),
            };
          }
        }
        return result(out);
      },
    },

    create_doc: {
      description: '新しい文書 (.jhdoc.yaml) を作る。骨組み (slides: 表紙と結び / document: 目次と章 1 つ) を書くので、patch_doc で中身を足していく。',
      inputSchema: {
        file: z.string().describe('作るファイル (作業フォルダからの相対パス。.jhdoc.yaml で終わる)'),
        type: z.enum(['slides', 'document']),
        title: z.string().min(1),
        subtitle: z.string().optional(),
        theme: z.string().optional().describe(`テーマ (${'default / corporate / dark / mono / pop'})`),
        docNo: z.string().optional().describe('document の文書番号'),
        overwrite: z.boolean().optional().describe('既にあるファイルを上書きする (既定 false)'),
      },
      async handler({ file, type, title, subtitle, theme, docNo, overwrite }) {
        const abs = resolveIn(file, { doc: true });
        if (fs.existsSync(abs) && !overwrite) throw new ToolError(`既にあります: ${rel(abs)} (上書きするなら overwrite: true)`);
        const meta = { title, ...(subtitle ? { subtitle } : {}), ...(docNo ? { docNo } : {}), lang: 'ja', status: 'draft' };
        const doc = { jhdoc: 1, type, catalog: 1, meta, theme: { base: theme || 'default' } };
        doc.body = type === 'slides'
          ? [
            { id: 'cover', part: 'slide', layout: 'title', title, ...(subtitle ? { subtitle } : {}) },
            { id: 'end', part: 'slide', layout: 'end', title: 'ご清聴ありがとうございました' },
          ]
          : [
            { id: 'toc', part: 'toc', depth: 2 },
            { id: 'intro', part: 'section', title: '目的', children: [{ id: 'intro-body', part: 'placeholder', intent: 'この文書の目的と範囲' }] },
          ];
        const catalog = await loadCatalog();
        const v = validate(doc, catalog, { baseDir: path.dirname(abs) });
        if (!v.ok) throw new ToolError('骨組みを作れません', { errors: brief(v.errors) });
        const src = `# JH Doc (${type})。データだけを書く (HTML / CSS は書けない)。書き方は MCP の get_guide を参照\n${stringify(doc, { lineWidth: 0, flowCollectionPadding: false })}`;
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, src);
        return result({ file: rel(abs), outline: outline(doc, catalog), next: 'patch_doc で中身を足し、validate_doc → render_doc → audit_doc で確かめる' });
      },
    },

    read_doc: {
      description: '文書を読む。id を渡すとそのブロックだけを返す。outline はブロックの木 (id・部品・題) で、patch_doc の id を探すのに使う。',
      inputSchema: {
        file: z.string(),
        id: z.string().optional().describe('ブロック id。省略すると文書全体'),
      },
      async handler({ file, id }) {
        const abs = resolveIn(file, { doc: true });
        const { src, doc } = readDocFile(abs);
        const catalog = await loadCatalog();
        if (!id) return result({ file: rel(abs), outline: outline(doc, catalog), source: src });
        let found = null;
        walkBlocks(doc, catalog, (b, info) => { if (!found && b.id === id) found = { block: b, path: info.path }; });
        if (!found) throw new ToolError(`ブロックがありません: ${id}`, { outline: outline(doc, catalog) });
        return result({ file: rel(abs), id, path: found.path, block: stringify(found.block, { lineWidth: 0, flowCollectionPadding: false }) });
      },
    },

    patch_doc: {
      description: 'ブロック id を指定して文書を部分的に書き換える。書き込む前に文書全体を検証し、誤りがあれば書き込まない。原文の該当範囲だけを差し替えるので、ほかの行 (コメント・並び) は変わらない。',
      inputSchema: {
        file: z.string(),
        ops: z.array(z.object({
          op: z.enum(['set', 'replace', 'insert', 'move', 'delete', 'set-doc']),
          id: z.string().optional().describe('対象のブロック id (set / replace / move / delete)'),
          field: z.string().optional().describe('set: ブロックの中のキー (入れ子は . で区切る。例: items.0.text)'),
          path: z.string().optional().describe('set-doc: 文書のキー (例: meta.title, theme.style.heading)'),
          value: z.any().optional().describe('set / set-doc: 新しい値 (null でキーを消す)'),
          block: z.record(z.string(), z.any()).optional().describe('replace / insert: ブロック (id と part を含む)'),
          parent: z.string().optional().describe('insert / move: 親のブロック id (省略すると body の最上位)'),
          slot: z.string().optional().describe('insert / move: 親のどのキーに入れるか (既定 children。compare は before / after)'),
          index: z.number().int().optional(),
          before: z.string().optional().describe('このブロックの前に入れる'),
          after: z.string().optional().describe('このブロックの後に入れる'),
        })).min(1),
        dry_run: z.boolean().optional().describe('true なら書き込まずに結果だけ返す'),
      },
      async handler({ file, ops, dry_run }) {
        const abs = resolveIn(file, { doc: true });
        const { src } = readDocFile(abs);
        if (/\.json$/i.test(abs)) throw new ToolError('patch_doc は .jhdoc.yaml だけを書き換えられます');
        const catalog = await loadCatalog();
        let r;
        try { r = patchSource(src, ops, catalog, { baseDir: path.dirname(abs) }); } catch (e) {
          if (e instanceof PatchError) throw new ToolError(e.message, { ...(e.index != null ? { op: e.index } : {}), errors: brief(e.errors) });
          throw e;
        }
        if (!dry_run) fs.writeFileSync(abs, r.text);
        return result({
          file: rel(abs),
          written: !dry_run,
          ...(r.reformatted.length ? { reformatted: r.reformatted, note: 'これらの操作は原文の差し替えができず、書式を整え直した' } : {}),
          warnings: brief(r.warnings),
          ...(dry_run ? { source: r.text } : {}),
        });
      },
    },

    validate_doc: {
      description: '文書を検証する (スキーマ・ブロック id・#id 参照・assets・型の規則・版と承認・図の中の id)。誤りにはブロック id が付く。',
      inputSchema: { file: z.string() },
      async handler({ file }) {
        const abs = resolveIn(file, { doc: true });
        const { doc } = readDocFile(abs);
        const catalog = await loadCatalog();
        const v = validate(doc, catalog, { baseDir: path.dirname(abs) });
        return result({ file: rel(abs), ok: v.ok, errors: brief(v.errors), warnings: brief(v.warnings) });
      },
    },

    render_doc: {
      description: 'HTML を書き出す (そのままブラウザで開ける 1 ファイル)。pdf: true で PDF も作る (document は A4 縦、slides は 1 枚 1 ページ)。',
      inputSchema: {
        file: z.string(),
        out: z.string().optional().describe('HTML の出力先 (省略すると文書と同じ名前の .html)'),
        pdf: z.boolean().optional(),
        no_source: z.boolean().optional().describe('元データを HTML に埋め込まない'),
      },
      async handler({ file, out, pdf, no_source }) {
        const abs = resolveIn(file, { doc: true });
        const outAbs = resolveIn(out || abs.replace(DOC_RE, '.html'));
        if (!/\.html?$/i.test(outAbs)) throw new ToolError('out は .html で終わるファイルにしてください');
        const { doc } = readDocFile(abs);
        const catalog = await loadCatalog();
        let r;
        try { r = render(doc, catalog, { baseDir: path.dirname(abs), source: !no_source }); } catch (e) {
          if (e instanceof ValidationError) throw new ToolError('文書に誤りがあるので描画できません', { errors: brief(e.errors) });
          throw e;
        }
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, r.html);
        const res = { html: rel(outAbs), bytes: Buffer.byteLength(r.html), warnings: brief(r.warnings) };
        if (pdf) {
          const { pdfHtml } = await import('../../jhdoc/src/browser.js');
          const pdfFile = outAbs.replace(/\.html?$/i, '.pdf');
          await pdfHtml(outAbs, pdfFile);
          res.pdf = rel(pdfFile);
        }
        return result(res);
      },
    },

    audit_doc: {
      description: 'ブラウザで開いて監査する。slides: はみ出し・切れ・重なり・コントラスト・図のデータ。document: 未記入・壊れた参照・横スクロール・長すぎる文・章の組み立て。どちらも JS のエラーと外部通信。指摘にはブロック id が付くので、その id を patch_doc で直す。',
      inputSchema: { file: z.string() },
      async handler({ file }) {
        const abs = resolveIn(file, { doc: true });
        const { auditHtml } = await import('../../jhdoc/src/browser.js');
        const r = await withRendered(abs, (html) => auditHtml(html));
        return result({ file: rel(abs), ...r });
      },
    },

    screenshot_doc: {
      description: 'スクリーンショットを返す。slides: スライド番号 (pages) ごとの最終状態。document: 上から画面の高さごと (mobile: true でスマホ幅)。見た目を確かめるときに使う。',
      inputSchema: {
        file: z.string(),
        pages: z.array(z.number().int().min(1)).optional().describe('slides はスライド番号、document は何画面目か。省略すると先頭から最大 8 枚'),
        mobile: z.boolean().optional(),
      },
      async handler({ file, pages, mobile }) {
        const abs = resolveIn(file, { doc: true });
        const { screenshotHtml } = await import('../../jhdoc/src/browser.js');
        const r = await withRendered(abs, (html) => screenshotHtml(html, { pages, mobile }));
        const content = [text({ file: rel(abs), type: r.type, total: r.total, images: r.images.map((i) => i.label) })];
        for (const img of r.images) content.push({ type: 'image', data: img.data.toString('base64'), mimeType: 'image/jpeg' });
        return { content };
      },
    },
  };

  // 誤りは isError の結果にする (MCP のクライアントが AI に見せられるように)
  for (const t of Object.values(tools)) {
    const h = t.handler;
    t.handler = async (args) => {
      try { return await h(args || {}); } catch (e) {
        if (e instanceof ToolError) return fail(e.message, e.extra);
        return fail(String(e && e.message ? e.message : e));
      }
    };
  }
  return tools;
}

export const GUIDE_RULES = [
  'データ (YAML) だけを書く。HTML・CSS・JS は書けない (文字に書いた <b> などは文字のまま出る)',
  'すべてのブロックに id (英小文字・数字・-、1〜40 文字、文書全体で一意) を付ける。一度付けた id は変えない',
  'ブロックは { id, part, ...部品のデータ }。共通のキーは variant / step / hidden / note / children',
  '部品のデータは部品のスキーマに合わせる (知らないキーは誤りになる)。迷ったら get_guide の parts で見本を見る',
  '文字の装飾はインライン記法だけ: **太字** *斜体* `code` [文字](https://...) [文字](#id) [](#id) (番号に置き換わる) [文字]{.accent} [Ctrl]{.kbd} [NEW]{.badge}',
  '画像は assets に名前で登録し、部品からは名前で参照する (URL を直接書かない)',
  '見た目は theme (base・style・tokens) だけで変える。tokens は色・フォント・長さだけ',
  '数値・実行結果は与えられた事実だけを書く。作らない',
  '直すときは patch_doc で id を指定する (文書全体を書き直さない)。書いたら validate_doc → render_doc → audit_doc で確かめる',
];
