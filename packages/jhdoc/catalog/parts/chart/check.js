// chart 部品: 種類ごとに要る値と、数の食い違いを調べる。スキーマに合ったデータを受け取り、誤りの文の配列を返す
export default function check(d) {
  const out = [];
  const type = d.type || 'bar';
  if (type === 'gantt') {
    if (!d.tasks) return ['gantt には tasks ({ label, start, end }) が要ります'];
    d.tasks.forEach((t, i) => {
      const real = (s) => { const x = new Date(s + 'T00:00:00Z'); return !Number.isNaN(x.getTime()) && x.toISOString().slice(0, 10) === s; };
      for (const k of ['start', 'end']) if (!real(t[k])) out.push(`tasks[${i}].${k} がない日付です: ${t[k]}`);
      if (t.end < t.start) out.push(`tasks[${i}] (${t.label}) の end が start より前です`);
    });
    return out;
  }
  if (!d.series) return [`${type} には series が要ります`];
  if (type === 'scatter') {
    d.series.forEach((s, i) => {
      if (!s.x) out.push(`series[${i}] に x が要ります (scatter は x と values の組)`);
      else if (s.x.length !== s.values.length) out.push(`series[${i}] の x の数 (${s.x.length}) が values の数 (${s.values.length}) と違います`);
    });
    return out;
  }
  if (!d.labels) return [`${type} には labels が要ります`];
  d.series.forEach((s, i) => { if (s.values.length !== d.labels.length) out.push(`series[${i}] の values の数 (${s.values.length}) が labels の数 (${d.labels.length}) と違います`); });
  if (type === 'bullet' && d.series.length !== 2) out.push('bullet の series は 2 つです (1 つ目が実績、2 つ目が目標)');
  if (type === 'dumbbell' && d.series.length !== 2) out.push('dumbbell の series は 2 つです (1 つ目が前、2 つ目が後)');
  if (type === 'radar' && d.labels.length < 3) out.push('radar の labels (観点) は 3 つ以上です');
  if (['stacked', 'share', 'donut', 'funnel', 'treemap', 'radar', 'bullet'].includes(type) && d.series.some((s) => s.values.some((v) => v < 0))) out.push(`${type} には負の値を使えません`);
  const named = new Set([...(d.labels || []), ...d.series.map((s) => s.label).filter(Boolean)]);
  for (const h of d.highlight || []) if (!named.has(h)) out.push(`highlight の名前が labels にも series にもありません: ${h}`);
  // 空 (null) は、滝グラフの合計だけ (前の増減から計算する)。ほかは折れ線の抜けとして扱う
  if (type === 'waterfall') d.series[0].values.forEach((v, j) => { if (v == null && (!j || !(d.totals || []).includes(d.labels[j]))) out.push(`waterfall の「${d.labels[j]}」の値がありません (null にできるのは、totals に書いた 2 つ目からの合計だけ)`); });
  else if (type !== 'line' && d.series.some((s) => s.values.some((v) => v == null))) out.push(`${type} には空の値を使えません`);
  for (const t of d.totals || []) if (!d.labels.includes(t)) out.push(`totals が labels にありません: ${t}`);
  return out;
}
