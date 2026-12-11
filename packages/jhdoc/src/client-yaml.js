// YAML だけの HTML (draw: client と engine: shared) を描く束の入り口。原文の YAML を読む処理を束に入れる
import { boot } from './client.js';
import { parseSource } from './load.js';

export function bootYaml(parts) {
  boot(parts, { parseYaml: (text) => parseSource(text) });
}
