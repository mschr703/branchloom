import { randomUUID } from 'node:crypto';
import { JOINT_PAGE_LINK_LIMIT, type JointProjectFrame, type JointProjectLink, type JointProjectLinkCheck } from '../shared/team-joint-project';
import type { JointWebFiles } from './team-joint-project';
import { webType } from './team-joint-project-base';

const CSP = "default-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-same-origin; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'";
const MAX_HEIGHT = 2_800;
const MAX_IMAGE_LENGTH = 5_600_000;
const computedStyles = ['visibility', 'pointer-events', 'opacity', 'content-visibility', 'clip-path', 'clip',
  'filter', 'mask-image', 'overflow-x', 'overflow-y', 'color', 'font-size'];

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

type Bounds = Omit<JointProjectLink, 'page'>;
type Anchor = { href: string; box: Bounds };

function intersect(bounds: number[] | undefined, clip: Bounds): Bounds | undefined {
  if (!bounds || bounds.length !== 4 || !bounds.every(Number.isFinite)) return;
  const x = Math.max(clip.x, bounds[0]!), y = Math.max(clip.y, bounds[1]!);
  const right = Math.min(clip.x + clip.width, bounds[0]! + bounds[2]!);
  const bottom = Math.min(clip.y + clip.height, bounds[1]! + bounds[3]!);
  if (right > x && bottom > y) return { x, y, width: right - x, height: bottom - y };
}

/** Check the literal reference before URL normalization can discard credentials, queries or traversal. */
function localTarget(href: string, address: string, files: JointWebFiles) {
  if (!href || href.length > 1024 || href.trim() !== href || /%(?:2f|5c|2e)/i.test(href)) return;
  try {
    const raw = decodeURIComponent(href);
    if (!/^[\p{L}\p{N}\p{M} ._()/-]+$/u.test(raw) || raw.includes('//') || raw.split('/').includes('..')) return;
    if (/(?:^|[/. _-])(?:password|bearer|api[-_]?key|session|token|secret)(?=[/. _-]|$)|[a-z0-9_-]{43}/i.test(raw)) return;
    const page = jointWebPath(new URL(href, address).href, new URL(address).origin);
    if (!page || !webType(page)?.startsWith('text/html')) return;
    const file = files.get(page);
    // Keep existing directory-index navigation. A directory is not evidence for a missing HTML file.
    if (file ? !file.mime.startsWith('text/html') : !/\.html?$/i.test(raw)) return;
    return { page, present: Boolean(file) };
  } catch { return; }
}

/** Inspect the captured layout only. Never return an anchor label, source URL or hidden menu destination. */
export function localPageLinks(snapshot: PageLayout, address: string, files: JointWebFiles,
  width: number, height: number, check?: JointProjectLinkCheck) {
  const links: JointProjectLink[] = [];
  const doc = snapshot.documents[0];
  if (!doc) return links;
  const { strings } = snapshot;
  const { nodes, layout } = doc;
  const current = jointWebPath(address, new URL(address).origin);
  const viewport = { x: 0, y: 0, width, height };
  const rows = new Map(layout.nodeIndex.map((node, i) => [node, i]));
  const hidden = new Set<number>();
  const clips = new Map<number, Bounds>();
  const owners = new Map<number, Anchor>();
  const visible = new Set<Anchor>();

  // Chromium lists parents before their children. A layout box alone can be transparent, clipped
  // by a collapsed ancestor or entirely empty. Require text or a rendered image inside the anchor.
  for (const [node, parent] of nodes.parentIndex.entries()) {
    if (hidden.has(parent)) { hidden.add(node); continue; }
    const tag = strings[nodes.nodeName[node]!] ?? '';
    const attributes = nodes.attributes[node] ?? [];
    let href = '', hasImage = false;
    for (let j = 0; j < attributes.length; j += 2) {
      const key = strings[attributes[j]!] ?? '', value = strings[attributes[j + 1]!] ?? '';
      if (key === 'href') href = value;
      if ((key === 'src' || key === 'srcset') && value.trim()) hasImage = true;
      if (/^(?:hidden|inert|download|ping|routerlink|:href|v-bind:href|@click|x-on:click|wire:click|v-on:click)$/i.test(key) ||
        /^data-(?:href|route|router|action|link)(-|$)|^on[a-z]+$|^(?:data-)?hx-/i.test(key) ||
        (/^aria-(hidden|disabled)$/i.test(key) && value.toLowerCase() === 'true')) hidden.add(node);
    }
    if (hidden.has(node)) continue;
    const row = rows.get(node);
    const [visibility, pointer, opacity, content, clipPath, clipping, filter, mask, overflowX, overflowY, color, size] =
      row === undefined ? [] : layout.styles[row]?.map(index => strings[index]) ?? [];
    if (visibility === 'hidden' || visibility === 'collapse' || pointer === 'none' || opacity === '0' ||
      content === 'hidden' || [clipPath, filter, mask].some(value => value && value !== 'none') ||
      (clipping && clipping !== 'auto')) { hidden.add(node); continue; }
    const clip = clips.get(parent) ?? viewport;
    const box = row === undefined ? undefined : intersect(layout.bounds[row], clip);
    if ([overflowX, overflowY].some(value => value && /^(hidden|clip|auto|scroll)$/.test(value))) {
      if (!box) { hidden.add(node); continue; }
      clips.set(node, box);
    } else if (clip !== viewport) clips.set(node, clip);
    let owner = owners.get(parent);
    if (tag === 'A') {
      if (!box || !href || visibility !== 'visible') continue;
      owner = { href, box };
    }
    if (!owner) continue;
    owners.set(node, owner);
    if (row === undefined || !box) continue;
    const text = strings[layout.text[row]!] ?? '';
    if ((tag === 'IMG' && hasImage) || (text.trim() && size !== '0px' && !/^(?:transparent|rgba\(.+, 0\))$/.test(color ?? '')))
      visible.add(owner);
  }
  const seen = new Set<string>();
  let count = 0;
  for (const anchor of visible) {
    const target = localTarget(anchor.href, address, files);
    if (!target) continue;
    const { page, present } = target;
    // Absent targets count against the report, never against the separate limit for clickable areas.
    if (check && ++count > JOINT_PAGE_LINK_LIMIT) check.limited = true;
    else if (check && !seen.has(page)) {
      (present ? check.present : check.missing).push(page);
      seen.add(page);
    }
    if (present && page !== current && links.length < JOINT_PAGE_LINK_LIMIT) links.push({ page, ...anchor.box });
    if (links.length === JOINT_PAGE_LINK_LIMIT && (!check || check.limited)) break;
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
      const snapshot: PageLayout = await inspector.sendCommand('DOMSnapshot.captureSnapshot', { computedStyles });
      if (scriptShell(snapshot)) return { kind: 'script-shell' };
      const clip = { x: 0, y: 0, width, height: frameHeight, scale: 1 };
      const { data } = await inspector.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip });
      if (!data || data.length > MAX_IMAGE_LENGTH || contents.getURL() !== address) throw Error();
      const clipped = full > MAX_HEIGHT || metrics.cssContentSize.width > width;
      // CSP blocks <base href>, so relative references in such a page may have a different real target.
      const { nodes } = snapshot.documents[0] ?? {};
      const hasBase = nodes?.nodeName.some((index, i) => snapshot.strings[index] === 'BASE' &&
        nodes.attributes[i]?.some((key, j) => j % 2 === 0 && snapshot.strings[key] === 'href'));
      if (!nodes || hasBase) incomplete = true;
      const linkCheck = incomplete || clipped ? undefined :
        { present: [], missing: [], limited: false };
      const links = hasBase ? [] : localPageLinks(snapshot, address, files, width, frameHeight, linkCheck);
      return { kind: 'image', image: 'data:image/png;base64,' + data, width, height: frameHeight, links,
        clipped, incomplete, ...(linkCheck ? { linkCheck } : {}) };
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
