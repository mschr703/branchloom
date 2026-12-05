// Opt-in release acceptance. This must never run on a developer's Windows profile.
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickablePoint } from './installed-update-ui.mjs';
import { verifyUpdateTargetCheckout } from './installed-update-target.mjs';

const REPOSITORY = 'mschr703/branchloom';
const EVIDENCE = join(process.cwd(), 'update-acceptance-evidence');
const steps = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (message) => { throw new Error(message); };

function releasePair(oldVersion, newVersion) {
  const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
  const parse = (value) => {
    if (typeof value !== 'string' || !stable.test(value)) fail('Both update versions must be stable major.minor.patch values.');
    const parts = value.split('.').map(Number);
    if (!parts.every(Number.isSafeInteger)) fail('Update version exceeds the supported numeric range.');
    return parts;
  };
  const oldParts = parse(oldVersion);
  const newParts = parse(newVersion);
  const firstDifference = newParts.findIndex((part, index) => part !== oldParts[index]);
  if (firstDifference < 0 || newParts[firstDifference] < oldParts[firstDifference])
    fail('The target release must be newer than the installed release.');
  return { old: oldVersion, next: newVersion };
}

if (process.argv.includes('--help')) {
  process.stdout.write('Run only through the manual installed-update-acceptance workflow on a fresh GitHub-hosted Windows VM. Supply old_version and new_version as stable release inputs.\n');
  process.exit(0);
}
if (process.argv.includes('--check-version-inputs')) {
  const pair = releasePair(process.env.BRANCHLOOM_UPDATE_FROM, process.env.BRANCHLOOM_UPDATE_TO);
  process.stdout.write(`INSTALLED_UPDATE_VERSION_INPUTS_OK ${pair.old} -> ${pair.next}\n`);
  process.exit(0);
}
if (process.argv.includes('--check-target-checkout')) {
  const pair = releasePair(process.env.BRANCHLOOM_UPDATE_FROM, process.env.BRANCHLOOM_UPDATE_TO);
  const head = verifyUpdateTargetCheckout(process.cwd(), pair.next);
  process.stdout.write(`INSTALLED_UPDATE_TARGET_CHECKOUT_OK v${pair.next} ${head}\n`);
  process.exit(0);
}
if (process.argv.includes('--test-process-query')) {
  if (process.platform !== 'win32') fail('The process-query check requires Windows.');
  const present = matchingProcesses('powershell*', 'powershell', 'branchloom-acceptance-no-match-');
  if (!present.some((item) => item.name.toLowerCase() === 'powershell')) fail('The process query missed its own PowerShell process.');
  if (matchingProcesses('branchloom-acceptance-no-match-*', 'branchloom-acceptance-no-match', 'branchloom-acceptance-no-match-').length) {
    fail('The process query returned an unexpected match.');
  }
  process.stdout.write('INSTALLED_UPDATE_PROCESS_QUERY_OK\n');
  process.exit(0);
}
const { old: OLD, next: NEW } = releasePair(process.env.BRANCHLOOM_UPDATE_FROM, process.env.BRANCHLOOM_UPDATE_TO);
if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true'
  || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.env.GITHUB_REPOSITORY !== REPOSITORY
  || !process.env.APPDATA || !process.env.LOCALAPPDATA) {
  fail('Installed update acceptance requires the official fresh GitHub-hosted Windows runner.');
}
verifyUpdateTargetCheckout(process.cwd(), NEW);
const profile = join(process.env.APPDATA, 'jarvis-studio');
if (existsSync(profile)) fail('Runner already has a Branchloom user profile; refusing to touch it.');
mkdirSync(EVIDENCE, { recursive: true });
const record = (name, detail = {}) => {
  steps.push({ name, at: new Date().toISOString(), ...detail });
  writeFileSync(join(EVIDENCE, 'summary.json'), JSON.stringify({ expected: [OLD, NEW], steps }, null, 2));
  process.stdout.write(`[installed update] ${name}\n`);
};

function manifest(text, version) {
  const expectedName = `Branchloom-Setup-${version}.exe`;
  const foundVersion = text.match(/^version:\s*(\S+)\s*$/m)?.[1];
  const foundPath = text.match(/^path:\s*(\S+)\s*$/m)?.[1];
  const sha512 = text.match(/^sha512:\s*([A-Za-z0-9+/=]+)\s*$/m)?.[1];
  if (foundVersion !== version || foundPath !== expectedName || !sha512 || Buffer.from(sha512, 'base64').length !== 64) {
    fail(`Published ${version} update manifest does not name the expected installer and SHA-512.`);
  }
  return { name: expectedName, sha512 };
}

async function publicText(url, headers = {}) {
  const response = await fetch(url, { headers: { 'User-Agent': 'branchloom-installed-update-acceptance', ...headers }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) fail(`Public release request failed: HTTP ${response.status} for ${new URL(url).pathname}`);
  return response.text();
}

async function downloadVerified(url, destination, expectedSha512) {
  const response = await fetch(url, { headers: { 'User-Agent': 'branchloom-installed-update-acceptance' }, signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) fail(`Old installer download failed: HTTP ${response.status}`);
  const stream = createWriteStream(destination, { flags: 'wx' });
  const hash = createHash('sha512');
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 250 * 1024 * 1024) fail('Old installer exceeds the 250 MB acceptance limit.');
      hash.update(chunk);
      if (!stream.write(chunk)) await once(stream, 'drain');
    }
    stream.end();
    await once(stream, 'finish');
  } catch (error) { stream.destroy(); throw error; }
  if (hash.digest('base64') !== expectedSha512) fail('Old installer SHA-512 does not match its published update manifest.');
  record('verified old installer', { version: OLD, bytes: size });
}

function run(executable, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (data) => { stderr = (stderr + data.toString()).slice(-1600); });
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Timed out running ${executable}`)); }, timeoutMs);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${executable} exited ${code}: ${stderr}`));
    });
  });
}

function installedExe() {
  const programs = join(process.env.LOCALAPPDATA, 'Programs');
  if (!existsSync(programs)) fail('The per-user Programs directory was not created by NSIS.');
  const matches = readdirSync(programs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(programs, entry.name, 'Branchloom.exe'))
    .filter(existsSync);
  if (matches.length !== 1) fail(`Expected one installed Branchloom.exe below the per-user Programs directory; found ${matches.length}.`);
  return matches[0];
}
function installedVersion(exe) {
  const packagePath = join(exe, '..', 'resources', 'app', 'package.json');
  try { return JSON.parse(readFileSync(packagePath, 'utf8')).version; }
  catch { return null; }
}
async function waitForVersion(exe, version, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (installedVersion(exe) === version) return;
    await delay(1000);
  }
  fail(`Installed package did not become ${version} within ${timeoutMs / 1000} seconds.`);
}
async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  server.close();
  await once(server, 'close');
  return port;
}

async function connectPage(port, timeoutMs = 40_000) {
  const until = Date.now() + timeoutMs;
  let target;
  while (Date.now() < until) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
      const pages = await response.json();
      target = pages.find((page) => page.type === 'page' && page.webSocketDebuggerUrl);
      if (target) break;
    } catch { /* App has not started yet. */ }
    await delay(300);
  }
  if (!target) fail('Installed app did not expose its Electron renderer for acceptance.');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('CDP WebSocket did not open within 10 seconds.'));
    }, 10_000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', (error) => { clearTimeout(timer); reject(error); }, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    clearTimeout(waiter.timer);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  socket.addEventListener('close', () => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('CDP socket closed while a command was pending.'));
    }
    pending.clear();
  });
  const command = (method, params = {}) => {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) return reject(new Error(`CDP ${method} cannot run on a closed socket.`));
      const timer = setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`CDP ${method} timed out`));
      }, 12_000);
      pending.set(id, { resolve, reject, timer });
      try { socket.send(JSON.stringify({ id, method, params })); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  };
  const evaluate = async (expression) => {
    const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) fail(`Installed renderer evaluation failed: ${result.exceptionDetails.text}`);
    return result.result.value;
  };
  try {
    await command('Runtime.enable');
    await command('Page.enable');
  } catch (error) {
    socket.close();
    throw error;
  }
  return {
    evaluate,
    async click(text) {
      const locate = (selector, label = null) => evaluate(`(${clickablePoint.toString()})(document, ${JSON.stringify(selector)}, ${JSON.stringify(label)})`);
      const dispatch = async (point) => {
        await command('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
        await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      };
      let point = await locate('.release-update-notice .release-update-actions button', text);
      if (!point) {
        // Current releases keep the update notice inside the notification popover.
        // Older releases may still show it directly; in that case point exists above.
        const bell = await locate('.notification-trigger[aria-expanded="false"]');
        if (bell) await dispatch(bell);
        const until = Date.now() + 10_000;
        while (!point && Date.now() < until) {
          await delay(200);
          point = await locate('.release-update-notice .release-update-actions button', text);
        }
      }
      if (!point) fail(`The visible update button "${text}" did not appear after opening notifications.`);
      await dispatch(point);
    },
    async screenshot(name) {
      const result = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      const png = Buffer.from(result.data, 'base64');
      writeFileSync(join(EVIDENCE, name), png);
      return png.length;
    },
    connected() { return socket.readyState === WebSocket.OPEN; },
    close() { socket.close(); },
  };
}

async function launch(exe, timeoutMs = 40_000) {
  const port = await freePort();
  const child = spawn(exe, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], {
    windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let output = '';
  child.stderr.on('data', (data) => { output = (output + data.toString()).slice(-1000); });
  try { return { child, page: await connectPage(port, timeoutMs) }; }
  catch (error) {
    if (child.pid) await run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], 15_000).catch(() => undefined);
    throw new Error(`${error.message} ${output}`);
  }
}
async function stopApp(launchResult) {
  launchResult.page.close();
  if (launchResult.child.exitCode !== null) return;
  // Electron has renderer/GPU children. A root-only kill can leave the
  // single-instance owner alive and make the next launch silently hand off.
  await run('taskkill.exe', ['/PID', String(launchResult.child.pid), '/T', '/F'], 15_000).catch(() => undefined);
  await delay(1200);
}
async function state(page) {
  return page.evaluate('window.studio.releaseUpdateState()');
}
async function waitForState(page, predicate, timeoutMs, description) {
  const until = Date.now() + timeoutMs;
  let seen = null;
  while (Date.now() < until) {
    try {
      seen = await state(page);
      if (predicate(seen)) return seen;
    } catch { /* The app may be restarting. */ }
    await delay(400);
  }
  fail(`Timed out waiting for ${description}; last state ${JSON.stringify(seen)}`);
}
function cachedSetups() {
  const root = join(process.env.LOCALAPPDATA, 'branchloom-updater');
  if (!existsSync(root)) return [];
  const visit = (path, depth) => depth > 3 ? [] : readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    return entry.isDirectory() ? visit(child, depth + 1) : /Branchloom-Setup-.*\.exe$/i.test(entry.name) ? [entry.name] : [];
  });
  return visit(root, 0);
}

function matchingProcesses(pattern, exactName, prefix) {
  // The installed-update path runs only on the guarded runner. The explicit
  // CLI self-test performs this one read-only query on a local Windows host.
  // Query only the relevant names: a full process inventory can stall on a
  // busy Windows runner. No match is a normal state during app relaunch.
  if (!/^[A-Za-z0-9.*-]+$/.test(pattern)) fail('Invalid process query pattern.');
  const query = `$ErrorActionPreference = 'Stop'; Get-Process -Name '${pattern}' | Select-Object ProcessName,Id | ConvertTo-Json -Compress`;
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], {
    encoding: 'utf8', windowsHide: true, timeout: 30_000,
  }).trim();
  if (!output) return [];
  const parsed = JSON.parse(output);
  const name = exactName.toLowerCase();
  const startsWith = prefix.toLowerCase();
  return (Array.isArray(parsed) ? parsed : [parsed])
    .filter((item) => item.ProcessName.toLowerCase() === name || item.ProcessName.toLowerCase().startsWith(startsWith))
    .map((item) => ({ name: item.ProcessName, pid: item.Id }));
}

function branchloomProcesses() {
  return matchingProcesses('Branchloom*', 'Branchloom', 'Branchloom-Setup-');
}

async function waitForUpdaterInstaller() {
  const deadline = Date.now() + 90_000;
  let quietSince = 0;
  while (Date.now() < deadline) {
    const installers = branchloomProcesses().filter((item) => item.name.startsWith('Branchloom-Setup-'));
    if (installers.length) quietSince = 0;
    else if (!quietSince) quietSince = Date.now();
    else if (Date.now() - quietSince >= 3000) return;
    await delay(1000);
  }
  fail(`Updater installer did not finish: ${JSON.stringify(branchloomProcesses())}`);
}

async function stopAutoLaunchedApps() {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await run('taskkill.exe', ['/IM', 'Branchloom.exe', '/T', '/F'], 15_000).catch(() => undefined);
    await delay(1500);
    const apps = branchloomProcesses().filter((item) => item.name === 'Branchloom');
    if (!apps.length) {
      await delay(1500);
      if (!branchloomProcesses().some((item) => item.name === 'Branchloom')) return;
    }
  }
  fail(`Auto-launched Branchloom process kept the single-instance lock: ${JSON.stringify(branchloomProcesses())}`);
}

let currentApp = null;
try {
  const api = JSON.parse(await publicText(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, {
    Accept: 'application/vnd.github+json',
  }));
  if (api.tag_name !== `v${NEW}`) fail(`Latest public release is ${api.tag_name ?? 'unknown'}; expected v${NEW}. Run only after v${NEW} is published and while it is latest.`);
  const releaseRoot = `https://github.com/${REPOSITORY}/releases/download`;
  const oldManifest = manifest(await publicText(`${releaseRoot}/v${OLD}/latest.yml`), OLD);
  manifest(await publicText(`${releaseRoot}/v${NEW}/latest.yml`), NEW);
  record('published release preflight', { old: OLD, next: NEW });

  const root = join(tmpdir(), `branchloom-installed-update-${process.pid}`);
  mkdirSync(root, { recursive: true });
  const oldSetup = join(root, oldManifest.name);
  await downloadVerified(`${releaseRoot}/v${OLD}/${oldManifest.name}`, oldSetup, oldManifest.sha512);
  await run(oldSetup, ['/S'], 180_000);
  const exe = installedExe();
  await waitForVersion(exe, OLD, 30_000);
  record('installed old version', { version: OLD });

  // NSIS may auto-run the old app after silent installation. This runner is a
  // fresh, dedicated VM; closing that instance lets us attach CDP to our own.
  await run('taskkill.exe', ['/IM', 'Branchloom.exe', '/T', '/F'], 15_000).catch(() => undefined);
  currentApp = await launch(exe);
  const oldState = await waitForState(currentApp.page, (value) => value.currentVersion === OLD, 30_000, `${OLD} startup`);
  if (oldState.phase === 'unsupported') fail(`The installed ${OLD} app has no update feed.`);
  const projectPath = join(root, 'synthetic-project');
  mkdirSync(projectPath);
  writeFileSync(join(projectPath, 'README.md'), '# Synthetic installed update acceptance\n');
  execFileSync('git', ['init', '-q'], { cwd: projectPath, windowsHide: true });
  execFileSync('git', ['-c', 'user.name=Synthetic QA', '-c', 'user.email=qa@example.invalid', 'add', '.'], { cwd: projectPath, windowsHide: true });
  execFileSync('git', ['-c', 'user.name=Synthetic QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Synthetic acceptance project'], { cwd: projectPath, windowsHide: true });
  const saved = await currentApp.page.evaluate(`(async () => { const project = await window.studio.createProject({ name: 'Synthetic update acceptance', path: ${JSON.stringify(projectPath)} }); const snapshot = await window.studio.snapshot(project.id); const card = await window.studio.createCard({ projectId: project.id, columnId: snapshot.columns[0].id, title: 'Synthetic card survives update' }); return { projectId: project.id, cardId: card.id }; })()`);
  record('saved synthetic card through installed IPC');

  await waitForState(currentApp.page, (value) => value.phase === 'available' && value.availableVersion === NEW, 150_000, `${NEW} update notice`);
  await currentApp.page.screenshot(`available-${OLD}.png`);
  const beforeLater = cachedSetups();
  await currentApp.page.click('Später');
  await waitForState(currentApp.page, (value) => value.phase === 'current' && value.currentVersion === OLD, 10_000, 'Later dismissal');
  await delay(1500);
  if (installedVersion(exe) !== OLD || cachedSetups().length > beforeLater.length) fail('Later downloaded or installed an update.');
  record('Later stayed passive', { version: OLD });

  await stopApp(currentApp);
  currentApp = null;
  currentApp = await launch(exe);
  await waitForState(currentApp.page, (value) => value.phase === 'available' && value.availableVersion === NEW, 150_000, 'notice after restart');
  await currentApp.page.screenshot('available-after-restart.png');
  record('notice returned after restart');

  const [oldMajor, oldMinor, oldPatch] = OLD.split('.').map(Number);
  const verifyPersistentDock = oldMajor > 0 || oldMinor > 1 || (oldMinor === 1 && oldPatch >= 16);
  const heldTerminalId = verifyPersistentDock
    ? await currentApp.page.evaluate(`(async () => (await window.studio.startCommandTerminal({ projectId: ${JSON.stringify(saved.projectId)}, shell: 'cmd' })).id)()`)
    : null;
  await currentApp.page.click('Aktualisieren');
  const seen = new Set();
  if (heldTerminalId) {
    let blocked = null;
    const blockedUntil = Date.now() + 600_000;
    while (Date.now() < blockedUntil && !blocked) {
      const next = await state(currentApp.page);
      seen.add(next.phase);
      if (next.phase === 'error') fail(`Update stopped in error: ${next.message}`);
      if (next.phase === 'blocked') blocked = next;
      else await delay(400);
    }
    if (!blocked) fail('Downloaded update did not reach the blocked terminal boundary.');
    if (blocked.availableVersion !== NEW) fail('Blocked update lost its target version.');
    const visibleUntil = Date.now() + 15_000;
    let dock = null;
    while (Date.now() < visibleUntil && !dock) {
      dock = await currentApp.page.evaluate(`(() => {
        const notice = document.querySelector('.release-update-floating');
        const progress = notice?.querySelector('progress');
        const install = [...(notice?.querySelectorAll('button') ?? [])].find((button) => button.textContent === 'Jetzt installieren');
        if (!notice || !progress || !install) return null;
        const bounds = notice.getBoundingClientRect();
        return bounds.width > 0 && bounds.height > 0 && bounds.left < innerWidth && bounds.top < innerHeight
          ? { percent: progress.value, version: notice.textContent.includes(${JSON.stringify(NEW)}) } : null;
      })()`);
      if (!dock) await delay(200);
    }
    if (!dock || dock.percent !== 100 || !dock.version) fail(`Installed update dock did not show a ready verified package: ${JSON.stringify(dock)}`);
    const screenshotBytes = await currentApp.page.screenshot(`download-ready-${OLD}-to-${NEW}.png`);
    if (screenshotBytes < 10_000) fail('Update dock screenshot appears blank.');
    record('persistent update dock and blocked install verified', { screenshotBytes, percent: dock.percent });
    await currentApp.page.evaluate(`window.studio.stopCommandTerminal(${JSON.stringify(heldTerminalId)})`);
    await currentApp.page.click('Jetzt installieren');
  }
  const deadline = Date.now() + 600_000;
  while (Date.now() < deadline && installedVersion(exe) !== NEW) {
    try {
      const update = await state(currentApp.page);
      seen.add(update.phase);
      if (update.phase === 'blocked' || update.phase === 'error') fail(`Update stopped in ${update.phase}: ${update.message}`);
    } catch (error) {
      if (String(error.message).startsWith('Update stopped')) throw error;
      // The old renderer disconnects during quitAndInstall.
    }
    await delay(500);
  }
  await waitForVersion(exe, NEW, 30_000);
  if (!seen.has('downloading') && !seen.has('installing') && !seen.has('blocked')) fail('No download or install phase was observed after the UI click.');
  record('update installed from UI click', { version: NEW, observedPhases: [...seen] });

  await stopApp(currentApp);
  currentApp = null;
  record('post-install process inventory', { processes: branchloomProcesses() });
  await waitForUpdaterInstaller();
  for (let attempt = 1; attempt <= 3 && !currentApp; attempt++) {
    await stopAutoLaunchedApps();
    record('updated app launch attempt', { attempt, processes: branchloomProcesses() });
    try { currentApp = await launch(exe, 15_000); }
    catch (error) {
      record('updated app launch retry', { attempt, error: error instanceof Error ? error.message : String(error), processes: branchloomProcesses() });
      if (attempt === 3) throw error;
    }
  }
  const newState = await waitForState(currentApp.page, (value) => value.currentVersion === NEW, 30_000, 'updated app startup');
  if (newState.phase === 'unsupported') fail('Updated installed app lost its update feed.');
  const stillSaved = await currentApp.page.evaluate(`(async () => { const snapshot = await window.studio.snapshot(${JSON.stringify(saved.projectId)}); return snapshot.cards.some((card) => card.id === ${JSON.stringify(saved.cardId)} && card.title === 'Synthetic card survives update'); })()`);
  if (!stillSaved) fail('Synthetic card did not survive the installed update.');
  const visibleUntil = Date.now() + 30_000;
  let visible = false;
  while (Date.now() < visibleUntil && !visible) {
    visible = await currentApp.page.evaluate(`(() => {
      const shell = document.querySelector('.app-shell');
      const card = document.getElementById('board-card-' + ${JSON.stringify(saved.cardId)});
      if (!shell || !card || !document.body?.innerText?.includes('Branchloom')) return false;
      const rect = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0
        && rect.left < innerWidth && rect.top < innerHeight
        && style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    })()`);
    if (!visible) await delay(300);
  }
  if (!visible) fail('Updated app did not visibly render the saved synthetic card.');
  await currentApp.page.evaluate('new Promise((resolve) => { const timer = setTimeout(resolve, 800); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); })); })');
  await delay(400);
  const screenshotBytes = await currentApp.page.screenshot(`updated-${NEW}.png`);
  if (screenshotBytes < 10_000) fail(`Updated app screenshot appears blank (${screenshotBytes} bytes).`);
  record('updated app and synthetic card verified', { version: NEW, screenshotBytes });
  process.stdout.write(`INSTALLED_UPDATE_${OLD.replaceAll('.', '')}_TO_${NEW.replaceAll('.', '')}_OK\n`);
} catch (error) {
  record('failed', { error: error instanceof Error ? error.message : String(error) });
  if (currentApp?.page.connected()) {
    await Promise.race([
      currentApp.page.screenshot('failed.png').catch(() => undefined),
      delay(5000),
    ]);
  }
  throw error;
} finally {
  if (currentApp) await stopApp(currentApp).catch(() => undefined);
}
