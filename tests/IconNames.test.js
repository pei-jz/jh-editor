import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { iconNames } from '../src/modules/ui/Icons.js';

// An unknown name does not break anything visibly: Icons.js draws a dot and
// warns in the console. So a typo ships unless something reads the names.
const known = new Set(iconNames());
const root = path.resolve(__dirname, '..');

function filesUnder(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? filesUnder(p) : e.name.endsWith('.js') ? [p] : [];
    });
}

describe('icon names', () => {
    it('every data-icon in index.html is a known icon', () => {
        const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
        const names = [...html.matchAll(/data-icon="([^"]+)"/g)].map((m) => m[1]);
        expect(names.length).toBeGreaterThan(0);
        expect(names.filter((n) => !known.has(n))).toEqual([]);
    });

    it('every icon name written literally in src is a known icon', () => {
        const unknown = [];
        for (const file of filesUnder(path.join(root, 'src'))) {
            const text = fs.readFileSync(file, 'utf8');
            const calls = /\b(?:icon|iconEl|svgIcon|setIcon)\(\s*'([a-z0-9-]+)'/g;
            const props = /\bicon:\s*'([a-z0-9-]+)'/g;
            for (const re of [calls, props]) {
                for (const m of text.matchAll(re)) if (!known.has(m[1])) unknown.push(`${path.relative(root, file)}: ${m[1]}`);
            }
        }
        expect(unknown).toEqual([]);
    });
});
