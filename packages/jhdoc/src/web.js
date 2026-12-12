// エディタの画面向けの入口。
//
//   import { files, modules } from 'virtual:jhdoc-bundle';
//   import * as validators from 'virtual:jhdoc-validators';
//   const store = createFileStore();
//   const catalog = createWebCatalog({ files, modules, validators, store });
//   const { html } = render(doc, catalog, { baseDir });
//
// node:fs などを使うモジュール (catalog.js・index.js・browser.js) は読み込まない。
import { setEnv } from './env.js';
import { createWebEnv, createFileStore, fileKey } from './env-web.js';

export { createFileStore, fileKey };
export { parseSource, LoadError } from './load.js';
export { DOC_NAME, isJhDocHtml, sourceFromHtml, editsFromHtml, applyEditsToDoc, replaceSourceInHtml, engineModeOf } from './container.js';
export { validate, partData } from './validate.js';
export { render, ValidationError } from './render.js';
export { patchSource, PatchError, nextVersion } from './patch.js';
export { diffDocs, diffSummary, diffCount, wordDiff } from './diff.js';
export { describeChanges } from './compare.js';
export { EMPHASIS, GUIDE_RULES } from './guide.js';
export { tidySource } from './tidy-source.js';
export { listBlueprints, docFromBlueprint } from './blueprints.js';
export { builtinThemes, selectableThemes, STYLE_VALUES } from './theme.js';
export { THEME_STYLE_DEFAULTS } from './style.js';
export { partDataSchema } from './schema-util.js';
export { pathx } from './pathx.js';
export { withCustomParts, customAliases, defaultableKeys, ALIAS_SEP } from './custom-parts.js';

/**
 * 埋め込んだファイルからカタログを作り、エンジンの環境を画面のものにする。
 * 戻り値は Node の loadCatalog() と同じ形。
 */
export function createWebCatalog({ files, modules, validators, store }) {
  setEnv(createWebEnv({ files, validators, store }));
  const conf = JSON.parse(files['catalog/catalog.json']);
  const parts = new Map();
  for (const name of conf.parts) {
    const base = `catalog/parts/${name}`;
    const def = JSON.parse(files[`${base}/part.json`]);
    if (def.name !== name) throw new Error(`part.json の name が置き場所と違います: ${name}`);
    const mod = modules[name];
    if (!mod) throw new Error(`部品の render.js がありません: ${name}`);
    parts.set(name, { ...def, dir: `jhdoc:/${base}`, css: (files[`${base}/style.css`] || '').trim(), render: mod.render, check: mod.check || null });
  }
  return { version: conf.catalog, types: conf.types, runtimes: conf.runtimes || {}, parts };
}
