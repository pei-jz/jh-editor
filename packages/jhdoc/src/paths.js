// パッケージの置き場所
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 改行は LF にそろえる (git の autocrlf で CRLF になっても、出力のバイトが変わらないように)
export const readText = (file) => fs.readFileSync(file, 'utf8').split('\r\n').join('\n');
export const readPkg = (...p) => readText(path.join(PKG_ROOT, ...p));
export const pkgVersion = () => JSON.parse(readPkg('package.json')).version;
