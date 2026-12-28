// Run from the built source tree with Node 24. Add --team for the separate workflow handoff.
// No CLI, Git checkout, cloud account or existing profile is needed.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { teamProjectNavigation } from './team-project-navigation.mjs';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const electron = createRequire(import.meta.url)('electron');
const renderer = join(cwd, 'dist/renderer/index.html');
assert(existsSync(renderer) && existsSync(join(cwd, 'dist-main/main/main.js')), 'Build the desktop app before running this smoke.');
const root = mkdtempSync(join(tmpdir(), 'branchloom-idea-restart-'));
assert.equal(dirname(resolve(root)), resolve(tmpdir()));
const profile = join(root, 'profile'), folder = join(root, 'railway');
let child, socket, closed, spawnError, teamStore;
const alive = () => child?.pid && child.exitCode === null && child.signalCode === null;

function terminate() {
  if (!alive()) return;
  if (process.platform === 'win32') {
    // Limit cleanup to this smoke's live Electron process and its own children.
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 });
    if (alive()) child.kill('SIGKILL');
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { if (alive()) child.kill('SIGKILL'); }
  }
}

function cleanup() {
  terminate();
  teamStore?.close();
  rmSync(root, { force: true, recursive: true, maxRetries: 10, retryDelay: 100 });
}

function abort() {
  try { cleanup(); } finally { process.exit(1); }
}
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
const watchdog = setTimeout(() => { console.error('Idea restart smoke timed out.'); abort(); }, 180_000);

async function stop() {
  socket?.close();
  socket = undefined;
  terminate();
  if (closed) await Promise.race([closed, delay(8_000, undefined, { ref: false })]);
  assert(!alive(), 'Electron did not stop');
  child = closed = undefined;
}

async function waitFor(check, label, timeout = 15_000) {
  const end = Date.now() + timeout;
  do {
    if (spawnError) throw spawnError;
    if (!alive()) throw Error('App exited before ' + label);
    const result = await check();
    if (result) return result;
    await delay(100);
  } while (Date.now() < end);
  throw Error('Timed out waiting for ' + label);
}

async function launch(directory = profile) {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(done => probe.close(done));
  const env = { ...process.env, JARVIS_STUDIO_DEV_SERVER: '0', BRANCHLOOM_DEV_USER_DATA: directory };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.BRANCHLOOM_DEV_REMINDERS;
  child = spawn(electron, ['.', '--studio-smoke-team-external', '--disable-gpu', '--user-data-dir=' + directory,
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port],
  { cwd, env, windowsHide: true, detached: process.platform !== 'win32', stdio: 'ignore' });
  child.once('error', error => { spawnError = error; });
  closed = new Promise(done => child.once('close', done));
  const host = '127.0.0.1:' + port;
  const url = await waitFor(async () => {
    try {
      const response = await fetch('http://' + host + '/json/list', { redirect: 'error', signal: AbortSignal.timeout(1200) });
      return (await response.json()).find(item => item.type === 'page' && item.url === pathToFileURL(renderer).href)?.webSocketDebuggerUrl;
    } catch { return false; }
  }, 'isolated app renderer', 45_000);
  assert(url.startsWith('ws://' + host + '/devtools/page/'));
  assert(existsSync(join(directory, 'studio.sqlite')), 'Unexpected profile location');
  socket = new WebSocket(url);
  await once(socket, 'open', { signal: AbortSignal.timeout(10_000) });
  let id = 0;
  // Commands are strictly sequential. No application values are retained in the next renderer.
  async function command(method, params = {}) {
    const signal = AbortSignal.timeout(15_000);
    socket.send(JSON.stringify({ id: ++id, method, params }));
    for (;;) {
      const [event] = await once(socket, 'message', { signal });
      const reply = JSON.parse(event.data);
      if (reply.id !== id) continue;
      if (reply.error) throw Error(reply.error.message);
      return reply.result;
    }
  }
  async function evaluate(expression) {
    const reply = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
  const run = (fn, ...args) => evaluate('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
  const ready = () => run(() => !!window.studio && !!document.querySelector('.app-shell .sidebar'));
  await waitFor(ready, 'desktop navigation');
  async function reload() {
    const before = await evaluate('performance.timeOrigin');
    await command('Page.reload', { ignoreCache: true });
    await waitFor(() => evaluate('performance.timeOrigin !== ' + before + ' && !!window.studio && !!document.querySelector(".app-shell .sidebar")')
      .catch(() => false), 'fresh project list');
  }
  return { evaluate, run, reload };
}

const { selectProject, openProjectView } = teamProjectNavigation(waitFor);
const click = (page, selector, text) => waitFor(() => page.run((selector, text) => {
  const button = [...document.querySelectorAll(selector)].find(el =>
    el.checkVisibility() && !el.matches(':disabled') && (!text || el.textContent.trim().startsWith(text)));
  button?.click();
  return !!button;
}, selector, text), text || selector);

async function openPlanner(page, projectId) {
  await selectProject(page, projectId);
  await openProjectView(page, 'Ideenraum');
  // Automate only the two expected native confirmation prompts in this disposable window.
  await page.run(() => {
    window.confirm = text => text.startsWith('Aktuellen Entwurf ersetzen?') ||
      (text.endsWith('Ausgewählte Aufgaben mit ihren Abhängigkeiten als neue Karten anlegen?') &&
       (text.match(/Rail 1-/g) ?? []).length === 6);
  });
  await click(page, '.ideas-import-actions button', 'Mit dem Teammanager planen');
}

async function openFirstStage(page) {
  await click(page, '.itp-saved summary');
  await click(page, '.itp-saved button', 'Station 1 (10)');
}

async function verifyBoard(page, projectId) {
  const { cards, sessions, requirements } = await page.run(async id => {
    const board = await window.studio.snapshot(id);
    const rows = [...board.cards].sort((a, b) => a.title.localeCompare(b.title));
    const requirements = [];
    for (const card of rows) requirements.push((await window.studio.cardRunGate(card.id)).dependencies.map(edge => edge.prerequisiteCardId));
    return { cards: rows.map(({ id, title }) => ({ id, title })), sessions: board.sessions.length, requirements };
  }, projectId);
  assert.equal(sessions, 0);
  assert.deepEqual(cards.map(card => card.title), Array.from({ length: 6 }, (_, index) => 'Rail 1-' + (index + 1)));
  assert.equal(new Set(cards.map(card => card.id)).size, 6);
  assert.deepEqual(requirements, cards.map((_, index) => index ? [cards[index - 1].id] : []));
  return cards.map(card => card.id);
}

async function firstStart() {
  const page = await launch();
  const projectId = await page.run(async path => {
    const api = window.studio;
    if ((await api.projects()).length) throw Error('Expected a new profile');
    const { id } = await api.createProject({ name: 'Railway fixture', path });
    const scope = { projectId: id, source: 'ideas', ideaIds: [] };
    const initial = await api.projectPlanning({ ...scope, action: 'prepareTasks' });
    if (!initial.canApply || !initial.taskSelection) throw Error('Planner unavailable');
    for (let stage = 1; stage <= 5; stage++) {
      const tasks = Array.from({ length: 10 }, (_, index) => ({
        title: 'Rail ' + stage + '-' + (index + 1), key: 't' + index, result: 'Mark the station', test: 'Inspect the map',
        priority: 'none', role: 'manual', later: stage === 1 && index >= 6, after: index ? ['t' + (index - 1)] : [],
      }));
      const saved = await api.projectPlanning({ ...scope, action: 'taskSection', selection: initial.taskSelection,
        operation: 'save', confirmed: true, id: crypto.randomUUID(), section: { depth: 'full', text: 'Railway fixture',
          plan: { concept: 'Railway', stage: 'Station ' + stage, question: '', tasks } } });
      if (saved.taskSections?.length !== stage) throw Error('Missing local stage ' + stage);
    }
    const before = await api.snapshot(id);
    if (before.cards.length || before.sessions.length) throw Error('A draft caused board activity');
    return id;
  }, folder);
  await page.reload();
  await openPlanner(page, projectId);
  await openFirstStage(page);
  await click(page, '.itp-dialog footer button', 'Ins Kanban übernehmen (6)');
  await waitFor(() => page.evaluate('!!document.querySelector(".itp-receipt")'), 'unacknowledged receipt');
  // Do not close the dialog, acknowledge the transfer or pass a plan or request to the next app.
  return verifyBoard(page, projectId);
}

async function secondStart() {
  const page = await launch();
  const projectId = await page.run(async path => (await window.studio.projects()).find(item => item.path === path)?.id, folder);
  assert(projectId, 'The fixture was not rediscovered after restart');
  await openPlanner(page, projectId);
  await waitFor(() => page.run(() => document.querySelector('.itp-receipt')?.textContent.includes('Karten angelegt (6)')),
    'receipt found by the UI after process restart');
  const ids = await verifyBoard(page, projectId);
  const receipt = await page.run(id => window.studio.taskTransfer({ projectId: id, action: 'read' }), projectId);
  assert.equal(receipt?.state, 'complete');
  assert.deepEqual(receipt.cardIds, ids);
  await click(page, '.itp-receipt button', 'Neuer Entwurf');
  await waitFor(() => page.evaluate('!!document.querySelector(".itp-saved")'), 'stages after acknowledgement');
  const remaining = await page.run(async id => {
    const api = window.studio;
    if (await api.taskTransfer({ projectId: id, action: 'read' })) throw Error('Acknowledgement did not persist');
    const scope = { projectId: id, source: 'ideas', ideaIds: [] };
    const state = await api.projectPlanning({ ...scope, action: 'prepareTasks' });
    if (state.taskSections?.length !== 5) throw Error('Missing stages');
    const available = [];
    for (const stage of state.taskSections) {
      const result = await api.projectPlanning({ ...scope, action: 'taskSection', operation: 'open', selection: state.taskSelection, id: stage.id });
      const used = result.taskIdentity.reserved;
      for (const task of result.taskSection.plan.tasks) if (!used.includes(task.key)) available.push(task.title);
    }
    return available;
  }, projectId);
  const expected = Array.from({ length: 50 }, (_, index) =>
    'Rail ' + (Math.floor(index / 10) + 1) + '-' + (index % 10 + 1)).slice(6);
  assert.deepEqual(remaining.sort(), expected.sort());
  await openFirstStage(page);
  await click(page, '.itp-dialog button', 'Zurückgestellte Aufgaben bearbeiten');
  await click(page, '.itp-node button', '1. Rail 1-7');
  await page.run(() => {
    const field = document.querySelector('.itp-title');
    if (!field || field.matches(':disabled') || field.value !== 'Rail 1-7') throw Error('Expected the first deferred task');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'Edited station');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await waitFor(() => page.run(() => document.querySelectorAll('.itp-node').length === 4 &&
    [...document.querySelectorAll('.itp-node strong')].some(item => item.textContent.includes('Edited station'))), 'editable deferred task');
  assert.deepEqual(await verifyBoard(page, projectId), ids);
  return ids;
}

async function localRestart() {
  const original = await firstStart();
  await stop();
  const recovered = await secondStart();
  assert.deepEqual(recovered, original);
  await stop();
  console.log('IDEA_RESTART_OK 2 app starts, 6 unchanged cards, 5 dependencies, 44 deferred tasks, 1 manual edit, 0 sessions');
}

/** Separate scenario. This shares a workflow, never the private idea stages tested above. */
async function sharedWorkflow() {
  const require = createRequire(import.meta.url);
  const { StudioStore } = require('../dist-main/main/store.js');
  const { TeamCoordinatorHttp } = require('../dist-main/main/team-coordinator-http.js');
  const { createTeamWorkspace, createTeamMemberInvite, revokeTeamMember } = require('../dist-main/main/team-workspace.js');
  const file = join(root, 'team.sqlite');
  let server;
  async function connect(directory, role) {
    server = new TeamCoordinatorHttp(teamStore);
    const coordinatorUrl = await server.start(0, '127.0.0.1');
    assert(coordinatorUrl.startsWith('http://127.0.0.1:'));
    const { secret } = createTeamMemberInvite(teamStore.db, owner.credential, owner.workspaceId, role);
    const page = await launch(directory);
    const account = await page.run(input => window.studio.joinTeam(input), { coordinatorUrl, displayName: role, inviteSecret: secret });
    assert.equal(account.workspaceId, owner.workspaceId);
    const scope = { projectId, workspaceId: owner.workspaceId, expectedMemberId: account.memberId };
    const send = operation => page.run(input => window.studio.teamWorkflowPlans(input), { ...scope, operation });
    return { send, memberId: account.memberId };
  }
  async function shutdown() {
    try { await stop(); } finally {
      try { await server?.close(); } finally {
        server = undefined;
        teamStore?.close();
        teamStore = undefined;
      }
    }
  }
  let owner, projectId;
  try {
    teamStore = new StudioStore(file);
    projectId = teamStore.createProject({ name: 'Shared railway', path: folder }).id;
    owner = createTeamWorkspace(teamStore.db, { workspaceName: 'Synthetic team', ownerName: 'Test owner', projectId });
    const [first, next] = teamStore.snapshot(projectId).columns.filter(column => !column.autoStart);
    const manager = await connect(profile, 'admin');
    const mutation = () => ({ mutationId: crypto.randomUUID(), confirmed: true });
    const task = (title, after = []) => ({ id: crypto.randomUUID(), title, after, description: 'Protected task text',
      steps: [{ columnId: next.id, role: 'design', requireApproval: true, instruction: 'Review the platform' }] });
    const platform = task('Platform'), route = task('Route', [platform.id]);
    const plan = { name: 'Station', tasks: [platform, route] };
    const template = (await manager.send({ action: 'save', plan, previous: null, ...mutation() })).selected;
    assert.equal(teamStore.snapshot(projectId).cards.length, 0);
    const source = { id: template.id, revision: template.revision };
    const active = (await manager.send({ action: 'apply', source, columnId: first.id, bindings: [null, null], ...mutation() })).selected;
    const newer = (await manager.send({ action: 'save', plan: { ...plan, name: 'Station revised' }, previous: source, ...mutation() })).selected;
    assert.equal(newer.revision, template.revision + 1);
    await shutdown();

    // Nothing from the manager runs now. The second profile must discover both versions by listing the project.
    const readerProfile = join(root, 'reader');
    mkdirSync(readerProfile);
    teamStore = new StudioStore(file);
    const reader = await connect(readerProfile, 'viewer');
    assert.notEqual(reader.memberId, manager.memberId);
    const read = select => reader.send({ action: 'read', select });
    const library = await read(null);
    assert.equal(library.entries.length, 2);
    for (const entry of library.entries) {
      const saved = (await read(entry.id)).selected;
      const previous = entry.active ? active : newer;
      assert.deepEqual(saved, { ...previous, descriptionsWithheld: true,
        plan: { ...previous.plan, tasks: previous.plan.tasks.map(item => ({ ...item, description: '' })) } });
    }
    await assert.rejects(reader.send({ action: 'save', plan, previous: null, ...mutation() }));
    revokeTeamMember(teamStore.db, owner.credential, reader.memberId);
    await assert.rejects(read(active.id));
    const snapshot = teamStore.snapshot(projectId);
    assert.equal(snapshot.cards.length, 2);
    assert.equal(snapshot.sessions.length, 0);
  } finally { await shutdown(); }
  console.log('IDEA_SHARED_WORKFLOW_OK 2 profiles, coordinator restart, 2 plan versions, withheld descriptions, revoked access, 0 sessions');
}

try {
  mkdirSync(profile);
  mkdirSync(folder);
  if (process.argv.includes('--team')) await sharedWorkflow();
  else await localRestart();
} finally {
  clearTimeout(watchdog);
  try { await stop(); } finally {
    cleanup();
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}
