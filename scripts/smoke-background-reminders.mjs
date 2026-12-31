// Proves team reminders after Branchloom was closed, with synthetic data and a disposable profile.
// Windows: the real Task Scheduler starts every check and Windows confirms every notification.
// This script itself also runs as a task there. Some apps give the programs they start a private copy of AppData and
// the registry. From such a terminal, neither the notifications nor the cleanup could be judged.
// The result appears here and in out/reminder-check.txt.
// --simulate <file>: this script starts the checks itself. <file> receives one JSON line per notification
// from a stand-in for the notification service. A simulation proves nothing about Windows.
// Ctrl+C stops the check and cleans up.
// --cleanup: only removes what an interrupted run left in Windows. Close an open test window first.
// The check needs no administrator rights and never writes to the task of an installed Branchloom.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const option = (name) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null;
const simulate = option('--simulate');
/** Set when the Task Scheduler runs this script. */
const report = option('--report');
if (!simulate && process.platform !== 'win32') throw new Error('Without --simulate this check needs Windows.');

const APP_ID = 'de.mschr.branchloom.reminder-test';
const TASK = `Branchloom Reminder Test - ${process.env.USERNAME ?? ''}`;
const RUNNER = `Branchloom Reminder Test Runner - ${process.env.USERNAME ?? ''}`;
const INSTALLED_TASK = `Branchloom Reminders - ${process.env.USERNAME ?? ''}`;
const TEMPORARY = 'branchloom-reminder-smoke-';
// Only this test uses these entries of the current user. Windows and Electron create them for its notifications.
const REGISTRY = ['HKCU\\Software\\Classes\\CLSID\\{A7F5EB48-8190-43E9-AC13-8A177CE42FCF}',
  `HKCU\\Software\\Classes\\AppUserModelId\\${APP_ID}`,
  `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\${APP_ID}`];
const startMenu = join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
const shortcut = join(startMenu, 'Branchloom Reminder Test.lnk');
const children = new Set();
const delay = (ms) => new Promise((done) => setTimeout(done, ms));

const system = (program, ...args) => spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', program), args,
  { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
function powershell(script) {
  const result = system(join('WindowsPowerShell', 'v1.0', 'powershell.exe'), '-NoProfile', '-NonInteractive', '-Command',
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`);
  if (result.status !== 0) throw new Error(`PowerShell failed: ${result.stderr}`);
  return result.stdout;
}
const history = `[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime];
  $history = [Windows.UI.Notifications.ToastNotificationManager]::History;`;
const taskExists = () => system('schtasks.exe', '/Query', '/TN', TASK).status === 0;
/** What the installed app starts. Its times are left out, because that app may change them itself. */
const installedTask = () => /<Exec>[^]*<\/Exec>/.exec(system('schtasks.exe', '/Query', '/TN', INSTALLED_TASK, '/XML').stdout ?? '')?.[0] ?? null;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Works without waiting for anything, so that it also runs after Ctrl+C. Returns what is still there. */
function cleanUp() {
  for (const child of children) child.kill();
  if (simulate) return [];
  system('schtasks.exe', '/End', '/TN', TASK);
  // A registration that was already on its way can arrive after the first removal.
  for (let attempt = 0; attempt < 5; attempt++) {
    pause(1_000);
    if (!taskExists() && attempt) break;
    system('schtasks.exe', '/Delete', '/TN', TASK, '/F');
  }
  try { powershell(`${history} $history.Clear('${APP_ID}')`); } catch { /* Nothing was shown. */ }
  for (const key of REGISTRY) system('reg.exe', 'delete', key, '/f');
  rmSync(shortcut, { force: true });
  return [...taskExists() ? [`task "${TASK}"`] : [], ...REGISTRY.filter((key) => system('reg.exe', 'query', key).status === 0),
    ...existsSync(shortcut) ? [shortcut] : []];
}
function reportCleanUp(left) {
  if (simulate) return true;
  process.stdout.write(left.length ? `CLEANUP_INCOMPLETE ${left.join(', ')}\n` : 'CLEANUP_OK task, registry entries and start menu entry of this test are gone\n');
  return !left.length;
}

/** Runs this script once in the real session of this person, without extra rights and without any start time. */
function startRunner(file) {
  const text = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const sid = /"(S-1-[0-9-]+)"/.exec(system('whoami.exe', '/user', '/fo', 'csv', '/nh').stdout ?? '')?.[1];
  const script = fileURLToPath(import.meta.url);
  const args = [`"${script}"`, '--report', `"${file}"`, ...process.argv.includes('--cleanup') ? ['--cleanup'] : []].join(' ');
  writeFileSync(`${file}.xml`, Buffer.from(`\ufeff<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Runs the Branchloom reminder test once. It removes itself.</Description></RegistrationInfo>
  <Triggers />
  <Principals><Principal id="Author">${sid ? `<UserId>${sid}</UserId>` : ''}<LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>Queue</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <ExecutionTimeLimit>PT20M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author"><Exec><Command>${text(process.execPath)}</Command><Arguments>${text(args)}</Arguments><WorkingDirectory>${text(resolve(dirname(script), '..'))}</WorkingDirectory></Exec></Actions>
</Task>
`, 'utf16le'));
  try {
    for (const call of [['/Create', '/TN', RUNNER, '/XML', `${file}.xml`, '/F'], ['/Run', '/TN', RUNNER]]) {
      const { status, stderr } = system('schtasks.exe', ...call);
      if (status !== 0) throw new Error(`Windows did not accept the test task: ${stderr}`);
    }
  } finally { rmSync(`${file}.xml`, { force: true }); }
}
async function followRunner(file) {
  const started = Date.now();
  for (let shown = 0; ; await delay(500)) {
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    process.stdout.write(text.slice(shown));
    shown = text.length;
    const exit = /^EXIT (\d+)$/m.exec(text);
    if (exit) return Number(exit[1]);
    if (!text && Date.now() - started > 60_000) throw new Error('Windows did not start the test task.');
    if (Date.now() - started > 21 * 60_000) throw new Error('The test task ended without a result. Run this script with --cleanup.');
  }
}
if (!simulate && !report) {
  const file = resolve('out', 'reminder-check.txt');
  const stop = `${file}.stop`;
  mkdirSync(dirname(file), { recursive: true });
  system('schtasks.exe', '/End', '/TN', RUNNER);
  for (const old of [file, stop]) rmSync(old, { force: true });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => writeFileSync(stop, ''));
  let code = 1;
  try {
    startRunner(file);
    code = await followRunner(file);
  } catch (error) { process.stderr.write(`${error.message}\n`); }
  system('schtasks.exe', '/Delete', '/TN', RUNNER, '/F');
  if (system('schtasks.exe', '/Query', '/TN', RUNNER).status === 0) {
    code = 1;
    process.stdout.write(`CLEANUP_INCOMPLETE task "${RUNNER}"\n`);
  }
  rmSync(stop, { force: true });
  process.exit(code);
}
if (report) {
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    stream.write = (text, ...rest) => { appendFileSync(report, text); return write(text, ...rest); };
  }
  process.stdout.write('Started by the Task Scheduler in the normal Windows session.\n');
  process.once('exit', (code) => {
    // Also when nobody watches any more, nothing of this test stays behind.
    system('schtasks.exe', '/Delete', '/TN', RUNNER, '/F');
    appendFileSync(report, `EXIT ${code}\n`);
  });
  setInterval(() => { if (existsSync(`${report}.stop`)) process.emit('SIGINT', 'SIGINT'); }, 500).unref();
}

if (process.argv.includes('--cleanup')) {
  const done = reportCleanUp(cleanUp());
  for (const name of readdirSync(tmpdir()).filter((item) => item.startsWith(TEMPORARY)))
    rmSync(join(tmpdir(), name), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  process.exit(done ? 0 : 1);
}
for (const event of ['SIGINT', 'SIGTERM', 'SIGHUP', 'uncaughtException', 'unhandledRejection']) process.once(event, (reason) => {
  process.stderr.write(`BACKGROUND_REMINDERS_INTERRUPTED ${reason?.stack ?? reason}\n`);
  reportCleanUp(cleanUp());
  // This process still holds the synthetic database, so Windows cannot delete the folder yet.
  if (!simulate) process.stdout.write('The next run with --cleanup also deletes the temporary folder.\n');
  process.exit(1);
});
if (!simulate) {
  // With more rights than a normal start, the check could not prove that a normal start is enough.
  if (system('whoami.exe', '/groups').stdout?.includes('S-1-16-12288')) throw new Error('Run this check without administrator rights.');
  cleanUp();
}
const installedBefore = simulate ? null : installedTask();

const electron = require('electron');
const { StudioStore } = require('../dist-main/main/store.js');
const { TeamCoordinatorHttp } = require('../dist-main/main/team-coordinator-http.js');
const { saveTeamCalendarEvent } = require('../dist-main/main/team-calendar.js');
const { createTeamMemberInvite, createTeamWorkspace, revokeTeamMember } = require('../dist-main/main/team-workspace.js');

const root = mkdtempSync(join(tmpdir(), TEMPORARY));
const profile = join(root, 'member profile');
const stateFile = join(profile, 'background-reminders.json');
const note = (text) => process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${text}\n`);
async function waitFor(check, label, timeout = 30_000) {
  const limit = Date.now() + timeout;
  for (;;) {
    const value = await Promise.resolve().then(check).catch(() => null);
    if (value) return value;
    if (Date.now() > limit) throw new Error(`Timed out: ${label}`);
    await delay(250);
  }
}
const expect = (value, label) => { if (!value) throw new Error(`Failed: ${label}`); note(`OK ${label}`); };
const state = () => existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
/** What Branchloom last saved and what Windows will start next. Only times and marks, no event text. */
function progress() {
  const { scopes = [], launches = [], ...saved } = state();
  const planned = simulate ? '' : system('schtasks.exe', '/Query', '/TN', TASK, '/XML').stdout ?? '';
  return JSON.stringify({ ...saved, launches: launches.length, checkRunning: existsSync(join(profile, 'background-reminder-check.pid')),
    windowsStartsAt: [...planned.matchAll(/<StartBoundary>([^<]+)/g)].map(([, time]) => time),
    teams: scopes.map(({ confirmedAt, events }) => ({ confirmedAt, events })) }, null, 1);
}
const key = (event) => `${event.id}@${event.startsAt}`;
const reminded = (event) => state().delivered?.includes(key(event)) === true;

/** What the notification service itself reports after the check has ended. */
function notifications() {
  if (simulate) return existsSync(simulate) ? readFileSync(simulate, 'utf8') : '';
  return powershell(`${history} $history.GetHistory('${APP_ID}') | ForEach-Object { $_.Tag + ' ' + $_.Content.GetXml() }`);
}

const flags = process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : [];
function start(args, extra = {}) {
  const child = spawn(electron, [...flags, resolve('.'), ...args], { cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, JARVIS_STUDIO_DEV_SERVER: '0', BRANCHLOOM_DEV_REMINDERS: '1', BRANCHLOOM_DEV_USER_DATA: profile, ...extra } });
  child.log = '';
  for (const pipe of [child.stdout, child.stderr]) pipe.on('data', (chunk) => { child.log = (child.log + chunk).slice(-4000); });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}
/** Only for a simulation. On Windows nobody but the Task Scheduler may start a check here. */
function startCheck() {
  return start(['--branchloom-check-reminders', `--branchloom-reminder-profile=${profile}`],
    { BRANCHLOOM_DEV_REMINDERS: '', BRANCHLOOM_DEV_USER_DATA: '' });
}
async function checkAt(time) {
  await delay(Math.max(0, Date.parse(time) - Date.now()) + 500);
  if (!simulate) return null;
  const child = startCheck();
  await waitFor(() => child.exitCode !== null, 'simulated check ends', 60_000);
  return child;
}

async function openDesktop() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  const child = start([`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1']);
  const url = await waitFor(async () => {
    if (child.exitCode !== null) throw new Error(child.log);
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return pages.find((page) => page.type === 'page' && page.url.includes('renderer/index.html'))?.webSocketDebuggerUrl;
  }, `desktop window. ${child.log}`, 60_000);
  const socket = new WebSocket(url);
  await new Promise((done, fail) => { socket.addEventListener('open', done); socket.addEventListener('error', fail); });
  let id = 0;
  const evaluate = (expression) => new Promise((done, fail) => {
    const request = ++id;
    const listener = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id !== request) return;
      socket.removeEventListener('message', listener);
      if (message.error || message.result.exceptionDetails) fail(new Error(JSON.stringify(message.error ?? message.result.exceptionDetails)));
      else done(message.result.result.value);
    };
    socket.addEventListener('message', listener);
    socket.send(JSON.stringify({ id: request, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  await waitFor(() => evaluate('typeof window.studio === "object" && Boolean(document.querySelector(".app-shell"))'), 'desktop ready', 30_000);
  return { child, evaluate, async quit() {
    void evaluate('window.close()').catch(() => undefined);
    await waitFor(() => child.exitCode !== null || child.signalCode !== null, 'desktop ended', 20_000);
    socket.close();
  } };
}

const store = new StudioStore(join(root, 'coordinator.sqlite'));
let coordinator = new TeamCoordinatorHttp(store);
let failed = false;
try {
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const coordinatorUrl = await coordinator.start();
  const invite = createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor');
  let desktop = await openDesktop();
  const joined = await desktop.evaluate(`window.studio.joinTeam(${JSON.stringify({ coordinatorUrl, inviteSecret: invite.secret, displayName: 'Member' })})`);
  const save = (title, startsAt, previous, cancelled = false) => saveTeamCalendarEvent(store, { credential: owner.credential,
    projectId: project.id, eventId: previous?.id ?? null, expectedRevision: previous?.revision ?? 0, mutationId: randomUUID(),
    kind: 'meeting', title, startsAt, endsAt: new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(),
    timeZone: 'Europe/Berlin', agenda: 'Synthetic agenda', participantIds: [joined.memberId], cardId: null, cancelled }).event;
  const choices = { preferences: { enabled: true, leadMinutes: 0, quietStart: '00:00', quietEnd: '00:00' }, language: 'de', dismissed: [], snoozed: {} };
  const choose = (patch = {}) => desktop.evaluate(`window.studio.saveBackgroundReminders(${JSON.stringify({ ...choices, ...patch })})`);
  await choose({ enabled: true });
  if (simulate) note('SIMULATION without Task Scheduler');
  else {
    await waitFor(() => state().startedByWindowsAt, 'Windows starts a first check while Branchloom is open', 60_000);
    expect(true, 'Windows starts a check while Branchloom is open');
  }

  const first = new Date(Math.ceil(Date.now() / 1000) * 1000 + (simulate ? 15_000 : 90_000));
  const after = (seconds) => new Date(first.getTime() + seconds * 1000).toISOString();
  const step = simulate ? 10 : 60;
  const kept = save('Synthetic kept meeting', after(0));
  const cancelled = save('Synthetic cancelled meeting', after(0));
  const moved = save('Synthetic moved meeting', after(0));
  const offline = save('Synthetic offline meeting', after(2 * step));
  const opened = save('Synthetic meeting while opening', after(3 * step + 45));
  await choose();
  await waitFor(() => state().scopes?.[0]?.events.length === 5, 'plan of the open desktop');
  await desktop.quit();
  note('Branchloom is closed.');

  save('Synthetic cancelled meeting', cancelled.startsAt, cancelled, true);
  const later = save('Synthetic moved meeting', after(step), moved);
  await checkAt(kept.startsAt);
  await waitFor(() => reminded(kept), 'reminder for the kept meeting', 60_000);
  await waitFor(() => notifications().includes('Synthetic kept meeting'), 'visible reminder for the kept meeting');
  expect(!reminded(cancelled) && notifications().includes('Abgesagt: Meeting'), 'a cancellation instead of a reminder');
  expect(!reminded(moved) && notifications().includes('Verschoben: Meeting'), 'both times of a moved meeting instead of a reminder at the old one');
  await checkAt(later.startsAt);
  await waitFor(() => reminded(later) && notifications().includes('Synthetic moved meeting'), 'reminder at the new time', 60_000);
  // Windows shows one notification for each event. A simulation only adds lines.
  if (!simulate) await waitFor(() => !notifications().includes('Verschoben: Meeting'), 'this reminder replaces what was said about the move');
  expect(state().delivered.length === 2, 'exactly two reminders so far');

  await coordinator.close();
  await checkAt(offline.startsAt);
  await waitFor(() => reminded(offline), 'unverified reminder without a connection', 90_000);
  await waitFor(() => notifications().includes('Zuletzt bestätigt'), 'visible unverified reminder');
  expect(!notifications().includes('Synthetic offline'), 'an unverified reminder shows no title');

  // This check waits for the network. The person opens Branchloom meanwhile.
  await delay(Math.max(0, Date.parse(opened.startsAt) - Date.now()) + 500);
  if (simulate) startCheck();
  await waitFor(() => existsSync(join(profile, 'background-reminder-check.pid')), 'check without a window is running', 60_000);
  const before = Date.now();
  desktop = await openDesktop();
  expect(Date.now() - before < 30_000, `Branchloom opens during a check after ${Math.round((Date.now() - before) / 1000)} s`);

  coordinator = new TeamCoordinatorHttp(store);
  await coordinator.start(Number(new URL(coordinatorUrl).port));
  const denied = save('Synthetic meeting without access', new Date(Date.now() + (simulate ? 20_000 : 90_000)).toISOString());
  await choose();
  await waitFor(() => state().scopes?.[0]?.events.some((event) => event.id === denied.id), 'plan before access ends');
  await desktop.quit();
  revokeTeamMember(store.db, owner.credential, joined.memberId);
  await checkAt(denied.startsAt);
  await waitFor(() => state().scopes?.length === 0, 'planned reminders are removed with the access', 60_000);
  expect(!reminded(denied) && !notifications().includes('without access'), 'no reminder after access ended');
  expect(!readFileSync(stateFile, 'utf8').includes('Synthetic'), 'the saved file contains no event text');

  desktop = await openDesktop();
  await choose({ enabled: false });
  if (!simulate) expect(!taskExists(), 'the switch removes the Windows task');
  await desktop.quit();
} catch (error) {
  failed = true;
  process.stderr.write(`BACKGROUND_REMINDERS_FAILED ${error.stack ?? error}\n${progress()}\n`);
} finally {
  if (!reportCleanUp(cleanUp())) failed = true;
  if (!simulate && installedTask() !== installedBefore) {
    failed = true;
    process.stderr.write(`The task "${INSTALLED_TASK}" of the installed app is not the same as before.\n`);
  }
  await coordinator.close().catch(() => undefined);
  store.close();
  await delay(1_000);
  try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
  catch (error) { process.stderr.write(`Cleanup delayed: ${error.message}\n`); }
  if (!failed) process.stdout.write(simulate ? 'BACKGROUND_REMINDERS_SIMULATION_OK\n' : 'BACKGROUND_REMINDERS_WINDOWS_OK\n');
  process.exitCode = failed ? 1 : 0;
}
