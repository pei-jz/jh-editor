// @vitest-environment node
// 自由なブロック: markdown (テーマに合う Markdown) と html (スクリプトの動かない枠の中の HTML)
import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import { loadCatalog, parseSource, render, validate } from '../src/index.js';

let catalog;
beforeAll(async () => { catalog = await loadCatalog(); });

const doc = (block) => parseSource(`jhdoc: 1
type: document
catalog: 1
meta: { title: 自由なブロック }
body:
  - ${JSON.stringify(block)}
`);

function body(block) {
  const { html } = render(doc(block), catalog);
  return new JSDOM(html).window.document;
}

describe('markdown block', () => {
  it('draws headings, nested lists, tasks, quotes, code, tables and rules', () => {
    const d = body({ id: 'm', part: 'markdown', text: [
      '# 題', '本文と **太字** と `code`。', '', '- 一つ目', '  - 入れ子', '- [x] 済み', '- [ ] まだ', '',
      '3. 三', '4. 四', '', '> 引用', '', '| a | b |', '|---|--:|', '| 1 | 2 |', '', '---', '', '```js', 'const a = 1;', '```',
    ].join('\n') });
    const root = d.querySelector('[data-jh-id="m"]');
    expect(root.getAttribute('data-jh-part')).toBe('markdown');
    const md = root.querySelector('[data-jh-field="text"]');
    expect(md.hasAttribute('data-jh-multi')).toBe(true);
    expect(md.querySelector('h3.md-h1').textContent).toBe('題');
    expect(md.querySelector('p strong').textContent).toBe('太字');
    expect(md.querySelector('ul > li > ul > li').textContent).toBe('入れ子');
    expect([...md.querySelectorAll('li.md-task')].map((li) => li.classList.contains('is-done'))).toEqual([true, false]);
    expect(md.querySelector('ol').getAttribute('start')).toBe('3');
    expect(md.querySelector('blockquote').textContent.trim()).toBe('引用');
    expect(md.querySelector('td.is-right').textContent).toBe('2');
    expect(md.querySelector('hr')).not.toBeNull();
    expect(md.querySelector('pre.md-code code').textContent).toBe('const a = 1;');
  });

  it('keeps raw HTML as text', () => {
    const d = body({ id: 'm', part: 'markdown', text: '<script>alert(1)</script> <b>x</b>' });
    const md = d.querySelector('[data-jh-field="text"]');
    expect(md.querySelector('script')).toBeNull();
    expect(md.querySelector('b')).toBeNull();
    expect(md.textContent).toContain('<script>alert(1)</script>');
  });

  it('validates like any part', () => {
    expect(validate(doc({ id: 'm', part: 'markdown', text: 'ok' }), catalog).ok).toBe(true);
    expect(validate(doc({ id: 'm', part: 'markdown', text: '' }), catalog).ok).toBe(false);
  });
});

describe('html block', () => {
  it('draws the HTML inside a frame where scripts do not run and nothing is fetched', () => {
    const d = body({ id: 'h', part: 'html', caption: '例', height: 200, html: '<div class="x">中身</div><script>alert(1)</script><meta http-equiv="refresh" content="0;url=https://example.com"><base href="https://example.com/">' });
    const f = d.querySelector('[data-jh-id="h"] iframe.jh-free-frame');
    expect(f.getAttribute('sandbox')).toBe('allow-same-origin');
    expect(f.getAttribute('height')).toBe('200');
    expect(f.hasAttribute('data-fixed-height')).toBe(true);
    const inner = f.getAttribute('srcdoc');
    expect(inner).toContain('Content-Security-Policy');
    expect(inner).toContain("default-src 'none'");
    expect(inner).toContain('<div class="x">中身</div>');
    expect(inner).not.toMatch(/http-equiv="refresh"/);
    expect(inner).not.toMatch(/<base/);
    // スクリプトは外のページでは動かない (枠の中の文書と、元データの文字としてだけある)
    const runnable = [...d.querySelectorAll('script')].filter((s) => !s.type || /javascript/.test(s.type));
    expect(runnable.some((s) => s.textContent.includes('alert(1)'))).toBe(false);
    expect(d.querySelector('[data-jh-id="h"] figcaption').textContent).toContain('例');
    expect(d.querySelector('[data-jh-id="h"] [data-jh-field="html"]').hasAttribute('data-jh-free')).toBe(true);
  });

  it('parts still cannot make an iframe themselves', async () => {
    const { element } = await import('../src/html.js');
    expect(() => element('iframe', {})).toThrow();
    expect(() => element('div', { srcdoc: 'x' })).toThrow();
  });
});
