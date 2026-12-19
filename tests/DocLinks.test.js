import { describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/plugin-shell', () => ({ open: vi.fn() }));
const { linkTarget } = await import('../src/modules/ui/DocLinks.js');

const paths = (href, from) => { const r = linkTarget(href, from); return r && r.paths; };

describe('links in a preview', () => {
    it('opens the form being read, then the page the link names', () => {
        expect(paths('02.html', 'C:\\w\\d\\01.jhdoc')).toEqual(['C:/w/d/02.jhdoc', 'C:/w/d/02.html']);
        expect(paths('02.html', 'C:/w/d/01.pdf')).toEqual(['C:/w/d/02.pdf', 'C:/w/d/02.html']);
        expect(paths('02.html', 'C:/w/d/01.html')).toEqual(['C:/w/d/02.html']);
        expect(paths('../a/%E7%AC%AC2.html?x=1', '/w/d/01.html')).toEqual(['/w/a/第2.html']);
        expect(linkTarget('sub/02.html#s-1', 'C:/w/d/01.html')).toEqual({ paths: ['C:/w/d/sub/02.html'], anchor: 's-1' });
    });

    it('uses only the name from a PDF written with the folder of its temporary page', () => {
        expect(paths('file:///C:/Users/me/AppData/Local/Temp/jhdoc-1/02.html', 'C:/w/01.pdf')).toEqual(['C:/w/02.pdf', 'C:/w/02.html']);
    });

    it('hands web pages to the browser', () => {
        expect(linkTarget('https://example.com/a?b#c', null)).toEqual({ url: 'https://example.com/a?b#c' });
    });

    it('refuses programs, other schemes and places outside the document', () => {
        for (const bad of ['run.exe', 'a.bat', 'C:/x.html', 'C%3A/x.html', '/etc/x.html', '\\\\srv\\x.html', '//srv/x.html', 'javascript:alert(1)', 'a%5C..%5Cx.html', '%zz.html', '']) expect(linkTarget(bad, 'C:/w/01.html'), bad).toBeNull();
        expect(linkTarget('02.html', null)).toBeNull();
    });
});
