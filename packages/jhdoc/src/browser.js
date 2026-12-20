// ヘッドレスブラウザで出力 HTML を開く: 監査 (仕様 12, 14.4)・スクリーンショット・PDF (仕様 16.4)。
// jh-presentation の mcp/render.mjs を JH Doc の 2 つの型に合わせて移したもの。
//
// ブラウザは、環境変数 CHROME_PATH → インストール済みの Chrome / Edge の順に探す。
// 出力はオフラインで完結する前提なので、外部への通信は遮断して記録する。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Browser } from './cdp.js';
import { relativizePdfLinks } from './pdf-links.js';

const CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/microsoft-edge',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

export function findBrowser() {
  return [process.env.CHROME_PATH, ...CANDIDATES].filter(Boolean).find((p) => fs.existsSync(p)) || null;
}

const IDLE_MS = 60_000;
let browserPromise = null;
let idleTimer = null;

async function getBrowser() {
  clearTimeout(idleTimer);
  // 前のブラウザが落ちていたら、開き直す (待つ間に、ほかの呼び出しが開き直していることがある)
  const last = browserPromise;
  if (last && !(await last).connected && browserPromise === last) browserPromise = null;
  if (!browserPromise) {
    const exe = findBrowser();
    if (!exe) throw new Error('Chrome / Edge が見つかりません。環境変数 CHROME_PATH にパスを指定してください');
    browserPromise = Browser.launch(exe).catch((e) => {
      browserPromise = null;
      throw new Error(`ブラウザを起動できません。環境変数 CHROME_PATH に Chrome / Edge のパスを指定してください (${e.message})`);
    });
  }
  return browserPromise;
}

function scheduleClose() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(closeBrowser, IDLE_MS);
  idleTimer.unref?.();
}

export async function closeBrowser() {
  clearTimeout(idleTimer);
  if (!browserPromise) return;
  const p = browserPromise;
  browserPromise = null;
  // 負荷が高いと close が返らないことがあるので、5 秒で打ち切る (プロセスは cdp-launch.js が片付ける)
  try { await Promise.race([(await p).close(), new Promise((r) => { const t = setTimeout(r, 5000); t.unref?.(); })]); } catch { /* 閉じられなくても困らない */ }
}

async function withPage(opts, fn) {
  const browser = await getBrowser();
  const page = await browser.newPage(opts);
  try {
    return await fn(page);
  } finally {
    // ブラウザが落ちていれば閉じられない。元の誤りを隠さない
    await page.close().catch(() => {});
    scheduleClose();
  }
}

/** 出力 HTML の型 (<html data-type>) を読む */
export function htmlType(file) {
  const head = fs.readFileSync(file, 'utf8').slice(0, 2000);
  return (/<html[^>]*data-type="(slides|document)"/.exec(head) || [])[1] || null;
}

const SLIDE_VIEW = { width: 1920, height: 1080 };
const DOC_VIEW = { width: 1280, height: 900 };
const MOBILE_VIEW = { width: 390, height: 844 };

async function open(page, file, type, query = '') {
  await page.goto(pathToFileURL(file).href + query);
  if (type === 'slides') {
    await page.waitFor(() => document.documentElement.classList.contains('deck-ready'));
    await page.evaluate(() => (window.Deck.whenReady ? window.Deck.whenReady() : null));
  } else {
    await page.waitFor(() => document.documentElement.classList.contains('jh-ready'));
    await page.evaluate(() => document.fonts && document.fonts.ready);
  }
}

/**
 * 監査。指摘には、いちばん近いブロックの id を付ける (AI が HTML を読まずに直す場所が分かるように)。
 *   slides:   はみ出し・切れ・重なり・コントラスト・画像・図のデータ (engine.js の Deck.audit)
 *   document: 未記入・壊れた参照・横スクロール・長すぎる文・章の組み立て (jhdoc-doc.js の JhDoc.audit)
 *   どちらも: JS のエラー・警告、外部への通信
 * @returns {{ ok: boolean, type: string, issues: object[], errors: string[], warnings: string[], externalRequests: string[] }}
 */
export async function auditHtml(file) {
  const type = htmlType(file);
  if (!type) throw new Error(`JH Doc の出力ではありません: ${file}`);
  return withPage({ viewport: type === 'slides' ? SLIDE_VIEW : DOC_VIEW, reducedMotion: true }, async (page) => {
    await open(page, file, type);
    const issues = await page.evaluate((t) => {
      const raw = t === 'slides' ? (document.body.classList.add('deck-auditing'), window.Deck.audit()) : window.JhDoc.audit();
      return raw.map((x) => {
        const el = x.element && x.element.nodeType ? x.element : null;
        const holder = el && el.closest ? el.closest('[data-jh-id]') : null;
        const out = { type: x.type, id: x.id || (holder ? holder.getAttribute('data-jh-id') : null) };
        if (x.slide != null) out.slide = x.slide;
        if (x.message) out.message = x.message;
        if (x.text) out.text = String(x.text).slice(0, 60);
        for (const k of ['overflowPx', 'clippedPx', 'overlap', 'ratio', 'direction']) if (x[k] != null) out[k] = x[k];
        return out;
      });
    }, type);
    const warnings = page.warnings.filter((w) => /^\[(deck|jhdoc|diagram|swimlane)\]/.test(w));
    return {
      ok: issues.length + page.errors.length + warnings.length + page.external.length === 0,
      type,
      issues,
      errors: page.errors,
      warnings,
      externalRequests: page.external,
    };
  });
}

/**
 * スクリーンショット (JPEG)。
 *   slides:   pages はスライド番号 (1 から)。省略すると全スライド。各スライドの最終状態 (?print の静止表示)
 *   document: 文書を上から高さ height ずつ区切った画像。mobile: true でスマホ幅
 * @returns {{ type, images: Array<{ label: string, data: Buffer }> }}
 */
export async function screenshotHtml(file, { pages, scale = 0.5, quality = 75, mobile = false, maxImages = 8 } = {}) {
  const type = htmlType(file);
  if (!type) throw new Error(`JH Doc の出力ではありません: ${file}`);
  if (type === 'slides') {
    return withPage({ viewport: SLIDE_VIEW, scale }, async (page) => {
      await open(page, file, type, '?print');
      const boxes = await page.evaluate(() => [...document.querySelectorAll('section.slide')].map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
      }));
      const total = boxes.length;
      const targets = (pages && pages.length ? pages : Array.from({ length: total }, (_, i) => i + 1)).filter((n) => n >= 1 && n <= total).slice(0, maxImages);
      const images = [];
      for (const n of targets) images.push({ label: `スライド ${n}`, data: await page.screenshot({ quality, clip: boxes[n - 1] }) });
      return { type, total, images };
    });
  }
  const view = mobile ? MOBILE_VIEW : DOC_VIEW;
  return withPage({ viewport: view, scale: mobile ? 1 : Math.max(scale, 0.75) }, async (page) => {
    await open(page, file, type);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    const total = Math.ceil(height / view.height);
    const targets = (pages && pages.length ? pages : Array.from({ length: total }, (_, i) => i + 1)).filter((n) => n >= 1 && n <= total).slice(0, maxImages);
    const images = [];
    for (const n of targets) {
      await page.evaluate((y) => window.scrollTo(0, y), (n - 1) * view.height);
      await page.sleep(150);
      images.push({ label: `${n} / ${total} 画面目`, data: await page.screenshot({ quality }) });
    }
    return { type, total, images };
  });
}

/** PDF。slides は 1920x1080 の 1 枚 1 ページ、document は A4 縦 (印刷の CSS のとおり) */
export async function pdfHtml(file, outFile) {
  const type = htmlType(file);
  if (!type) throw new Error(`JH Doc の出力ではありません: ${file}`);
  return withPage({ viewport: type === 'slides' ? SLIDE_VIEW : DOC_VIEW }, async (page) => {
    await open(page, file, type, type === 'slides' ? '?print' : '');
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    const pdf = await page.pdf();
    fs.writeFileSync(outFile, relativizePdfLinks(pdf, page.url));
    return outFile;
  });
}

/**
 * 画像を格子に並べた 1 枚の JPEG にする (preview_themes で使う)。
 * @param {Array<{ label: string, data: Buffer }>} tiles
 */
export async function composeImages(tiles, { columns = 2, width = 640, quality = 80 } = {}) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cells = tiles.map((t) => `<figure><img src="data:image/jpeg;base64,${t.data.toString('base64')}" alt=""><figcaption>${esc(t.label)}</figcaption></figure>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body { margin: 0; padding: 16px; background: #e5e7eb; font: 600 16px/1.4 "BIZ UDPGothic", "Yu Gothic UI", "Meiryo", sans-serif; }
.grid { display: grid; grid-template-columns: repeat(${columns}, ${width}px); gap: 16px; }
figure { margin: 0; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,.12); }
img { display: block; width: 100%; height: auto; }
figcaption { padding: 8px 12px; color: #1f2937; }
</style></head><body><div class="grid">${cells}</div></body></html>`;
  return withPage({ viewport: { width: columns * width + (columns - 1) * 16 + 32, height: 400 } }, async (page) => {
    await page.setContent(html);
    return page.screenshot({ quality, clip: await page.contentSize() });
  });
}
