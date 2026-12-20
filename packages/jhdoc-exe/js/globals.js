// QuickJS に無い、ブラウザと Node の共通の名前。エンジンと MCP の SDK が使う分だけを、Rust の __jhdocHost
// (src/host.rs) の上に作る。束の一番初めに読む
const host = globalThis.__jhdocHost;

// ---- 出力
const line = (args) => `${args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? `${a.message}\n${a.stack}` : JSON.stringify(a))).join(' ')}\n`;
const out = (...args) => host.stdout(line(args));
const err = (...args) => host.stderr(line(args));
globalThis.console = { log: out, info: out, debug: out, warn: err, error: err };

// ---- タイマーと、外からの知らせ
const timers = new Map();
let lastTimer = 0;
globalThis.setTimeout = (fn, ms, ...args) => {
  const id = ++lastTimer;
  timers.set(id, () => fn(...args));
  host.setTimer(id, Number(ms) || 0);
  return { id, unref() { return this; } };
};
globalThis.clearTimeout = (t) => {
  if (t && timers.delete(t.id)) host.clearTimer(t.id);
};

/** 外からの知らせの受け取り手。stdin は (1 行 | null = 終わり)、browser は番号ごとに (文 | null = 終わり) */
export const listeners = { stdin: null, browser: new Map() };
globalThis.__jhdocEvent = (kind, id, data) => {
  if (kind === 'timer') {
    const fn = timers.get(id);
    timers.delete(id);
    fn?.();
  } else if (kind === 'stdin') listeners.stdin?.(data ?? null);
  else listeners.browser.get(id)?.(data ?? null);
};

// ---- 値
/** 写すのは JSON にできるデータ (部品のスキーマ) だけ */
globalThis.structuredClone = (v) => JSON.parse(JSON.stringify(v));

const only = (encoding) => new Error(`exe の Buffer が扱うのは base64 と latin1 だけです: ${encoding || 'utf8'}`);
/** Node の Buffer のうち、使う分だけ */
globalThis.Buffer = class Buffer extends Uint8Array {
  static from(data, encoding) {
    if (encoding === 'base64') return new Buffer(host.decodeBase64(data));
    if (encoding !== 'latin1') throw only(encoding);
    const b = new Buffer(data.length);
    for (let i = 0; i < data.length; i++) b[i] = data.charCodeAt(i);
    return b;
  }

  static byteLength(text) { return host.byteLength(text); }

  toString(encoding) {
    if (encoding === 'base64') return host.encodeBase64(this);
    if (encoding !== 'latin1') throw only(encoding);
    const parts = [];
    for (let i = 0; i < this.length; i += 8192) parts.push(String.fromCharCode.apply(null, new Uint8Array(this.buffer, this.byteOffset + i, Math.min(8192, this.length - i))));
    return parts.join('');
  }
};

// ---- 取り消し (MCP の SDK が、道具の呼び出しごとに作る)
globalThis.AbortController = class AbortController {
  #fns = new Set();
  signal = {
    aborted: false,
    reason: undefined,
    addEventListener: (type, fn) => { this.#fns.add(fn); },
    removeEventListener: (type, fn) => { this.#fns.delete(fn); },
    throwIfAborted() { if (this.aborted) throw this.reason; },
  };

  abort(reason = new Error('This operation was aborted')) {
    if (this.signal.aborted) return;
    Object.assign(this.signal, { aborted: true, reason });
    for (const fn of this.#fns) fn({ type: 'abort', target: this.signal });
  }
};

// ---- process
globalThis.process = {
  argv: ['jhdoc.exe', 'jhdoc', ...host.args()],
  env: new Proxy({}, { get: (_, name) => (typeof name === 'string' ? host.env(name) : undefined) }),
  platform: 'win32',
  cwd: () => host.cwd(),
  stdout: { write: (s) => { host.stdout(s); return true; } },
};
