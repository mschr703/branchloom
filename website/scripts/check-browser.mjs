import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllOfflineDocsEntries } from '../src/content/routes-registry.mjs';
import { validateCanonicalSiteUrl } from './url-validation.mjs';
import { verifyReleasePackage } from './check-release-package.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(__dirname, '..');
const buildScript = join(__dirname, 'build.mjs');
const previewScript = join(__dirname, 'preview.mjs');

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error('Could not find local Chrome/Edge binary for headless CDP verification.');
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolveOpen, rejectOpen) => {
      this.ws.addEventListener('open', resolveOpen, { once: true });
      this.ws.addEventListener('error', rejectOpen, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolveFn, rejectFn } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rejectFn(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolveFn(msg.result);
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method) || [];
        for (const h of handlers) h(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolveFn, rejectFn) => {
      this.pending.set(id, { resolveFn, rejectFn });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Browser eval exception: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  }

  async navigate(url) {
    const { promise, resolve, reject } = Promise.withResolvers();
    const event = 'Page.loadEventFired';
    const timer = setTimeout(() => reject(new Error(`Navigation timed out: ${url}`)), 30000);
    this.on(event, resolve);
    try {
      const [navigation] = await Promise.all([this.send('Page.navigate', { url }), promise]);
      assert(!navigation.errorText, `${url}: ${navigation.errorText}`);
      assert.equal(await this.eval('location.href'), url, 'Unexpected navigation or redirect');
    } finally {
      clearTimeout(timer);
      this.listeners.set(event, this.listeners.get(event).filter((fn) => fn !== resolve));
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  async setViewport(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
    await new Promise((r) => setTimeout(r, 80));
  }

  async screenshot(outFile, { fullPage = false } = {}) {
    const res = await this.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: fullPage,
    });
    writeFileSync(outFile, Buffer.from(res.data, 'base64'));
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForSelector(cdp, selector, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await cdp.eval(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
    if (found) return;
    await sleep(60);
  }
  throw new Error(`Timed out waiting for selector: ${selector}`);
}

async function startServer(distDir, port) {
  const serverProc = spawn(process.execPath, [previewScript], {
    cwd: websiteRoot,
    env: { ...process.env, PORT: String(port), PREVIEW_DIST: distDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error('Preview server startup timeout')), 8000);
    serverProc.stdout.on('data', (chunk) => {
      if (chunk.toString('utf8').includes('listening at')) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    serverProc.on('exit', (code) => {
      clearTimeout(timer);
      rejectReady(new Error(`Preview server exited early with code ${code}`));
    });
  });
  return serverProc;
}

async function startChrome(debugPort, userDataDir) {
  const chromeBin = findChromeBinary();
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (pageTarget) return { proc, wsUrl: pageTarget.webSocketDebuggerUrl };
      }
    } catch {
      // retry until ready
    }
    await sleep(100);
  }
  proc.kill();
  throw new Error('Timed out waiting for headless Chrome DevTools endpoint.');
}

async function main() {
  const args = process.argv.slice(2);
  let screenshotDir = null;
  let customDist = null;
  const live = args.includes('--live');
  for (const arg of args) {
    if (arg.startsWith('--screenshots=')) screenshotDir = resolve(arg.slice('--screenshots='.length));
    if (arg.startsWith('--dist=')) customDist = resolve(arg.slice('--dist='.length));
  }

  const liveOrigin = live ? validateCanonicalSiteUrl(process.env.SITE_URL, 'Live browser checks') : null;
  if (live) {
    customDist ||= join(websiteRoot, 'dist');
    const release = verifyReleasePackage(customDist, {
      allowGptBot: process.env.ALLOW_GPTBOT === 'true',
      expectedOrigin: liveOrigin,
      noticeFile: process.env.SITE_NOTICE_FILE,
    });
    assert(release.ok && release.originConfirmed, release.errors.join('\n'));
    console.log(`Checking public pages at ${liveOrigin} and offline exports in the verified package.`);
  }
  const tempDir = mkdtempSync(join(tmpdir(), 'branchloom-browser-test-'));
  const buildDir = customDist || join(tempDir, 'preview');
  const chromeProfile = join(tempDir, 'chrome-profile');
  mkdirSync(chromeProfile, { recursive: true });
  if (screenshotDir) mkdirSync(screenshotDir, { recursive: true });

  if (!customDist) {
    execFileSync(process.execPath, [buildScript, '--mode=preview', `--out=${buildDir}`], {
      cwd: websiteRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  const port = 4195;
  const debugPort = 9335;
  const baseUrl = liveOrigin || `http://127.0.0.1:${port}`;
  const server = live ? null : await startServer(buildDir, port);
  const { proc: chrome, wsUrl } = await startChrome(debugPort, chromeProfile);
  const cdp = new CdpSession(wsUrl);

  const consoleErrors = [];
  const pageExceptions = [];
  const externalRequests = [];
  const failedRequests = [];

  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');
    cdp.on('Log.entryAdded', ({ entry }) => {
      if (entry.level === 'error' || entry.source === 'security') {
        consoleErrors.push(`${entry.url || 'page'}: ${entry.text}`);
      }
    });

    cdp.on('Runtime.exceptionThrown', (params) => {
      pageExceptions.push(params.exceptionDetails?.text || 'Unknown exception');
    });
    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        consoleErrors.push(params.args.map((a) => a.value || a.description || '').join(' '));
      }
    });
    cdp.on('Network.requestWillBeSent', (params) => {
      const url = params.request?.url || '';
      if (url.startsWith('http://') || url.startsWith('https://')) {
        if (new URL(url).origin !== baseUrl) externalRequests.push(url);
      }
    });
    cdp.on('Network.responseReceived', (params) => {
      const url = params.response?.url || '';
      if (url.startsWith(baseUrl) && params.response.status >= 400 && !url.includes('missing')) {
        failedRequests.push(`${params.response.status} ${url}`);
      }
    });

    // 1. Interactive /demo/ full 6-step user cycle
    console.log('1. Testing interactive /demo/ full 6-step cycle in headless Chrome...');
    await cdp.setViewport(1440, 900, false);
    await cdp.navigate(`${baseUrl}/demo/`);
    await waitForSelector(cdp, '.board-column .task-card');

    const simBanner = await cdp.eval(`document.querySelector('.demo-sim-badge')?.textContent || ''`);
    assert.ok(simBanner.includes('Interactive simulation'), `Expected simulation badge, got: ${simBanner}`);

    if (screenshotDir) {
      await cdp.screenshot(join(screenshotDir, 'demo-desktop-1440.png'), { fullPage: false });
    }

    // Exercise the same BoardView, shortcuts and planner used on desktop.
    const inputText = async (selector, value) => cdp.eval(`(() => {
      const field = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const clickDemo = async selector => {
      await waitForSelector(cdp, selector);
      await cdp.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
    };
    await clickDemo('[data-expand]');
    await waitForSelector(cdp, '.is-expanded .board-page');
    await cdp.eval(`(() => {
      const transfer = new DataTransfer();
      const source = document.querySelector('#board-card-BL-103');
      const target = document.querySelector('[data-column-id=executing]');
      const send = (element, type) => element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
      send(source, 'dragstart');
      send(target, 'dragover');
      send(target, 'drop');
      send(source, 'dragend');
    })()`);
    await waitForSelector(cdp, '[data-column-id=executing] #board-card-BL-103');
    await clickDemo('[data-expand]');
    await clickDemo('.board-new-task');
    await waitForSelector(cdp, '.new-card-form input');
    await inputText('.new-card-form input', 'Verify trail GPX cache');
    await cdp.eval("document.querySelector('.new-card-form').requestSubmit()");
    await waitForSelector(cdp, 'dialog[open] [name=title]');
    await inputText('dialog[open] [name=title]', 'Verify trail GPX cache locally');
    await clickDemo('dialog[open] button[type=submit]');
    const card = '[data-card-id="BL-104"]';
    await waitForSelector(cdp, '[data-column-id=todo] ' + card);
    await inputText('.board-search input', 'cache locally');
    assert.equal(await cdp.eval("document.querySelectorAll('.task-card').length"), 1);
    await inputText('.board-search input', '');
    await cdp.eval(`document.querySelector('#board-card-BL-104').dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))`);
    await clickDemo('.card-move-form button[type=submit]');
    await waitForSelector(cdp, '[data-column-id=planning] ' + card);
    await clickDemo('.board-layout-switch button:last-child');
    await waitForSelector(cdp, 'tr' + card);
    const tableRow = await cdp.eval(`document.querySelector('tr${card}').closest('.planner-table-group').innerText`);
    assert.match(tableRow, /Planning/);
    assert.match(tableRow, /Verify trail GPX cache locally/);
    if (screenshotDir) await cdp.screenshot(join(screenshotDir, 'demo-table.png'), { fullPage: false });

    // Step 3: Whiteboard add note, nudge, connect, promote (no agent auto-start!)
    await cdp.eval(`document.querySelector('[data-demo-tab="whiteboard"]').click()`);
    await waitForSelector(cdp, '[data-demo-wb-grid]');
    await cdp.eval(`(() => {
      document.querySelector('#demo-wb-title').value = 'Low-battery map fallback';
      document.querySelector('#demo-wb-detail').value = 'Use monochrome contour layer under 15%';
      document.querySelector('[data-demo-wb-form]').requestSubmit();
    })()`);
    await cdp.eval(`document.querySelector('[data-demo-connect]').click()`);
    await cdp.eval(`document.querySelector('[data-demo-promote]').click()`);
    const promotedStatus = await cdp.eval(`document.querySelector('[data-demo-live]')?.textContent || ''`);
    assert.ok(promotedStatus.includes('no agent started automatically'), `Expected no-auto-agent confirmation, got: ${promotedStatus}`);

    // Step 4A: Mid-run Reset timer leak regression test
    await cdp.eval(`document.querySelector('[data-demo-tab="runs"]').click()`);
    await waitForSelector(cdp, '[data-demo-start-runs]');
    await cdp.eval(`document.querySelector('[data-demo-start-runs]').click()`);
    await sleep(120);
    await cdp.eval(`document.querySelector('[data-demo-reset]').click()`);
    await sleep(1350); // Wait past the delayed simulated conflict.
    const afterResetTab = await cdp.eval(`document.querySelector('[data-demo-tab="board"]').getAttribute('aria-selected')`);
    assert.equal(afterResetTab, 'true', 'Reset should return to initial board tab');
    const leakedConflict = await cdp.eval(`Boolean(document.querySelector('[data-demo-conflict]'))`);
    assert.equal(leakedConflict, false, 'Mid-run reset must cancel all timers cleanly');
    const resetAtlas101Stage = await cdp.eval(
      `document.querySelector('[data-card-id="BL-101"]')?.closest('[data-column-id]')?.getAttribute('data-column-id')`,
    );
    assert.equal(resetAtlas101Stage, 'todo', 'Mid-run reset must restore initial task stages');

    // Step 4B: Start 2 parallel runs, hit Conflict Radar + Decision Inbox, resolve
    await cdp.eval(`document.querySelector('[data-demo-tab="runs"]').click()`);
    await cdp.eval(`document.querySelector('[data-demo-start-runs]').click()`);
    await waitForSelector(cdp, '[data-demo-conflict]', 3000);
    await waitForSelector(cdp, '[data-demo-inbox]', 3000);
    await cdp.eval(`document.querySelector('[data-demo-resolve="a"]').click()`);
    await waitForSelector(cdp, '[data-demo-go-review]', 2000);

    // Step 5 & 6: Diff Review -> Return one card with feedback -> Accept second card
    await cdp.eval(`document.querySelector('[data-demo-go-review]').click()`);
    await waitForSelector(cdp, '[data-demo-return]');
    await cdp.eval(`(() => {
      document.querySelector('#demo-review-feedback').value = 'Add corrupt tile checksum unit test';
      document.querySelector('[data-demo-return]').click();
    })()`);
    const returnStatus = await cdp.eval(`document.querySelector('[data-demo-live]')?.textContent || ''`);
    assert.ok(returnStatus.includes('Planning'), `Expected return-to-Planning status, got: ${returnStatus}`);

    // Accept the remaining card in Review
    await waitForSelector(cdp, '[data-demo-accept]');
    await cdp.eval(`document.querySelector('[data-demo-accept]').click()`);
    await waitForSelector(cdp, '[data-demo-complete]');

    // Verify returned card actually shows feedback on the Board in Planning!
    await cdp.eval(`document.querySelector('[data-demo-tab="board"]').click()`);
    await waitForSelector(cdp, '[data-column-id=planning] .task-card-description');
    const feedbackVisible = await cdp.eval(`document.body.innerText.includes('Add corrupt tile checksum unit test')`);
    assert.equal(feedbackVisible, true, 'Returned review feedback must appear on the Board card');

    // Keyboard tablist ArrowRight navigation
    await cdp.eval(`(() => {
      const tab = document.querySelector('#demo-tab-board');
      tab.focus();
      tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    })()`);
    const wbSelected = await cdp.eval(`document.querySelector('#demo-tab-whiteboard').getAttribute('aria-selected')`);
    assert.equal(wbSelected, 'true', 'ArrowRight on tablist must move to Whiteboard tab');

    // 2. Searchable /docs/ Hub + Keyboard nav + Empty state
    console.log('2. Testing searchable /docs/ hub (hits, keyboard nav, empty state)...');
    await cdp.setViewport(1440, 900, false);
    await cdp.navigate(`${baseUrl}/docs/`);
    await waitForSelector(cdp, '[data-docs-search-input]');
    // Send all events before the first index fetch can resolve.
    await cdp.eval(`(() => {
      const inp = document.querySelector('[data-docs-search-input]');
      for (const q of ['Codex', 'Claude', 'divergent']) {
        inp.value = q;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await waitForSelector(cdp, '.docs-search-result-link', 3000);
    const docsSearchHit = await cdp.eval(`({
      count: document.querySelectorAll('.docs-search-result-link').length,
      unique: new Set(Array.from(document.querySelectorAll('.docs-search-result-link'), a => a.href)).size,
      hasMark: Boolean(document.querySelector('.docs-search-result-link mark')),
    })`);
    assert.equal(docsSearchHit.count, docsSearchHit.unique, 'Pending searches must not append earlier results');
    assert(docsSearchHit.count <= 8, 'Only the final query should be rendered');
    assert.ok(docsSearchHit.count >= 1, 'Search for "divergent" must return at least 1 match');
    assert.equal(docsSearchHit.hasMark, true, 'Search results should safely highlight matched token with <mark>');

    // Input method editors own navigation keys while composing.
    const activeWhileComposing = await cdp.eval(`(() => {
      const inp = document.querySelector('[data-docs-search-input]');
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', isComposing: true, bubbles: true }));
      return Boolean(document.querySelector('.docs-search-result-link.is-active'));
    })()`);
    assert.equal(activeWhileComposing, false, 'Composition must not move the search selection');

    // Keyboard ArrowDown activates first item
    await cdp.eval(`(() => {
      const inp = document.querySelector('[data-docs-search-input]');
      inp.focus();
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    })()`);
    const activeFirst = await cdp.eval(`document.querySelector('[data-result-idx="0"]')?.classList.contains('is-active')`);
    assert.equal(activeFirst, true, 'ArrowDown in docs search should highlight first result');
    assert.equal(await cdp.eval(`document.querySelector('.docs-search-result-link.is-active')?.getAttribute('aria-current')`), 'true');
    const cleared = await cdp.eval(`(async () => {
      const inp = document.querySelector('[data-docs-search-input]');
      inp.value = 'Codex';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
      return !inp.value && !document.querySelector('.docs-search-result-link') &&
        !document.querySelector('[data-docs-search-status]').textContent;
    })()`);
    assert.equal(cleared, true, 'Escape must invalidate pending results');

    // Empty state + clickable suggestion button
    await cdp.eval(`(() => {
      const inp = document.querySelector('[data-docs-search-input]');
      inp.value = 'zzqxy999notfound';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForSelector(cdp, '.docs-suggestion-btn', 2000);
    await cdp.eval(`document.querySelector('.docs-suggestion-btn').click()`);
    await waitForSelector(cdp, '.docs-search-result-link', 2000);

    // 3. Responsive overflow checks (1440px, 768px, 390px, 320px) across EN + ALL localized languages (Latin, CJK, Cyrillic) & tables
    console.log('3. Checking responsive horizontal overflow (1440px, 768px, 390px, 320px) across all 8 languages & tables...');
    const responsiveRoutes = [
      '/',
      '/demo/',
      '/download/',
      '/team-collaboration/',
      '/multi-agent-orchestration/',
      '/integrations/codex/',
      '/integrations/claude-code/',
      ...(live && process.env.SITE_NOTICE_FILE ? ['/legal.html'] : []),
      '/docs/',
      '/compare/',
      '/changelog/',
      '/de/',
      '/de/demo/',
      '/de/docs/',
      '/de/compare/',
      '/fr/',
      '/fr/docs/',
      '/zh-cn/',
      '/zh-cn/docs/',
      '/es/',
      '/ja/',
      '/pt-br/',
      '/ru/',
    ];
    for (const [w, h, mobile] of [
      [1440, 900, false],
      [768, 1024, false],
      [390, 844, true],
      [320, 680, true],
    ]) {
      await cdp.setViewport(w, h, mobile);
      for (const route of responsiveRoutes) {
        await cdp.navigate(`${baseUrl}${route}`);
        if (route === '/' && (w === 390 || w === 1440)) {
          const poster = await cdp.eval(`(async () => {
            const stage = document.querySelector('[data-media-stage]');
            const button = stage.querySelector('[data-media-toggle]');
            const image = stage.querySelector('picture > img');
            const recording = stage.querySelector('source[data-recording]');
            const fallback = image.getAttribute('src');
            const toggle = async (pressed) => {
              button.click();
              await new Promise(requestAnimationFrame);
              await image.decode();
              if (image.getAttribute('src') !== fallback || recording.media !== (pressed ? 'all' : 'not all') ||
                  button.getAttribute('aria-pressed') !== String(pressed)) throw new Error('Invalid recording toggle state');
              return new URL(image.currentSrc).pathname;
            };
            await image.decode();
            const still = new URL(image.currentSrc).pathname;
            const animation = await toggle(true);
            return { still, animation, reset: await toggle(false) };
          })()`);
          assert.equal(poster.still, `/assets/media/atlas-board${w === 390 ? '-720' : ''}.webp`);
          assert.equal(poster.animation, '/assets/media/atlas-tasks.gif');
          assert.equal(poster.reset, poster.still);
        }
        const metrics = await cdp.eval(`({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        })`);
        assert.ok(
          metrics.scrollWidth <= metrics.innerWidth + 1,
          `Horizontal overflow on ${route} at ${w}px: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
        );
        if (route.endsWith('/demo/')) {
          await waitForSelector(cdp, '.board-column .task-card');
          const overlap = await cdp.eval(`(() => {
            const a = document.querySelector('.board-new-task').getBoundingClientRect();
            const b = document.querySelector('.board-search').getBoundingClientRect();
            return Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
          })()`);
          assert.equal(overlap, false, 'Board search overlaps create action on ' + route + ' at ' + w);
        }
        if (screenshotDir && route === '/demo/' && w === 390) {
          await cdp.screenshot(join(screenshotDir, 'demo-mobile-390.png'), { fullPage: false });
        }
      }
    }

    await cdp.setViewport(390, 844, true);
    await cdp.navigate(baseUrl + '/de/demo/');
    await clickDemo('#board-card-BL-101');
    await waitForSelector(cdp, 'dialog[open]');
    await cdp.eval("document.querySelector('dialog [name=stage]').value = 'done'");
    await clickDemo('dialog button[type=submit]');
    await waitForSelector(cdp, '[data-column-id=done] #board-card-BL-101');
    await clickDemo('.board-layout-switch button:last-child');
    await waitForSelector(cdp, 'tr[data-card-id="BL-101"]');
    await clickDemo('[data-demo-reset]');
    await waitForSelector(cdp, '[data-column-id=todo] #board-card-BL-101');

    // 3b. Localized German /de/docs/ search check
    console.log('3b. Checking localized /de/docs/ search index...');
    await cdp.setViewport(1440, 900, false);
    await cdp.navigate(`${baseUrl}/de/docs/`);
    await waitForSelector(cdp, '[data-docs-search-input]');
    await cdp.eval(`(() => {
      const inp = document.querySelector('[data-docs-search-input]');
      inp.value = 'Konfliktprüfung';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitForSelector(cdp, '.docs-search-result-link', 3000);

    // 3. Progressive JS-off checks (Section 6.C)
    console.log('3. Checking JS-disabled fallback (hidden Play/Menu buttons + static /demo/ walkthrough)...');
    await cdp.send('Emulation.setScriptExecutionDisabled', { value: true });
    await cdp.setViewport(390, 844, true);
    await cdp.navigate(`${baseUrl}/`);
    const jsOffHome = await cdp.eval(`(() => {
      const menuBtn = document.querySelector('[data-menu-toggle]');
      const mediaBtn = document.querySelector('[data-media-toggle]');
      const noscriptNav = document.querySelector('noscript');
      return {
        hasJsClass: document.documentElement.classList.contains('has-js'),
        menuDisplay: menuBtn ? getComputedStyle(menuBtn).display : 'missing',
        mediaDisplay: mediaBtn ? getComputedStyle(mediaBtn).display : 'missing',
        hasNoscriptNav: Boolean(noscriptNav),
      };
    })()`);
    assert.equal(jsOffHome.hasJsClass, false, 'html must not have has-js when JS is disabled');
    assert.equal(jsOffHome.menuDisplay, 'none', 'Dead Menu button must be hidden when JS is disabled');
    assert.equal(jsOffHome.mediaDisplay, 'none', 'Dead Play recording button must be hidden when JS is disabled');

    await cdp.setViewport(1440, 900, false);
    await cdp.navigate(`${baseUrl}/demo/`);
    const jsOffDemo = await cdp.eval(`(() => {
      const root = document.querySelector('[data-demo-root]');
      const text = document.body.innerText || '';
      return {
        rootDisplay: root ? getComputedStyle(root).display : 'missing',
        hasWalkthrough: text.includes('static walkthrough'),
      };
    })()`);
    assert.equal(jsOffDemo.rootDisplay, 'none', 'Interactive demo root must be hidden when JS is disabled');
    assert.equal(jsOffDemo.hasWalkthrough, true, 'Static <noscript> walkthrough must be visible on /demo/ when JS is disabled');

    await cdp.navigate(`${baseUrl}/docs/`);
    const jsOffDocs = await cdp.eval(`({
      searchHidden: getComputedStyle(document.querySelector('[data-docs-search-root]')).display === 'none',
      tocLinks: document.querySelectorAll('.docs-toc-list a').length,
      tsCards: document.querySelectorAll('.ts-card').length,
    })`);
    assert.equal(jsOffDocs.searchHidden, true, 'JS-only docs search card must hide when JS is disabled');
    assert.ok(jsOffDocs.tocLinks >= 6, 'Category TOC navigation must remain usable without JS');
    assert.ok(jsOffDocs.tsCards >= 4, 'Troubleshooting cards must remain visible without JS');

    // 5. Offline standalone HTML file:// test across ALL 8 languages (no server, network offline!)
    const offlineEntries = getAllOfflineDocsEntries();
    console.log(`5. Verifying all ${offlineEntries.length} localized standalone offline HTML exports directly via file:// with network offline...`);
    await cdp.send('Emulation.setScriptExecutionDisabled', { value: false });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });
    for (const entry of offlineEntries) {
      const diskPath = join(buildDir, ...entry.route.replace(/^\/+/, '').split('/'));
      assert.equal(existsSync(diskPath), true, `Missing offline HTML on disk: ${entry.route}`);
      const offlineFileUrl = `file:///${diskPath.replace(/\\/g, '/')}`;
      await cdp.navigate(offlineFileUrl);
      const offlineCheck = await cdp.eval(`(() => {
        const navLinks = [...document.querySelectorAll('header nav a[href^="#"]')];
        const allAnchorsResolve = navLinks.length >= 4 && navLinks.every((a) => {
          const id = a.getAttribute('href').slice(1);
          return Boolean(document.getElementById(id));
        });
        const tsNav = document.querySelector('header nav a[href="#troubleshooting"]');
        if (tsNav) tsNav.click();
        return {
          lang: document.documentElement.lang,
          charset: document.characterSet,
          title: document.title,
          h1: document.querySelector('h1')?.textContent?.trim() || '',
          imgsLoaded: [...document.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth > 0),
          imgCount: document.querySelectorAll('img').length,
          tsCards: document.querySelectorAll('.ts-card').length,
          topicCards: document.querySelectorAll('.docs-topic-card').length,
          allAnchorsResolve,
          hashAfterClick: location.hash,
        };
      })()`);
      assert.equal(offlineCheck.lang, entry.htmlLang, `${entry.route}: expected html lang="${entry.htmlLang}", got "${offlineCheck.lang}"`);
      assert.equal(offlineCheck.charset.toLowerCase(), 'utf-8', `${entry.route}: expected UTF-8 charset`);
      assert.ok(offlineCheck.h1.length >= 8, `${entry.route}: missing localized h1`);
      assert.equal(offlineCheck.imgCount, 2, `${entry.route}: expected 2 embedded Atlas diagrams`);
      assert.equal(offlineCheck.imgsLoaded, true, `${entry.route}: embedded data-URI images must load via file://`);
      assert.ok(offlineCheck.tsCards >= 4, `${entry.route}: expected >= 4 troubleshooting cards`);
      assert.ok(offlineCheck.topicCards >= 3, `${entry.route}: expected >= 3 topic cards`);
      assert.equal(offlineCheck.allAnchorsResolve, true, `${entry.route}: all internal header nav anchors must resolve to existing IDs`);
      assert.equal(offlineCheck.hashAfterClick, '#troubleshooting', `${entry.route}: internal anchor click must jump to #troubleshooting`);
    }

    assert.deepEqual(consoleErrors, [], `Console errors encountered: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageExceptions, [], `Uncaught page exceptions: ${pageExceptions.join('; ')}`);
    assert.deepEqual(externalRequests, [], `Unexpected external requests: ${externalRequests.join('; ')}`);
    assert.deepEqual(failedRequests, [], `Failed local requests: ${failedRequests.join('; ')}`);

    console.log('All headless Chrome interactive /demo/, responsive, and JS-off checks passed (0 errors, 0 external requests).');
  } finally {
    cdp.close();
    chrome.kill();
    server?.kill();
    await sleep(350);
    try {
      rmSync(tempDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    } catch {
      // Best-effort Windows Chrome profile cleanup
    }
  }
}

main().catch((err) => {
  console.error(err.stack || err.message || err);
  process.exit(1);
});
