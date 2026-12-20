// @vitest-environment node
// 配布する jhdoc.exe を組み立て、Node のない PATH で動かす。中の JS は Node 版と同じなので、ここでは
// Rust の外側 (ファイル・標準入出力・ブラウザ・git) を通した結果が Node 版と同じことを確かめる
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { build } from '../../../scripts/build-jhdoc-mcp.mjs';
import { findBrowser } from '../../jhdoc/src/browser.js';

const onWindows = process.platform === 'win32';
const browser = findBrowser();
const NODE_CLI = path.resolve('packages/jhdoc/bin/jhdoc.mjs');
/** Windows のフォルダだけの PATH。ここに Node はない */
const PATH = onWindows ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : '';
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')), PATH };

let exe, dir;
beforeAll(async () => {
  if (!onWindows) return;
  exe = await build();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jhdoc exe 資料 '));
}, 600_000);
afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const run = (args, opts = {}) => {
  const { status, stdout, stderr } = spawnSync(exe, args, { cwd: dir, env, encoding: 'utf8', ...opts });
  return { status, stdout, stderr };
};
const node = (args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [NODE_CLI, ...args], { cwd: dir, encoding: 'utf8' });
  return { status, stdout, stderr };
};

describe.skipIf(!onWindows)('jhdoc.exe', { timeout: 60_000 }, () => {
  it('試験の PATH に Node はなく、exe に組み立てた PC の利用者のフォルダは残らない', () => {
    expect(spawnSync('where.exe', ['node'], { env }).status).not.toBe(0);
    const bytes = fs.readFileSync(exe);
    expect(bytes.includes(Buffer.from(os.homedir()))).toBe(false);
    expect(/vcruntime\d+/i.test(bytes.toString('latin1'))).toBe(false); // VC++ の実行時ライブラリは要らない
  });

  describe('CLI', () => {
    const doc = path.resolve('docs/design/01-architecture.jhdoc');

    it('create と patch で作った文書が、Node 版と同じになる', () => {
      const make = ['--title', 'CLI の確認', '--point', '要点を言い切る', '--type', 'document'];
      expect(run(['create', 'a.jhdoc', ...make])).toEqual({ status: 0, stdout: '作りました: a.jhdoc\n', stderr: '' });
      node(['create', 'b.jhdoc', ...make]);
      const ops = JSON.stringify([{ op: 'set', id: 'intro', field: 'title', value: '導入の目的' }]);
      const patched = run(['patch', 'a.jhdoc', '--ops', '-'], { input: ops });
      expect(patched.status, patched.stderr).toBe(0);
      fs.writeFileSync(path.join(dir, 'ops.json'), ops);
      node(['patch', 'b.jhdoc', '--ops', 'ops.json']);
      const text = fs.readFileSync(path.join(dir, 'a.jhdoc'), 'utf8');
      expect(text).toContain('導入の目的');
      expect(text).toBe(fs.readFileSync(path.join(dir, 'b.jhdoc'), 'utf8'));
    });

    it.each([
      ['既定', []],
      ['データだけ', ['--draw', 'client', '--engine', 'shared']],
      ['詰めない', ['--no-minify']],
    ])('render の HTML が Node 版と 1 バイトも違わない (%s)', (_, options) => {
      const [a, b] = [run(['render', doc, '-o', 'exe/out.html', ...options]), node(['render', doc, '-o', 'node/out.html', ...options])];
      expect(a.status, a.stderr).toBe(0);
      expect(a.stderr).toBe(b.stderr);
      const read = (d) => fs.readFileSync(path.join(dir, d, 'out.html'));
      expect(read('exe').equals(read('node'))).toBe(true);
    });

    it('終了コードと文が Node 版と同じ: 正しい・誤り・無いファイル・使い方', () => {
      fs.writeFileSync(path.join(dir, 'bad.jhdoc'), 'jhdoc: 1\ntype: document\ncatalog: 1\nmeta: { title: 題 }\nbody:\n  - { id: x, part: nothing }\n');
      for (const [args, status] of [[['validate', doc], 0], [['validate', 'bad.jhdoc'], 1], [['render', 'bad.jhdoc'], 1], [['validate', 'none.jhdoc'], 2], [['render', doc, '--what'], 2], [['what'], 2]]) {
        const r = run(args);
        expect(r.status, args.join(' ')).toBe(status);
        expect(r).toEqual(node(args));
      }
    });

    it('--compare で git の版を読む', () => {
      const git = execFileSync('where.exe', ['git'], { encoding: 'utf8' }).split('\r\n')[0];
      const withGit = { env: { ...env, PATH: `${PATH};${path.dirname(git)}` } };
      const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
      g('init', '-q');
      g('add', 'a.jhdoc');
      g('-c', 'user.name=t', '-c', 'user.email=test@example.com', 'commit', '-qm', 'a');
      fs.writeFileSync(path.join(dir, 'ops.json'), JSON.stringify([{ op: 'set', id: 'intro', field: 'title', value: '変えた題' }]));
      run(['patch', 'a.jhdoc', '--ops', 'ops.json']);
      const r = run(['render', 'a.jhdoc', '--compare', 'HEAD:a.jhdoc'], withGit);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain('変更 1');
      const none = run(['render', 'a.jhdoc', '--compare', 'HEAD:none.jhdoc'], withGit);
      expect(none.status).toBe(2);
      expect(none.stderr).toContain('git の版を読めません');
    });

    it.skipIf(!browser)('audit・pdf・screenshot がブラウザを動かし、一時フォルダを残さない', () => {
      const tmp = path.join(dir, 'tmp');
      fs.mkdirSync(tmp);
      const opts = { env: { ...env, TEMP: tmp, TMP: tmp } };
      const audit = run(['audit', 'a.jhdoc'], opts);
      expect(audit.status, audit.stderr).toBe(1);
      expect(audit.stderr).toContain('[intro-body] placeholder');
      expect(run(['pdf', 'a.jhdoc'], opts).status).toBe(0);
      expect(fs.readFileSync(path.join(dir, 'a.pdf')).subarray(0, 5).toString()).toBe('%PDF-');
      expect(run(['screenshot', 'a.jhdoc', '-o', 'shots'], opts).status).toBe(0);
      expect([...fs.readFileSync(path.join(dir, 'shots', '01.jpg')).subarray(0, 2)]).toEqual([0xff, 0xd8]);
      // ブラウザが自分で置く *.tmp は数えない
      expect(fs.readdirSync(tmp).filter((n) => n.startsWith('jhdoc-'))).toEqual([]);
    });

    it('ブラウザを起動できなければ、分かる言葉で止まる', () => {
      const r = run(['audit', 'a.jhdoc'], { env: { ...env, CHROME_PATH: path.join(env.SystemRoot || env.SYSTEMROOT, 'System32', 'whoami.exe') } });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('ブラウザを起動できません');
    });
  });

  describe('MCP', () => {
    /** 登録用の文と同じく、/ で書いた場所で起動する */
    async function connect(args) {
      const transport = new StdioClientTransport({ command: exe.replace(/\\/g, '/'), args: ['mcp', ...args], env, stderr: 'pipe' });
      const client = new Client({ name: 'test', version: '0' });
      await client.connect(transport);
      const call = async (name, a) => {
        const r = await client.callTool({ name, arguments: a });
        return { ...r, json: JSON.parse(r.content[0].text) };
      };
      return { client, call };
    }

    it('initialize → tools/list → create_doc → patch_doc → render_doc → audit_doc', async () => {
      const root = path.join(dir, 'mcp');
      fs.mkdirSync(root);
      const { client, call } = await connect(['--root', root.replace(/\\/g, '/')]);
      try {
        expect(client.getServerVersion().name).toBe('jhdoc');
        expect((await client.listTools()).tools).toHaveLength(14);
        expect((await call('get_guide', { type: 'slides', parts: ['card'] })).json.details.card.sample).toContain('part: card');
        const made = await call('create_doc', { file: 'x.jhdoc', blueprint: 'proposal', title: '提案', points: ['要点を言い切る'] });
        expect(made.isError, made.content[0].text).toBeFalsy();
        const id = made.json.outline[0].id;
        const patched = await call('patch_doc', { file: 'x.jhdoc', ops: [{ op: 'set', id, field: 'title', value: '新しい題' }] });
        expect(patched.json.written).toBe(true);
        const bad = await call('patch_doc', { file: 'x.jhdoc', ops: [{ op: 'set', id: 'none', field: 'title', value: 'x' }] });
        expect(bad.isError).toBe(true);
        expect((await call('render_doc', { file: 'x.jhdoc' })).json.html).toBe('x.html');
        expect(fs.readFileSync(path.join(root, 'x.html'), 'utf8')).toContain('新しい題');
        expect((await call('create_doc', { file: path.join(dir, 'out.jhdoc'), type: 'document', title: '外', points: ['x'] })).isError).toBe(true);
        if (browser) {
          // 同時に 2 つ頼んでも、返事が混ざらない
          const [a, s] = await Promise.all([call('audit_doc', { file: 'x.jhdoc' }), client.callTool({ name: 'screenshot_doc', arguments: { file: 'x.jhdoc', pages: [1] } })]);
          expect(a.json.type).toBe('slides');
          expect(s.content[1].mimeType).toBe('image/jpeg');
        }
      } finally { await client.close(); }
    });

    it.skipIf(!browser)('途中で強制終了されても、ブラウザを残さない', async () => {
      const tmp = path.join(dir, 'killed');
      fs.mkdirSync(tmp);
      const child = spawn(exe, ['mcp', '--root', dir], { env: { ...env, TEMP: tmp, TMP: tmp } });
      const line = (m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`;
      child.stdin.write(line({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } })
        + line({ method: 'notifications/initialized' }) + line({ id: 2, method: 'tools/call', params: { name: 'audit_doc', arguments: { file: 'a.jhdoc' } } }));
      let out = '';
      await new Promise((r) => { child.stdout.on('data', (d) => { out += d; if (out.includes('"id":2')) r(); }); });
      const [profile] = fs.readdirSync(tmp).filter((n) => n.startsWith('jhdoc-browser-'));
      expect(profile).toBeTruthy();
      child.kill();
      // ブラウザが動いている間は、開いているファイルがあって消せない
      await vi.waitFor(() => fs.rmSync(path.join(tmp, profile), { recursive: true }), { timeout: 15_000, interval: 200 });
    });

    it('入力が終わったら、受けた分の返事を出してから終わる', async () => {
      const child = spawn(exe, ['mcp', '--root', dir], { env });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      const line = (m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`;
      child.stdin.end([
        'これは JSON ではない\n\n',
        line({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }),
        line({ method: 'notifications/initialized' }),
        line({ id: 2, method: 'tools/call', params: { name: 'validate_doc', arguments: { file: 'a.jhdoc' } } }),
      ].join(''));
      const code = await new Promise((r) => { child.on('close', r); });
      expect(code).toBe(0);
      const replies = out.trim().split('\n').map((l) => JSON.parse(l));
      expect(replies.map((r) => r.id)).toEqual([1, 2]);
      expect(JSON.parse(replies[1].result.content[0].text).ok).toBe(true);
    });
  });
});
