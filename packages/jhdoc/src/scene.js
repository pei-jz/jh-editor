// 動く場面 (scene) のデータを、場面ごとの様子にする。データには場面ごとに変わることだけが書いてある。
// 描画・検証・文字にする処理で共有する。ブラウザ用の束に入るので、ほかのモジュールを import しない。

/**
 * @returns {{ frames: Array<{ places: object[], say: object }>, errors: string[] }}
 *   places: { id, label, text, state, tone, items: [{ id, state, tone }] }
 */
export function framesOf(d) {
  const errors = [], places = d.places || [], items = d.items || [];
  const isPlace = new Set(places.map((p) => p.id)), isItem = new Set(items.map((x) => x.id));
  const seen = new Set();
  for (const x of [...places, ...items]) { if (seen.has(x.id)) errors.push(`id が重複しています: ${x.id}`); seen.add(x.id); }
  const where = new Map(), state = new Map(items.filter((x) => x.tone).map((x) => [x.id, { tone: x.tone }]));
  const frames = (d.scenes || []).map((s, i) => {
    const at = `${i + 1} つ目の場面`;
    for (const [id, to] of Object.entries(s.put || {})) {
      if (!isItem.has(id)) { errors.push(`${at}の put に、items にない物があります: ${id}`); continue; }
      if (to === null) { if (!where.has(id)) errors.push(`${at}で消す物 ${id} は、まだ出ていません`); where.delete(id); continue; }
      if (!isPlace.has(to)) { errors.push(`${at}の put に、places にない場所があります: ${to}`); continue; }
      where.delete(id); // 後から来た物は、その場所の下に並ぶ
      where.set(id, to);
    }
    for (const [id, v] of Object.entries(s.set || {})) {
      if (!seen.has(id)) errors.push(`${at}の set に、知らない id があります: ${id}`);
      else state.set(id, { ...(state.get(id) || {}), ...v });
    }
    for (const id of Object.keys(s.say || {})) if (!isPlace.has(id)) errors.push(`${at}の say は場所の id に書いてください: ${id}`);
    return {
      places: places.map((p) => ({ ...p, ...(state.get(p.id) || {}), items: [...where].filter(([, to]) => to === p.id).map(([id]) => ({ id, ...(state.get(id) || {}) })) })),
      say: s.say || {},
    };
  });
  for (const x of items) if (!(d.scenes || []).some((s) => s.put && s.put[x.id])) errors.push(`どの場面にも出てこない物があります: ${x.id} (put に、出す場所を書いてください)`);
  return { frames, errors };
}
