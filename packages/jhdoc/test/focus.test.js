// 重点 (meta.focus・章の一言・折りたたみ) と、拾い読みの確かめ
import { describe, it, expect, beforeAll } from 'vitest';
import { loadCatalog, render, validate, skim } from '../src/index.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

const long = 'この文は長さを作るための本文です。'.repeat(12); // 約 200 文字
const make = (body, focus) => ({ jhdoc: 1, type: 'document', catalog: 1, meta: { title: '題', ...(focus ? { focus } : {}) }, theme: { base: 'default' }, body });
const sec = (id, children, extra = {}) => ({ id, part: 'section', title: id, children, ...extra });
const text = (id, t) => ({ id, part: 'text', text: t });
const codes = (doc) => skim(doc, catalog).issues.map((x) => x.code);

describe('図と題の使い方', () => {
  const star = (labels) => ({ id: 'd', part: 'diagram', nodes: [{ id: 'r', label: '結果' }, ...labels.map((label, i) => ({ id: `n${i}`, label }))], edges: labels.map((_, i) => ({ from: 'r', to: `n${i}` })) });
  const inDoc = (b, title = 'a') => make([sec('a', [b, text('t', long)], { lead: 'x', title })], { points: [{ text: 'p', at: 'a' }] });
  const issues = (b, title) => codes(inDoc(b, title)).filter((c) => c !== 'no-keypoints');
  it('件数を枝に分けただけの図を知らせ、図の数に入れない', () => {
    const d = star(['要修正 2 件', '持ち越し 6', '健全 6 / 全部']);
    expect(issues(d)).toEqual(['count-diagram']);
    expect(skim(inDoc(d), catalog).weight.figures).toBe(0);
    const walls = make([sec('a', Array.from({ length: 4 }, (_, i) => [text(`t${i}`, long + long), { ...d, id: `d${i}` }]).flat(), { lead: 'x' })]);
    expect(codes(walls)).toContain('no-figure'); // 足しても、図がないという指摘は消えない
  });
  it('つながりを見せる図には言わない', () => {
    expect(issues(star(['注文画面', '在庫', '通知']))).toEqual([]);
    expect(issues({ ...star(['2 件', '3 件']), steps: [{ on: 'r->n0', text: '送る' }] })).toEqual([]);
    const chain = star(['2 件', '3 件']); chain.edges[1] = { from: 'n0', to: 'n1' };
    expect(issues(chain)).toEqual([]);
  });
  it('名前のない箱と、手で書いた章番号を知らせる', () => {
    expect(issues({ id: 'd', part: 'diagram', nodes: [{ id: 'root' }, { id: 's', kind: 'start' }], edges: [] })).toEqual(['unnamed-box']);
    for (const t of ['1. 目的', '第 2 章 設計', '3）範囲', '1.2. 内訳']) expect(issues(text('u', 'x'), t), t).toEqual(['numbered-title']);
    for (const t of ['3 つの原因', '2.5 の新機能', '3.x 系への移行', '10 分で分かる']) expect(issues(text('u', 'x'), t), t).toEqual([]);
    const none = inDoc(text('u', 'x'), '1. 目的'); none.theme.style = { numbering: 'none' };
    expect(codes(none)).not.toContain('numbered-title');
  });
});

describe('重点', () => {
  it('要点・一言・根拠がそろった文書には、何も言わない', () => {
    const doc = make([{ id: 'kp', part: 'keypoints' }, sec('a', [text('t', long)], { lead: '結論' })], { points: [{ text: '言い切る', at: 'a' }] });
    expect(codes(doc)).toEqual([]);
    const r = skim(doc, catalog);
    expect(r.skim.map((s) => s.kind)).toEqual(['title', 'point', 'section']);
    expect(JSON.stringify(r.skim)).not.toContain('長さを作るため'); // 本文は出さない
  });

  it('要点がない・出ていない・根拠がない・一言がないことを知らせる', () => {
    expect(codes(make([sec('a', [text('t', long)])]))).toEqual(['no-points', 'no-lead']);
    expect(codes(make([sec('a', [text('t', '短い')])], { points: [{ text: 'x' }] }))).toEqual(['no-keypoints', 'no-proof']);
  });

  it('節の一言も見る。短い章には求めない', () => {
    const doc = make([sec('a', [sec('b', [text('t', long)]), sec('c', [text('u', '短い')])], { lead: '結論' })]);
    expect(skim(doc, catalog).issues.filter((x) => x.code === 'no-lead').map((x) => x.id)).toEqual(['b']);
  });

  it('文の壁は、図をはさむか more に畳めば消える', () => {
    const t3 = [text('t1', long), text('t2', long), text('t3', long)];
    expect(codes(make([sec('a', t3, { lead: 'x' })]))).toContain('wall');
    const table = { id: 'tb', part: 'table', columns: ['a'], rows: [['1']] };
    expect(codes(make([sec('a', [t3[0], table, t3[1]], { lead: 'x' })]))).not.toContain('wall');
    const folded = make([sec('a', [t3[0], { id: 'm', part: 'more', title: '経緯', children: t3.slice(1) }], { lead: 'x' })]);
    expect(codes(folded)).not.toContain('wall');
    expect(skim(folded, catalog).weight.folded).toBeGreaterThan(300);
  });

  it('囲み・太字・同じ題のくり返しを知らせる', () => {
    const c = [1, 2, 3, 4].map((i) => ({ id: 'c' + i, part: 'callout', text: '注意' }));
    expect(codes(make(c))).toContain('too-many-callouts');
    expect(codes(make([text('t', `**${long}**${long}`)]))).toContain('too-much-bold');
    const tb = [1, 2, 3].map((i) => ({ id: 't' + i, part: 'table', caption: '決めたこと', columns: ['a'], rows: [['1']] }));
    expect(codes(make(tb))).toContain('same-caption');
  });

  it('表やカードに分けただけの文字ばかりの文書を見つける', () => {
    const row = (i) => ['項目' + i, long, long];
    const table = (id) => ({ id, part: 'table', caption: id, columns: ['a', 'b', 'c'], rows: [row(1), row(2)] });
    const wordy = make([sec('a', [table('t1')], { lead: 'x' }), sec('b', [table('t2')], { lead: 'x' })]);
    const r = skim(wordy, catalog);
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['no-figure', 'wordy-table']));
    expect(r.issues.find((i) => i.code === 'no-figure').message).toContain('「a」から「b」まで');
    // 間に図があれば、そこで切れる
    const stats = { id: 's', part: 'stats', items: [{ value: 3, label: '件' }] };
    expect(codes(make([sec('a', [table('t1')], { lead: 'x' }), stats, sec('b', [table('t2')], { lead: 'x' })]))).not.toContain('no-figure');
    expect(codes(make([text('t', '`a.js` と `b.js` と `c.js` と `d.js` を見た')]))).toContain('code-in-prose');
  });

  it('検証は、要点を決めた文書にだけ注意を出し、根拠の id は確かめる', () => {
    const body = [sec('a', [text('t', long)])];
    expect(validate(make(body), catalog).warnings.filter((w) => w.code === 'focus')).toEqual([]);
    expect(validate(make(body, { points: [{ text: 'x', at: 'a' }] }), catalog).warnings.some((w) => w.code === 'focus')).toBe(true);
    expect(validate(make(body, { points: [{ text: 'x', at: 'zz' }] }), catalog).errors[0].message).toContain('zz');
    expect(validate(make(body, { points: [1, 2, 3, 4].map((i) => ({ text: 'p' + i })) }), catalog).ok).toBe(false);
  });

  it('要点から根拠へ行け、根拠の側に番号が付く', () => {
    const { html } = render(make([{ id: 'kp', part: 'keypoints' }, sec('a', [text('t', '本文')], { lead: '結論 **強い**' })], { points: [{ text: '一', at: 'a' }, { text: '二', at: 't' }, { text: '三', at: 'a' }] }), catalog);
    expect(html).toMatch(/class="jh-point-mark"[^>]*>要点 1・3</);
    expect(html).toMatch(/data-jh-point="2"/);
    expect(html).toMatch(/jh-section-lead/);
    expect(html).toMatch(/<a[^>]*href="#a"/);
  });
});
