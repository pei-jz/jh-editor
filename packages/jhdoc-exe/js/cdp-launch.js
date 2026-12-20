// packages/jhdoc/src/cdp-launch.js の exe 版。パイプと一時フォルダは Rust (src/browser.rs) が持つ
import { listeners } from './globals.js';

const host = globalThis.__jhdocHost;

export function launch(exe, args, { onMessage, onClose }) {
  const id = host.browserStart(exe, args);
  const close = () => {
    if (!listeners.browser.delete(id)) return;
    host.browserClose(id);
    onClose();
  };
  listeners.browser.set(id, (message) => (message === null ? close() : onMessage(message)));
  return { send: (json) => host.browserSend(id, json), close };
}
