// 作業フォルダの中の文書の読み書き。MCP の道具 (packages/jhdoc-mcp/src/tools.mjs) と、CLI の create / patch が使う
import fs from 'node:fs';
import path from 'node:path';
import { stringify } from 'yaml';
import { parseSource, LoadError, loadPrevious, DOC_NAME, sourceFromHtml, applyEditsToDoc } from './index.js';
import { patchSource } from './patch.js';

export const DOC_RE = DOC_NAME; // .jhdoc (正)。前の名前 .jhdoc.yaml / .yml / .json も読み書きできる
export const HTML_RE = /\.html?$/i;
export const STRINGIFY = { lineWidth: 0, flowCollectionPadding: false };

/** 道具の誤り (isError で返す) */
export class ToolError extends Error {
  constructor(message, extra = {}) { super(message); this.extra = extra; }
}

const isInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
export const brief = (issues) => issues.map((e) => ({ code: e.code, id: e.id, message: e.message }));

/** 1 回の呼び出しの作業フォルダと、その中のパスの扱い */
export function makeEnv(rootDir, extraDirs = []) {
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

/** 原文に、ブラウザで直した文言を当てる (当てたあとの原文) */
export function withEdits(read, catalog, abs) {
  if (!read.edits || !read.edits.length) return read.src;
  return patchSource(read.src, read.edits, catalog, { baseDir: path.dirname(abs), validate: false }).text;
}

/** ブロックの木 (id・部品・題) */
export function outline(doc, catalog) {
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
