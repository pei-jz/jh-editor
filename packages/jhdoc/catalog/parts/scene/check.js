// scene 部品: データの書き方を調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
import { framesOf } from '../../../src/scene.js';

export default function check(d) { return framesOf(d).errors; }
