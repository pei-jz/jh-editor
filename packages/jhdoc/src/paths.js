// パッケージの置き場所 (Node だけで使う。エンジンの中からは env.js を通す)
import path from 'node:path';
import { PKG_ROOT, nodeEnv } from './env-node.js';

export { PKG_ROOT };
export const readText = nodeEnv.readText;
export const readPkg = (...p) => readText(path.join(PKG_ROOT, ...p));
export const pkgVersion = () => nodeEnv.pkgVersion();
