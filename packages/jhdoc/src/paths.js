// パッケージの置き場所
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const readPkg = (...p) => fs.readFileSync(path.join(PKG_ROOT, ...p), 'utf8');
export const pkgVersion = () => JSON.parse(readPkg('package.json')).version;
