import { randomUUID } from 'node:crypto';
import { BrowserWindow } from 'electron';
import { mountOfflineDocument } from './agent-preview-document';
import type { OfflineAction } from '../shared/agent-preview';
import type { OfflineReader } from './agent-preview-control';

const shell = `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'">
  <meta name="referrer" content="no-referrer">
  <style>body{font:17px/1.5 system-ui,sans-serif;background:#faf9f5;color:#2d2c28;margin:0;padding:24px;overflow-wrap:anywhere}
  main{max-width:66ch;margin:auto}details{border-block-end:1px solid #d7d4cb;padding:8px 0}
  summary{font-weight:600;line-height:2}pre{white-space:pre-wrap}table{max-width:100%;table-layout:fixed}</style>
  </head><body></body></html>`;
const shellUrl = 'data:text/html;base64,' + Buffer.from(shell, 'utf8').toString('base64');
const world = 1028;
type Observation = ReturnType<ReturnType<typeof mountOfflineDocument>['observe']>;

/** One blank, offline browser for this user-approved copy. Never attach a page to the native desktop. */
export async function openOfflineReader(source: string, current: () => boolean, onClosed: () => void,
  capture: (contents: Electron.WebContents) => Promise<Buffer>): Promise<OfflineReader & { image(): Promise<Buffer> }> {
  if (!source || source.length > 500_000 || !current()) throw new Error('unavailable');
  const browser = new BrowserWindow({
    show: false, width: 900, height: 640, useContentSize: true, focusable: false, skipTaskbar: true,
    webPreferences: { partition: 'branchloom-offline-' + randomUUID(), sandbox: true, contextIsolation: true,
      nodeIntegration: false, webviewTag: false, webSecurity: true, devTools: false, backgroundThrottling: false },
  });
  const contents = browser.webContents;
  const session = contents.session;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    if (!browser.isDestroyed()) browser.destroy();
    void session.clearStorageData().catch(() => undefined);
    onClosed();
  }
  function check() {
    if (closed || browser.isDestroyed() || contents.isDestroyed() || !current() || contents.getURL() !== shellUrl) {
      close();
      throw new Error('unavailable');
    }
  }
  async function bounded<T>(pending: Promise<T>, timeoutMs = 5_000): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([pending, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      })]);
      check();
      return result;
    } catch { close(); throw new Error('offline-unavailable'); }
    finally { if (timer) clearTimeout(timer); }
  }
  const execute = (code: string) => {
    check();
    return bounded(contents.executeJavaScriptInIsolatedWorld(world, [{ code }]) as Promise<Observation>);
  };
  try {
    browser.once('closed', close);
    contents.once('render-process-gone', close);
    contents.once('destroyed', close);
    session.setPermissionCheckHandler(() => false);
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.on('will-download', event => event.preventDefault());
    session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      callback({ cancel: details.url !== shellUrl || details.resourceType !== 'mainFrame' || details.method !== 'GET' });
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-frame-navigate', event => event.preventDefault());
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('will-redirect', event => event.preventDefault());
    contents.on('will-attach-webview', event => event.preventDefault());
    contents.on('before-input-event', event => event.preventDefault());
    // The first sandboxed renderer can be slow to launch under Windows. The independent
    // heartbeat and lifetime still apply. Later actions keep the shorter bound.
    await bounded(contents.loadURL(shellUrl), 12_000);
    // Only the trusted renderer function is executable. The template is inert and never cloned into the document.
    const encoded = Buffer.from(source, 'utf8').toString('base64');
    await execute(`(() => {
      const html = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob('${encoded}'), c => c.charCodeAt(0)));
      globalThis.ownedPreview = (${mountOfflineDocument.toString()})(document, html);
      return globalThis.ownedPreview.observe();
    })()`);
    return {
      observe: () => execute('globalThis.ownedPreview.observe()'),
      mark: keep => execute(keep ? 'globalThis.ownedPreview.mark(true)' : 'globalThis.ownedPreview.mark(false)'),
      restore: () => execute('globalThis.ownedPreview.restore()'),
      act: (action: OfflineAction) => {
        if (action.kind === 'up' || action.kind === 'down') return execute(`globalThis.ownedPreview.act('${action.kind}')`);
        if (action.kind !== 'toggle' || !Number.isSafeInteger(action.index) || action.index < 0 || action.index > 29)
          throw new Error('unavailable');
        return execute(`globalThis.ownedPreview.act('toggle', ${action.index})`);
      },
      image: () => { check(); return bounded(capture(contents)); },
      close,
    };
  } catch { close(); throw new Error('offline-unavailable'); }
}
