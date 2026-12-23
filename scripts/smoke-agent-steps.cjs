'use strict';
// Real Electron, a synthetic local page and no window on the screen. Needs the main process build.
const { app } = require('electron');
const { strict: assert } = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { AgentBrowserLive } = require('../dist-main/main/agent-browser-live.js');
const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'branchloom-steps-test-'));
for (const name of ['appData', 'userData', 'sessionData', 'temp', 'crashDumps', 'logs']) { const local = path.join(work, name); fs.mkdirSync(local, { recursive: true }); app.setPath(name, local); }
app.disableHardwareAcceleration();
for (const flag of ['disable-background-networking', 'disable-component-update', 'disable-sync', 'disable-domain-reliability', 'disable-breakpad', 'no-first-run']) app.commandLine.appendSwitch(flag);
app.on('window-all-closed', () => {});
const timeout = setTimeout(() => { console.error('TIMEOUT'); app.exit(1); }, 45_000);
let shown = false;
app.on('browser-window-created', (_event, window) => window.on('show', () => { shown = true; window.hide(); }));

const html = body => `<!doctype html><meta charset="utf-8"><title>Laden</title><body style="font:16px sans-serif">${body}`;
const shop = other => html(`<h1>Laden</h1><p id="out">bereit</p><p id="seen"></p>
  <button id="buy">Kaufen</button><button disabled>Aus</button><a href="/account">Konto</a><a href="${other}/">Fremd</a><a href="/account" target="_blank">Neues Fenster</a>
  <label>Name <input id="name" value="alt"></label><label>Passwort <input type="password" id="secret" value="streng-geheim"></label><input type="file" aria-label="Datei"><label>Größe <select id="size"><option value="s">Klein</option><option value="l">Groß</option></select></label><label><input type="checkbox" id="gift">Geschenk</label><textarea aria-label="Notiz"></textarea>
  <div style="position:relative"><button id="under">Verdeckt</button><div style="position:absolute;inset:0;background:#eee"></div></div><button id="ask">Frage</button><div style="height:3000px"></div><button id="far">Ganz unten</button>
  <script>
    const out = document.getElementById('out'), say = text => { out.textContent = text; };
    document.getElementById('buy').onclick = event => fetch('/buy', { method: 'POST' }).then(answer => say('gekauft ' + answer.status + ' echt ' + event.isTrusted)).catch(() => say('gesperrt'));
    document.getElementById('name').addEventListener('input', event => say('Name ' + event.target.value));
    document.getElementById('size').addEventListener('change', event => say('Größe ' + event.target.value));
    document.getElementById('gift').addEventListener('change', event => say('Geschenk ' + event.target.checked));
    document.getElementById('far').onclick = () => say('unten');
    document.getElementById('ask').onclick = () => { say('Antwort ' + confirm('Wirklich?')); };
    document.getElementById('seen').textContent = 'Besuche ' + (document.cookie.match(/n=(\\d+)/)?.[1] ?? 0);
    fetch('${other}/api').then(() => say('fremd geladen')).catch(() => {});
    globalThis.__branchloomAgentSteps = { state: 'x', elements: [] };
  </script>`);

async function main() {
  const requests = [], foreign = [];
  const serve = handler => new Promise(done => { const server = http.createServer(handler); server.listen(0, '127.0.0.1', () => done({ server, origin: `http://127.0.0.1:${server.address().port}` })); });
  const second = await serve((request, response) => { foreign.push(request.method + ' ' + request.url); response.writeHead(200, { 'content-type': 'text/html', 'access-control-allow-origin': '*' }); response.end(html('Andere Karte')); });
  const first = await serve((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    if (request.url === '/out') { response.writeHead(302, { location: second.origin }); response.end(); return; }
    const visits = Number(/n=(\d+)/.exec(request.headers.cookie ?? '')?.[1] ?? 0) + 1;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...(request.url === '/' && { 'set-cookie': `n=${visits}` }) });
    response.end(request.url === '/' ? shop(second.origin) : html(`<h1>Seite ${request.url}</h1>`));
  });
  const live = new AgentBrowserLive(), none = { navigate: false, reload: false, click: false, type: false, targets: [] };
  let permitted = true;
  const run = (step, rights = {}, more = {}) => live.run({ sessionId: 'run', origin: first.origin, rights: { ...none, ...rights }, foreign: () => false, ...more }, step, () => permitted);
  const number = (page, name) => { const found = page.elements.find(element => element.name === name); assert(found, `${name} fehlt: ${JSON.stringify(page.elements)}`); return found.n; };
  const on = (page, name, rest = {}) => ({ action: 'click', state: page.state, element: number(page, name), ...rest });
  const fails = async (work, pattern) => { await assert.rejects(work, error => { assert.match(error.message, pattern); return true; }); };

  await fails(run({ action: 'reload' }, { reload: true }), /No page is open/);
  let { page } = await run({ action: 'open', path: '/' });
  assert.equal(page.title, 'Laden'); assert.match(page.text, /Besuche 1/);
  assert(!page.elements.some(element => element.name === 'Aus'));
  assert.deepEqual(page.elements.find(element => element.name === 'Passwort'), { n: number(page, 'Passwort'), kind: 'password', name: 'Passwort', locked: 'password' });
  assert.equal(page.elements.find(element => element.name === 'Datei').locked, 'file');
  assert(!JSON.stringify(page).includes('streng-geheim'));
  assert(page.blocked.some(what => what.startsWith(`GET ${second.origin}`)), JSON.stringify(page.blocked)); assert.equal(foreign.length, 0);

  const click = { click: true }, type = { type: true };
  let done = await run(on(page, 'Kaufen'), click); page = done.page;
  assert.equal(done.name, 'Kaufen'); assert.match(page.text, /gekauft 200 echt true/); assert(requests.includes('POST /buy'));
  await fails(run({ action: 'click', state: '000000000000', element: 0 }, click), /has changed/);
  await fails(run(on(page, 'Verdeckt'), click), /covers/);
  page = (await run({ action: 'open', path: '/' })).page;
  page = (await run(on(page, 'Ganz unten'), click)).page; assert.match(page.text, /unten/);
  page = (await run(on(page, 'Geschenk'), click)).page; assert.match(page.text, /Geschenk true/); assert.equal(page.elements.find(element => element.name === 'Geschenk').checked, true);
  page = (await run(on(page, 'Frage'), click)).page; assert.match(page.text, /Antwort false/);

  const before = requests.length;
  page = (await run(on(page, 'Konto'), click)).page;
  assert.equal(new URL(page.url).pathname, '/'); assert(page.blocked.some(what => what === `page ${first.origin}/account`), JSON.stringify(page.blocked)); assert.equal(requests.length, before);
  page = (await run(on(page, 'Neues Fenster'), click)).page; assert(page.blocked.some(what => what.startsWith('new window'))); assert.equal(requests.length, before);
  page = (await run(on(page, 'Fremd'), { click: true, navigate: true })).page; assert.equal(new URL(page.url).origin, first.origin); assert.equal(foreign.length, 0);

  const put = (name, text) => ({ ...on(page, name), action: 'type', text });
  page = (await run(put('Name', 'Neu "<b>" \\ ${1}'), type)).page; assert.match(page.text, /Name Neu "<b>" \\ \$\{1\}/);
  page = (await run(put('Größe', 'Groß'), type)).page; assert.match(page.text, /Größe l/); assert.equal(page.elements.find(element => element.name === 'Größe').value, 'Groß');
  page = (await run(put('Notiz', 'Zeile 1\nZeile 2'), type)).page; assert.equal(page.elements.find(element => element.name === 'Notiz').value, 'Zeile 1 Zeile 2');
  page = (await run(put('Name', ''), type)).page; assert.equal(page.elements.find(element => element.name === 'Name').value, '');
  for (const name of ['Passwort', 'Datei']) { await fails(run(put(name, 'x'), type), /stay with the user/); await fails(run(on(page, name), click), /stay with the user/); }
  await fails(run(put('Größe', 'Riesig'), type), /does not take/);

  page = (await run({ action: 'reload' }, { reload: true })).page; assert.match(page.text, /Besuche 2/);
  page = (await run({ action: 'navigate', path: '/account' }, { navigate: true })).page; assert.match(page.text, /Seite \/account/);
  await fails(run({ action: 'navigate', path: '/out' }, { navigate: true }), /ERR_|abort/i); assert.equal(foreign.length, 0);
  page = (await run({ action: 'open', path: '/' })).page; assert.match(page.text, /Besuche 1/);
  page = (await run({ action: 'open', path: '/' }, { targets: [second.origin] })).page; assert.match(page.text, /fremd geladen/); assert.deepEqual(foreign, ['GET /api']);
  page = (await run({ action: 'open', path: '/' }, { targets: [second.origin] }, { foreign: port => second.origin.endsWith(`:${port}`) })).page; assert.equal(foreign.length, 1);

  permitted = false; const quiet = requests.length; await fails(run(on(page, 'Kaufen'), click), /permission/); assert.equal(requests.length, quiet);
  permitted = true; live.close('run'); await fails(run(on(page, 'Kaufen'), click), /No page is open/);
  assert.equal(shown, false);
  live.close(); first.server.close(); second.server.close();
  console.log('PASS agent browser steps in real Electron');
}
app.whenReady().then(main).then(() => { clearTimeout(timeout); app.exit(0); }, error => { console.error(error); app.exit(1); });
