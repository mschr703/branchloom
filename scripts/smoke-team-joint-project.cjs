'use strict';
// From the app directory after npm run build:main, run node scripts/smoke-team-joint-project.cjs.
// Uses disposable Electron storage and in-memory pages. No team account or project checkout is needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, dirname, basename } = require('node:path');
const { tmpdir } = require('node:os');

if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const parent = fs.realpathSync.native(tmpdir());
  const root = fs.mkdtempSync(join(parent, 'branchloom-joint-web-'));
  try {
    const env = { ...process.env, JOINT_WEB_TEST_ROOT: root };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = spawnSync(require('electron'), [__filename, '--user-data-dir=' + root,
      '--disable-background-networking', '--no-proxy-server'], { env, windowsHide: true, stdio: 'inherit', timeout: 60_000 });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    const target = fs.realpathSync.native(root);
    assert.ok(target === root && dirname(target) === parent && /^branchloom-joint-web-[a-zA-Z0-9]{6}$/.test(basename(target)));
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 10 });
  }
} else {
  const { app, BrowserWindow, nativeImage } = require('electron');
  const { createServer } = require('node:http');
  const { captureJointPage } = require('../dist-main/main/team-joint-project-capture.js');
  const { inspectJointCheck } = require('../dist-main/main/team-joint-checks.js');
  const root = process.env.JOINT_WEB_TEST_ROOT;
  assert.ok(root && dirname(root) === fs.realpathSync.native(tmpdir()) && /^branchloom-joint-web-[a-zA-Z0-9]{6}$/.test(basename(root)));
  app.setPath('userData', root);
  app.setPath('sessionData', root);
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => {});
  const sessions = new Set();
  app.on('browser-window-created', (_event, window) => {
    const { session } = window.webContents;
    assert.equal(window.isVisible(), false);
    assert.equal(session.isPersistent(), false);
    assert.equal(session.getPreloadScripts().length, 0);
    assert.ok(!sessions.has(session));
    sessions.add(session);
  });
  let requests = 0;
  const sentinel = createServer((_request, reply) => { requests++; reply.writeHead(404).end(); });
  app.whenReady().then(async () => {
    await new Promise(resolve => sentinel.listen(0, '127.0.0.1', resolve));
    const other = 'http://127.0.0.1:' + sentinel.address().port;
    const html = text => ({ mime: 'text/html; charset=utf-8', bytes: Buffer.from(text) });
    const files = new Map([
      ['index.html', html('<!doctype html><link rel="stylesheet" href="/local.css"><body>' +
        '<a href="pages/item%20one.html">Item</a><a href="' + other + '/out">External</a>' +
        '<a style="visibility:hidden" href="app.html">Hidden</a><a style="pointer-events:none" href="app.html">Disabled</a>' +
        '<div style="opacity:0"><a href="app.html">Invisible</a></div><a download href="app.html">Download</a>' +
        '<a href="absent.html">Absent</a><img src="' + other + '/outside.png">' +
        '<iframe src="' + other + '/frame"></iframe><script>document.body.innerText="Changed"</script>')],
      ['local.css', { mime: 'text/css; charset=utf-8', bytes: Buffer.from('body { background:#ccc; min-height:1300px }') }],
      ['pages/item one.html', html('<!doctype html><a href="/">Home</a>')],
      ['app.html', html('<!doctype html><div id="root"></div><script src="/app.js"></script>')],
    ]);
    const desktop = await captureJointPage(files, 'index.html', 'desktop', false);
    assert.equal(desktop.kind, 'image');
    assert.equal(desktop.incomplete, true);
    assert.equal(desktop.linkCheck, undefined);
    assert.deepEqual(desktop.links.map(link => link.page), ['pages/item one.html']);
    const image = nativeImage.createFromDataURL(desktop.image);
    assert.equal(image.getSize().width, 1280);
    assert.ok(image.getSize().height >= 1300);
    assert.deepEqual([...image.toBitmap().subarray(0, 3)], [204, 204, 204]);
    const mobile = await captureJointPage(files, desktop.links[0].page, 'mobile', false);
    assert.equal(mobile.kind, 'image');
    assert.equal(nativeImage.createFromDataURL(mobile.image).getSize().width, 390);
    assert.deepEqual(mobile.links.map(link => link.page), ['index.html']);
    const shell = await captureJointPage(files, 'app.html', 'desktop', false);
    assert.equal(shell.kind, 'script-shell');
    const navigation = html('<!doctype html><body>' +
      '<a href="pages/item%20one.html"><span>Item</span></a>' +
      '<a href="retired.html">Earlier page</a><a href="./retired.html">Again</a>' +
      '<a href="pages/item%20one.html?x=1">Query</a><a href="retired.html#section">Fragment</a>' +
      '<a href="' + other + '/other.html">External</a><a download href="save.html">Download</a>' +
      '<a href="dynamic.html" data-route="redirect">Interactive</a><a href="hidden.html" hidden>Hidden</a>' +
      '<a href="empty.html"><img width="30" height="20"></a><a href="nothing.html"><svg width="8" height="8"></svg></a>' +
      '<a href="disabled.html" aria-disabled="true">Disabled</a><a href="blur.html" style="filter:opacity(0)">Blur</a>' +
      '<div style="opacity:0"><a href="transparent.html">Hidden</a></div>' +
      '<a style="color:transparent" href="clear.html">Hidden</a>' +
      '<div style="height:0;overflow:hidden"><a href="closed.html">Closed</a></div>');
    const current = new Map([['index.html', navigation], ['pages/item one.html', files.get('pages/item one.html')]]);
    const base = new Map([...current, ['retired.html', html('<p>Before</p>')]]);
    const before = await captureJointPage(base, 'index.html', 'desktop', false);
    const after = await captureJointPage(current, 'index.html', 'desktop', false);
    assert.deepEqual(before.linkCheck, { present: ['pages/item one.html', 'retired.html'], missing: [], limited: false });
    assert.deepEqual(after.linkCheck, { present: ['pages/item one.html'], missing: ['retired.html'], limited: false });
    assert.deepEqual(after.links.map(link => link.page), ['pages/item one.html']);
    const partial = await captureJointPage(current, 'index.html', 'mobile', true);
    assert.equal(partial.linkCheck, undefined);
    assert.deepEqual(partial.links.map(link => link.page), ['pages/item one.html']);
    current.set('index.html', html('<body style="height:3000px"><a href="missing.html">Missing</a>'));
    const clipped = await captureJointPage(current, 'index.html', 'desktop', false);
    assert.equal(clipped.clipped, true);
    assert.equal(clipped.linkCheck, undefined);
    current.set('index.html', html('<base href="other/"><a href="pages/item%20one.html">Item</a>'));
    const ambiguous = await captureJointPage(current, 'index.html', 'desktop', false);
    assert.equal(ambiguous.incomplete, true);
    assert.equal(ambiguous.linkCheck, undefined);
    assert.deepEqual(ambiguous.links, []);
    // A real, isolated Chromium layout catches the navigation regression on the smaller viewport.
    const pages = ['login.html', 'menu.html'];
    const site = new Map([
      [pages[0], html('<!doctype html><style>@media(max-width:500px){a{display:none}}</style><a href="menu.html">Menu</a>')],
      [pages[1], html('<!doctype html><h1>Menu</h1>')],
    ]);
    const result = await inspectJointCheck({ action: 'route', pages, confirmed: true }, pages,
      (path, viewport) => captureJointPage(site, path, viewport, false));
    assert.deepEqual(result, { source: 'route', pages, desktop: ['visible', 'visible'], mobile: ['missing-link', 'skipped'] });
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    assert.equal(sessions.size, 11);
    assert.equal(requests, 0);
    console.log('TEAM_JOINT_PROJECT_OK');
    sentinel.close();
    app.exit(0);
  }).catch(error => { console.error(error); sentinel.close(); app.exit(1); });
}
