// Node の環境 (CLI・MCP サーバー・テスト)。ファイルはその場で読み、スキーマは ajv でその場で組み立てる
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { partDataSchema, AJV_OPTIONS, AJV_KEYWORDS } from './schema-util.js';

export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 改行は LF にそろえる (git の autocrlf で CRLF になっても、出力のバイトが変わらないように)
const readText = (file) => fs.readFileSync(file, 'utf8').split('\r\n').join('\n');

let validators = null;

function buildValidators() {
  const ajv = new Ajv2020(AJV_OPTIONS);
  for (const k of AJV_KEYWORDS) ajv.addKeyword(k);
  const schema = JSON.parse(readText(path.join(PKG_ROOT, 'schema', 'jhdoc.schema.json')));
  const outer = ajv.compile(schema);
  const block = ajv.getSchema(`${schema.$id}#/$defs/block`);
  const parts = new Map();
  return {
    outer,
    block,
    part(p) {
      if (!parts.has(p.name)) parts.set(p.name, ajv.compile(partDataSchema(p)));
      return parts.get(p.name);
    },
  };
}

export const nodeEnv = {
  path,
  pkgText: (...p) => readText(path.join(PKG_ROOT, ...p)),
  pkgPath: (...p) => path.join(PKG_ROOT, ...p),
  pkgList: (dir) => {
    const d = path.join(PKG_ROOT, dir);
    return fs.existsSync(d) ? fs.readdirSync(d).sort() : [];
  },
  pkgVersion: () => JSON.parse(readText(path.join(PKG_ROOT, 'package.json'))).version,
  exists: (file) => fs.existsSync(file),
  readText,
  readBase64: (file) => fs.readFileSync(file).toString('base64'),
  listDir: (dir) => (fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? fs.readdirSync(dir).sort() : []),
  validators: () => (validators ||= buildValidators()),
};
