// Chrome / Edge を DevTools Protocol で動かす、要る分だけの層。browser.js が使う。
//
// 画面を出さずに開く・JS を動かす・画像と PDF を取る、だけを持つ。ブラウザの起動とメッセージの受け渡しは
// cdp-launch.js (Node 用と jhdoc.exe 用がある) に分けてあり、ここは Node の機能を使わない
import { launch } from './cdp-launch.js';

const ARGS = [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb',
  '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--disable-default-apps',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  '--disable-search-engine-choice-screen', '--disable-features=Translate,msEdgeFirstRunExperience', '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  'about:blank',
];
const START_MS = 30_000;
const LOAD_MS = 30_000;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** 決めた時間で終わらなければ、message の誤りにする */
async function within(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error(message)), ms); })]);
  } finally { clearTimeout(timer); }
}

export class Browser {
  #id = 0;
  #calls = new Map();
  #sessions = new Map();
  #pipe;
  connected = true;

  static async launch(executablePath) {
    const b = new Browser();
    b.#pipe = launch(executablePath, ARGS, { onMessage: (m) => b.#receive(JSON.parse(m)), onClose: () => b.#closed() });
    try { await within(b.send('Browser.getVersion'), START_MS, '起動を待ちきれませんでした'); } catch (e) { b.#pipe.close(); throw e; }
    return b;
  }

  send(method, params = {}, sessionId) {
    if (!this.connected) return Promise.reject(new Error('ブラウザが終了しました'));
    const id = ++this.#id;
    return new Promise((ok, no) => {
      this.#calls.set(id, { ok, no, method });
      this.#pipe.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  #receive(m) {
    if (m.id) {
      const call = this.#calls.get(m.id);
      this.#calls.delete(m.id);
      if (m.error) call?.no(new Error(`${call.method}: ${m.error.message}`));
      else call?.ok(m.result);
      return;
    }
    this.#sessions.get(m.sessionId)?.(m.method, m.params);
  }

  #closed() {
    this.connected = false;
    for (const { no } of this.#calls.values()) no(new Error('ブラウザが終了しました'));
    this.#calls.clear();
  }

  /** 設定も cookie も引き継がない、新しいページ */
  async newPage(opts) {
    const { browserContextId } = await this.send('Target.createBrowserContext');
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page((method, params) => this.send(method, params, sessionId), async () => {
      this.#sessions.delete(sessionId);
      await this.send('Target.disposeBrowserContext', { browserContextId });
    });
    this.#sessions.set(sessionId, (method, params) => page.onEvent(method, params));
    await page.init(opts);
    return page;
  }

  async close() {
    if (!this.connected) return;
    try { await this.send('Browser.close'); } catch { /* 返事の前に終わることがある */ }
    this.#pipe.close();
  }
}

/** 例外の文 (型の名前を除いた 1 行目) */
function exceptionText({ exception, text }) {
  if (!exception) return text;
  if (exception.description == null) return String(exception.value);
  return exception.description.split('\n')[0].replace(/^(Uncaught )?[A-Za-z]*(Error|Exception): /, '');
}

class Page {
  /** 'error' / 'warning' の文。画面の console・捕まえていない例外・読み込みの失敗 */
  errors = [];
  warnings = [];
  /** 止めた外部への通信 */
  external = [];
  url = 'about:blank';
  #send;
  #loaded = null;

  constructor(send, close) { this.#send = send; this.close = close; }

  async init({ viewport, scale = 1, reducedMotion = false }) {
    this.media = { features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }, { name: 'prefers-color-scheme', value: 'light' }] };
    await Promise.all([
      this.#send('Page.enable'), this.#send('Runtime.enable'), this.#send('Log.enable'),
      this.#send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }),
      this.#send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: scale, mobile: false }),
      this.#send('Emulation.setFocusEmulationEnabled', { enabled: true }),
      this.#send('Emulation.setEmulatedMedia', this.media),
    ]);
  }

  onEvent(method, p) {
    if (method === 'Fetch.requestPaused') {
      const { url } = p.request;
      const local = /^(file|data|blob|about):/i.test(url);
      if (!local) this.external.push(url.slice(0, 120));
      // ページを閉じたあとに届いた分の誤りは、誰も待っていない
      this.#send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: p.requestId, ...(local ? {} : { errorReason: 'Failed' }) }).catch(() => {});
    } else if (method === 'Page.loadEventFired') this.#loaded?.();
    else if (method === 'Runtime.exceptionThrown') this.errors.push(exceptionText(p.exceptionDetails));
    else if (method === 'Runtime.consoleAPICalled') this.#log(p.type, p.args.map((a) => String(a.value ?? a.unserializableValue ?? a.description ?? a.type)).join(' '));
    else if (method === 'Log.entryAdded') this.#log(p.entry.level, p.entry.text);
  }

  #log(level, text) {
    if (level === 'error') this.errors.push(text);
    else if (level === 'warning') this.warnings.push(text);
  }

  async #load(start) {
    const loaded = new Promise((r) => { this.#loaded = r; });
    await start();
    await within(loaded, LOAD_MS, 'ページの読み込みが終わりません');
  }

  async goto(url) {
    this.url = url;
    await this.#load(async () => {
      const { errorText } = await this.#send('Page.navigate', { url });
      if (errorText) throw new Error(`ページを開けません: ${errorText}`);
    });
  }

  async setContent(html) {
    const { frameTree } = await this.#send('Page.getFrameTree');
    await this.#load(() => this.#send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }));
  }

  /** ページの中で fn(arg) を動かし、結果 (JSON にできる値) を返す。fn は外の変数を使えない */
  async evaluate(fn, arg) {
    const expression = `(${fn})(${JSON.stringify(arg) ?? ''})`;
    const { result, exceptionDetails } = await this.#send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionText(exceptionDetails));
    return result.value;
  }

  async waitFor(fn, timeout = 15_000) {
    for (const end = Date.now() + timeout; ; await sleep(30)) {
      if (await this.evaluate(fn)) return;
      if (Date.now() > end) throw new Error('ページの準備が終わりません');
    }
  }

  /** @returns {Promise<Buffer>} JPEG。clip (文書の中の場所) を省くと、今見えている画面 */
  async screenshot({ quality, clip }) {
    const { data } = await this.#send('Page.captureScreenshot', { format: 'jpeg', quality, ...(clip ? { clip: { ...clip, scale: 1 }, captureBeyondViewport: true } : {}) });
    return Buffer.from(data, 'base64');
  }

  /** 文書の全体の大きさ */
  async contentSize() {
    const { cssContentSize } = await this.#send('Page.getLayoutMetrics');
    return cssContentSize;
  }

  /** 印刷の CSS で PDF にする。紙の大きさと余白は CSS の @page のとおり @returns {Promise<Buffer>} */
  async pdf() {
    await this.#send('Emulation.setEmulatedMedia', { ...this.media, media: 'print' });
    const { data } = await this.#send('Page.printToPDF', { preferCSSPageSize: true, printBackground: true, generateTaggedPDF: false, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0 });
    return Buffer.from(data, 'base64');
  }

  sleep(ms) { return sleep(ms); }
}
