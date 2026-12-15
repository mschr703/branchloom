import { randomUUID } from 'node:crypto';
import type { JointProjectFrame, JointProjectLink } from '../shared/team-joint-project';
import type { JointWebFiles } from './team-joint-project';

const CSP = "default-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-same-origin; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'";
const MAX_HEIGHT = 2_800;
const MAX_IMAGE_LENGTH = 5_600_000;

/** URL resolution is used for relative links only. Every returned name is looked up in memory. */
export function jointWebPath(target: string, origin: string) {
  try {
    const url = new URL(target);
    if (url.origin !== origin || url.protocol !== 'https:' || url.username || url.password) return;
    const path = decodeURIComponent(url.pathname.slice(1));
    if (/[\\%?#\0]/.test(path) || path.split('/').includes('..')) return;
    return !path || path.endsWith('/') ? path + 'index.html' : path;
  } catch { return; }
}

interface PageLayout {
  strings: string[];
  documents: {
    nodes: { nodeName: number[]; attributes: number[][]; parentIndex: number[] };
    layout: { nodeIndex: number[]; bounds: number[][]; text: number[]; styles: number[][] };
  }[];
}

function scriptShell({ strings, documents }: PageLayout) {
  const doc = documents[0];
  if (!doc?.nodes.nodeName.some(index => strings[index] === 'SCRIPT')) return false;
  return !doc.layout.text.some(index => strings[index]?.trim()) &&
    !doc.layout.nodeIndex.some(i => /^(IMG|SVG|VIDEO|INPUT|BUTTON)$/i.test(strings[doc.nodes.nodeName[i]!] ?? ''));
}

/** Read layout data, never evaluate a script in the page or expose its markup to the app. */
export function localPageLinks(snapshot: PageLayout, address: string, files: JointWebFiles,
  width: number, height: number) {
  const links: JointProjectLink[] = [];
  const doc = snapshot.documents[0];
  if (!doc) return links;
  const { strings } = snapshot;
  const { nodes, layout } = doc;
  const origin = new URL(address).origin;
  // Layout boxes can still exist for invisible menus. Do not put an active button over them.
  const transparent = new Set(layout.nodeIndex.filter((_, i) => strings[layout.styles[i]?.[2]!] === '0'));
  for (const [node, parent] of nodes.parentIndex.entries()) if (transparent.has(parent)) transparent.add(node);
  for (const [i, node] of layout.nodeIndex.entries()) {
    if (strings[nodes.nodeName[node]!] !== 'A' || transparent.has(node)) continue;
    const style = layout.styles[i];
    if (!style || strings[style[0]!] !== 'visible' || strings[style[1]!] === 'none') continue;
    const attributes = nodes.attributes[node] ?? [];
    if (attributes.some((key, index) => index % 2 === 0 && strings[key] === 'download')) continue;
    for (let j = 0; j < attributes.length; j += 2) {
      if (strings[attributes[j]!] !== 'href') continue;
      const href = strings[attributes[j + 1]!];
      if (!href || href.length > 1024 || href.startsWith('#')) continue;
      let page: string | undefined;
      try { page = jointWebPath(new URL(href, address).href, origin); } catch { continue; }
      if (!page || !files.get(page)?.mime.startsWith('text/html') || page === jointWebPath(address, origin)) continue;
      const bounds = layout.bounds[i];
      if (!bounds || bounds.length !== 4 || !bounds.every(Number.isFinite)) continue;
      const x = Math.max(0, bounds[0]!), y = Math.max(0, bounds[1]!);
      const right = Math.min(width, bounds[0]! + bounds[2]!), bottom = Math.min(height, bounds[1]! + bounds[3]!);
      if (right <= x || bottom <= y) continue;
      links.push({ page, x, y, width: right - x, height: bottom - y });
      if (links.length === 64) return links;
    }
  }
  return links;
}

/** A separate, offline, memory-only origin for each side. No web server or preload bridge. */
export async function captureJointPage(files: JointWebFiles, page: string, viewport: 'desktop' | 'mobile',
  incomplete: boolean): Promise<JointProjectFrame> {
  if (!files.get(page)?.mime.startsWith('text/html')) throw Error();
  const { BrowserWindow } = await import('electron');
  const { width, height } = viewport === 'mobile' ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const id = randomUUID();
  const origin = 'https://' + id + '.invalid';
  const address = origin + '/' + page.split('/').map(encodeURIComponent).join('/');
  const window = new BrowserWindow({ show: false, focusable: false, frame: false, useContentSize: true,
    width, height, webPreferences: {
      partition: 'joint-page-' + id, nodeIntegration: false, contextIsolation: true, sandbox: true,
      javascript: false, webviewTag: false, webSecurity: true, devTools: false, webgl: false,
      backgroundThrottling: false, allowRunningInsecureContent: false, offscreen: true,
    } });
  const contents = window.webContents;
  const session = contents.session;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let registered = false, served = false;
  const prevent = (event: Electron.Event) => event.preventDefault();
  try {
    session.setPermissionCheckHandler(() => false);
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.on('will-download', prevent);
    session.enableNetworkEmulation({ offline: true });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-frame-navigate', prevent);
    contents.on('will-navigate', prevent);
    contents.on('will-redirect', prevent);
    // Chromium rejects scripts and external resources before webRequest. Never forward its diagnostics.
    contents.on('console-message', event => { if (event.level === 'error') incomplete = true; });
    contents.on('did-fail-load', () => { incomplete = true; });
    session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      const name = jointWebPath(details.url, origin);
      const allowed = details.method === 'GET' && !!name && files.has(name) &&
        (details.resourceType === 'mainFrame' ? details.url === address
          : ['image', 'stylesheet', 'font'].includes(details.resourceType));
      if (!allowed) incomplete = true;
      callback({ cancel: !allowed });
    });
    session.protocol.handle('https', request => {
      const name = jointWebPath(request.url, origin);
      const file = name && files.get(name);
      if (!file || request.method !== 'GET' || (file.mime.startsWith('text/html') && request.url !== address)) {
        incomplete = true;
        return new Response(null, { status: 404 });
      }
      if (request.url === address) served = true;
      return new Response(new Uint8Array(file.bytes), { headers: {
        'Content-Type': file.mime, 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff', 'X-DNS-Prefetch-Control': 'off', 'Cache-Control': 'no-store',
      } });
    });
    registered = true;
    const render = async (): Promise<JointProjectFrame> => {
      await contents.loadURL(address);
      const inspector = contents.debugger;
      inspector.attach('1.3');
      await inspector.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await new Promise(resolve => setTimeout(resolve, 220));
      if (!served || contents.getURL() !== address) throw Error();
      const metrics = await inspector.sendCommand('Page.getLayoutMetrics');
      const full = Math.ceil(metrics.cssContentSize.height);
      if (!Number.isFinite(full) || full < 1) throw Error();
      const frameHeight = Math.min(MAX_HEIGHT, Math.max(height, full));
      const snapshot: PageLayout = await inspector.sendCommand('DOMSnapshot.captureSnapshot',
        { computedStyles: ['visibility', 'pointer-events', 'opacity'] });
      if (scriptShell(snapshot)) return { kind: 'script-shell' };
      const links = localPageLinks(snapshot, address, files, width, frameHeight);
      const clip = { x: 0, y: 0, width, height: frameHeight, scale: 1 };
      const { data } = await inspector.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip });
      if (!data || data.length > MAX_IMAGE_LENGTH || contents.getURL() !== address) throw Error();
      return { kind: 'image', image: 'data:image/png;base64,' + data, width, height: frameHeight, links,
        clipped: full > MAX_HEIGHT || metrics.cssContentSize.width > width, incomplete };
    };
    return await Promise.race([render(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error()), 12_000);
    })]);
  } finally {
    clearTimeout(timer);
    if (!window.isDestroyed()) window.destroy();
    if (registered) session.protocol.unhandle('https');
    session.webRequest.onBeforeRequest(null);
    session.removeListener('will-download', prevent);
  }
}
