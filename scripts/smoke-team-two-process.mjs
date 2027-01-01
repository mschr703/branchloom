import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { teamProjectNavigation } from './team-project-navigation.mjs';
import { editTeamWhiteboardDraft, waitForDraftEditors } from './team-whiteboard-smoke.mjs';

const executableFlag = process.argv.indexOf('--executable');
const packagedExecutable = executableFlag < 0 ? null : process.argv[executableFlag + 1];
if (executableFlag >= 0 && (!packagedExecutable || !isAbsolute(packagedExecutable) || !existsSync(packagedExecutable)))
  throw new Error('--executable requires an existing absolute packaged app path.');
const planningOnly = process.argv.includes('--planning-only');
if (packagedExecutable && !planningOnly)
  throw new Error('--executable is currently supported only with --planning-only.');
const outageFlag = process.argv.indexOf('--outage-ms');
const outageMs = outageFlag < 0 ? 0 : Number(process.argv[outageFlag + 1]);
if (!Number.isSafeInteger(outageMs) || outageMs < 0 || outageMs > 120_000)
  throw new Error('--outage-ms must be an integer from 0 to 120000.');
const children = new Set();
// The command self-test runs before the production smoke's time budget starts.
let deadline = Infinity;
const crashOwner = process.argv.includes('--crash-owner');
const restartMemberBeforeReconnect = process.argv.includes('--restart-member-before-reconnect');
if (planningOnly && (crashOwner || restartMemberBeforeReconnect || outageMs > 0 || process.argv.includes('--dst-ui-smoke')))
  throw new Error('--planning-only cannot be combined with outage or calendar modes.');
const CDP_TIMEOUT_MS = 15_000;
const calendarScreenshotPath = process.env.BRANCHLOOM_TEAM_CALENDAR_SCREENSHOT;
if (calendarScreenshotPath && !isAbsolute(calendarScreenshotPath))
  throw new Error('BRANCHLOOM_TEAM_CALENDAR_SCREENSHOT must be absolute.');
const dstUiSmoke = process.argv.includes('--dst-ui-smoke');
const dstScreenshotDir = process.env.BRANCHLOOM_DST_SCREENSHOT_DIR;
if (dstScreenshotDir && !isAbsolute(dstScreenshotDir))
  throw new Error('BRANCHLOOM_DST_SCREENSHOT_DIR must be absolute.');

function delay(ms) { return new Promise((resolveDelay) => setTimeout(resolveDelay, ms)); }
function draftText(snapshot) {
  const document = new Y.Doc();
  if (snapshot.update) Y.applyUpdate(document, Buffer.from(snapshot.update, 'base64'));
  const value = document.getText('body').toString();
  document.destroy();
  return value;
}
async function waitFor(check, label, timeoutMs = 12_000) {
  const limit = Math.min(Date.now() + timeoutMs, deadline);
  while (Date.now() < limit) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}
async function freePort() {
  const server = createServer();
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  await new Promise((resolveClose) => server.close(resolveClose));
  return port;
}

class DebugPage {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Electron debugging connection closed.'));
      }
      this.pending.clear();
    });
  }
  command(method, params, timeoutMs = CDP_TIMEOUT_MS) {
    const id = this.nextId++;
    return new Promise((resolveCommand, rejectCommand) => {
      const remaining = Math.min(timeoutMs, deadline - Date.now());
      if (remaining <= 0) { rejectCommand(new Error(`Smoke deadline reached before ${method}.`)); return; }
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCommand(new Error(`Electron debugging command ${method} timed out after ${remaining} ms.`));
      }, remaining);
      this.pending.set(id, { resolve: resolveCommand, reject: rejectCommand, timer });
      try { this.socket.send(JSON.stringify({ id, method, params })); }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectCommand(error);
      }
    });
  }
  async evaluate(expression, timeoutMs = CDP_TIMEOUT_MS) {
    const result = await this.command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' +
      (result.exceptionDetails.exception?.description ?? 'unknown renderer exception'));
    return result.result?.value;
  }
  async reload() {
    const previous = await this.evaluate('performance.timeOrigin');
    await this.command('Page.reload', { ignoreCache: true });
    await waitFor(() => this.evaluate(`performance.timeOrigin !== ${previous} && typeof window.studio === 'object' &&
      Boolean(document.querySelector('.app-shell .sidebar'))`).catch(() => false), 'fresh Electron renderer', 20_000);
  }
  close() {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Electron debugging connection closed.'));
    }
    this.pending.clear();
    this.socket.close();
  }
}

if (process.argv.includes('--self-test-cdp-timeout')) {
  const socket = new EventTarget();
  socket.send = () => undefined;
  socket.close = () => undefined;
  const page = new DebugPage(socket);
  try {
    await page.command('SelfTest.unanswered', {}, 25);
    throw new Error('Unanswered CDP command was not rejected.');
  } catch (error) {
    if (!String(error).includes('SelfTest.unanswered timed out after 25 ms.') || page.pending.size !== 0) throw error;
    process.stdout.write('TEAM_CDP_TIMEOUT_SELF_TEST_OK\n');
  } finally {
    page.close();
  }
  process.exit(0);
}

// A timeout self-test needs only DebugPage. The real smoke below also
// prepares a Git checkout and loads the native desktop dependencies.
const require = createRequire(import.meta.url);
const electron = require('electron');
const Database = require('better-sqlite3');
const Y = require('yjs');
const root = mkdtempSync(join(tmpdir(), 'branchloom-two-process-team-'));
if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Smoke root escaped the temp folder.');
const projectPath = join(root, 'project');
mkdirSync(projectPath);
const memberCheckoutPath = join(root, 'member-code');
const agentScriptPath = join(root, 'synthetic-agent.cjs');
function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  if (result.error || result.status !== 0) throw new Error(`Disposable Git setup failed: ${result.stderr || result.error}`);
  return result.stdout.trim();
}
git(projectPath, ['init', '-q']);
writeFileSync(join(projectPath, 'README.md'), 'Synthetic two-process project.\n');
git(projectPath, ['add', '-A']);
git(projectPath, ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
  'commit', '-qm', 'synthetic base']);
git(root, ['clone', '-q', projectPath, memberCheckoutPath]);
writeFileSync(agentScriptPath, `const fs = require('node:fs');
  process.stdout.write('read synthetic project\\n');
  setTimeout(() => { fs.mkdirSync('src', { recursive: true });
    fs.writeFileSync('src/member-result.txt', 'synthetic teammate result\\n');
    process.stdout.write('edit src/member-result.txt\\n'); }, 1200);`);
// A CDP command can otherwise wait forever for a renderer reply. Keep this
// outer watchdog independent of the per-step deadline and kill only children
// created by this disposable smoke run.
deadline = Date.now() + 240_000 + outageMs;
const watchdog = setTimeout(() => {
  process.stderr.write('TEAM_TWO_PROCESS_SMOKE_FAILED: overall smoke deadline exceeded.\n');
  for (const child of children) {
    if (child.exitCode !== null) continue;
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5_000 });
    } else child.kill('SIGKILL');
  }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows may still be releasing files. */ }
  process.exit(1);
}, 300_000 + outageMs);

async function launch(profileName) {
  const port = await freePort();
  const profile = join(root, profileName);
  const child = spawn(packagedExecutable ?? electron,
    [...(packagedExecutable ? [] : ['.']), '--studio-smoke-team-external',
      // Two hidden packaged windows exercise synchronization and IPC. Avoid
      // depending on a hardware compositor on unattended Windows desktops.
      ...(packagedExecutable && process.platform === 'win32' ? ['--disable-gpu'] : []),
      `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], {
    cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, JARVIS_STUDIO_DEV_SERVER: '0', BRANCHLOOM_DEV_USER_DATA: profile },
  });
  children.add(child);
  let recentStdout = '';
  let recentStderr = '';
  // Drain both pipes so a chatty Electron process cannot block on stdout.
  child.stdout.on('data', (chunk) => { recentStdout = (recentStdout + chunk).slice(-4000); });
  child.stderr.on('data', (chunk) => { recentStderr = (recentStderr + chunk).slice(-4000); });
  child.once('exit', () => children.delete(child));
  // A cold packaged launch can spend most of startup on window discovery.
  // Keep the combined startup bound, including connection and preload.
  const readyBy = Math.min(deadline, Date.now() + 20_000 + 15_000 + 12_000);
  const remaining = (cap = Infinity) => Math.min(cap, Math.max(0, readyBy - Date.now()));
  const pageUrl = await waitFor(async () => {
    if (child.exitCode !== null) throw new Error(`${profileName} exited before its renderer was ready: ${recentStderr || recentStdout}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(remaining(1_500)) });
      const pages = await response.json();
      return pages.find((page) => page.type === 'page' && page.url?.includes('renderer/index.html'))?.webSocketDebuggerUrl;
    } catch { return null; }
  }, `${profileName} Electron renderer`, remaining());
  const socket = new WebSocket(pageUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    const timeout = setTimeout(() => {
      try { socket.close(); } catch { /* The socket may never have reached the open state. */ }
      rejectOpen(new Error(`${profileName} debugging socket timed out.`));
    }, remaining(15_000));
    socket.addEventListener('open', () => { clearTimeout(timeout); resolveOpen(); }, { once: true });
    socket.addEventListener('error', (error) => { clearTimeout(timeout); rejectOpen(error); }, { once: true });
  });
  const page = new DebugPage(socket);
  try {
    await waitFor(() => page.evaluate('typeof window.studio === "object" && Boolean(document.querySelector(".app-shell .sidebar"))',
      remaining()), `${profileName} preload and app navigation`, remaining());
  } catch (error) {
    page.close();
    throw new Error(`${profileName} preload failed: ${error.message}`, { cause: error });
  }
  return { child, page, profile };
}

async function stop(instance, force = false) {
  if (!instance) return;
  try {
    if (instance.child.exitCode === null) {
      const closed = new Promise((resolveExit) => instance.child.once('exit', resolveExit));
      if (!force) {
        try { await instance.page.evaluate('window.close()'); } catch { /* The renderer may close before CDP replies. */ }
        await Promise.race([closed, delay(3_000)]);
      }
      if (instance.child.exitCode === null) instance.child.kill();
      await Promise.race([closed, delay(1_000)]);
    }
  } finally { instance.page.close(); }
}

const waitForText = async (page, marker) => {
  try {
    return await waitFor(() => page.evaluate(`document.querySelector('.team-card-draft textarea')?.value.includes(${JSON.stringify(marker)})`),
      marker, 30_000);
  } catch (error) {
    const diagnostic = await page.evaluate(`({ value: document.querySelector('.team-card-draft textarea')?.value,
      presence: document.querySelector('.team-card-presence')?.textContent,
      error: document.querySelector('.team-card-draft .inline-error')?.textContent })`);
    throw new Error(`${error.message}: ${JSON.stringify(diagnostic)}`);
  }
};
const { selectProject, openProjectView, navigateTeam, selectTeamArea, openOwnerDraft, openDecision, joinWithCode }
  = teamProjectNavigation(waitFor);
const openMemberBoard = async (page) => {
  await openProjectView(page, 'Board');
  await waitFor(() => page.evaluate(`document.querySelector('.remote-team-board .board-layout-switch')?.checkVisibility()`),
    'visible member Board entry', 20_000);
};
const openTeamWhiteboard = async (page) => {
  await openProjectView(page, 'Whiteboard');
  await waitFor(() => page.evaluate(`document.querySelector('.team-wb-status')?.textContent.includes('Live verbunden') &&
    Boolean(document.querySelector('.team-wb-canvas .react-flow'))`), 'live shared Whiteboard', 20_000);
};
const typeDraft = (page, addition) => page.evaluate(`(() => {
  const field = document.querySelector('.team-card-draft textarea');
  if (!(field instanceof HTMLTextAreaElement) || field.disabled) throw new Error('The shared editor is unavailable.');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(field, field.value + ${JSON.stringify(addition)});
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return field.value;
})()`);

let owner;
let member;
try {
  owner = await launch('owner');
  const project = await owner.page.evaluate(`window.studio.createProject({ name: 'Two-process planning', path: ${JSON.stringify(projectPath)} })`);
  const board = await owner.page.evaluate(`window.studio.snapshot(${JSON.stringify(project.id)})`);
  const card = await owner.page.evaluate(`window.studio.createCard({ projectId: ${JSON.stringify(project.id)},
    columnId: ${JSON.stringify(board.columns[0].id)}, title: 'Shared two-client card', description: 'Accepted description' })`);
  const hosted = await owner.page.evaluate(`window.studio.createLocalTeamWorkspace({
    projectId: ${JSON.stringify(project.id)}, workspaceName: 'Two-process team', ownerName: 'Owner' })`);
  const invite = await owner.page.evaluate(`window.studio.inviteTeamMember({ projectId: ${JSON.stringify(project.id)}, role: 'editor' })`);
  await owner.page.reload();
  await selectProject(owner.page, project.id);
  await openOwnerDraft(owner.page, card);

  member = await launch('member');
  const joined = await joinWithCode(member.page, invite, hosted.workspaceId);
  if (!joined || joined.workspaceId !== hosted.workspaceId || !joined.memberId || joined.memberId === hosted.members[0]?.id) {
    throw new Error('The second app did not obtain an independent member identity.');
  }
  await member.page.evaluate(`localStorage.setItem('branchloom:team-calendar-reminder-preferences:v1',
    JSON.stringify({ enabled: true, leadMinutes: 15, quietStart: '00:00', quietEnd: '00:00' }))`);
  await member.page.reload();
  await selectProject(member.page, project.id, hosted.workspaceId);
  await openMemberBoard(member.page);
  if (!planningOnly) {
  // The host creates a real shared meeting through its UI. The second
  // authenticated Electron process must read the same coordinator record.
  const meetingTitle = 'Synthetic two-client review';
  // The member window hides the owner in some CI sessions, suspending its
  // periodic roster poll. Use the visible Refresh control after joining.
  await selectTeamArea(owner.page, 'members');
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-members-controls [aria-label="Mitglieder aktualisieren"]')?.checkVisibility()`),
    'owner member refresh');
  await owner.page.evaluate(`document.querySelector('.team-members-controls [aria-label="Mitglieder aktualisieren"]').click()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-members-list li')]
    .find((item) => item.checkVisibility() && item.textContent.includes('Member')))`), 'member in refreshed owner team roster');
  await openProjectView(owner.page, 'Kalender');
  await waitFor(() => owner.page.evaluate(`Boolean(document.querySelector('.calendar-head-actions .primary-button'))`), 'owner team calendar');
  await owner.page.evaluate(`document.querySelector('.calendar-head-actions .primary-button').click()`);
  await waitFor(() => owner.page.evaluate(`Boolean(document.querySelector('.team-calendar-detail input[type="date"]'))`),
    'owner team calendar form');
  try {
    // Clicking the field again only keeps its list open.
    await waitFor(() => owner.page.evaluate(`(() => {
      const field = document.querySelector('.appointment-people input');
      field?.focus(); field?.click();
      return [...document.querySelectorAll('.appointment-people [role="option"] bdi')].some((name) => name.textContent.includes('Member'));
    })()`), 'member in owner calendar roster', 15_000);
  } catch (reason) {
    const observed = await owner.page.evaluate(`({ hidden: document.hidden,
      roster: [...document.querySelectorAll('.appointment-people [role="option"]')].map((option) => option.textContent.trim()),
      errors: [...document.querySelectorAll('.team-members-overview [role="alert"], .team-workspace-page > [role="alert"]')]
        .map((item) => item.textContent.trim()) })`);
    let remoteRoster;
    try { remoteRoster = (await owner.page.evaluate(`window.studio.teamProjectMembers({
      workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)} })`))
      .map((item) => item.displayName); }
    catch (error) { remoteRoster = String(error); }
    throw new Error(`${reason.message} ${JSON.stringify({ observed, remoteRoster })}`);
  }
  await owner.page.evaluate(`(async () => {
    const root = document.querySelector('.team-calendar-detail');
    const inputs = root.querySelectorAll('input');
    const title = [...inputs].find((item) => item.maxLength === 160);
    const dates = root.querySelectorAll('input[type="date"]');
    const times = root.querySelectorAll('input[type="time"]');
    const agenda = root.querySelector('textarea');
    const card = [...root.querySelectorAll('select')].find((item) => [...item.options].some((option) => option.value === ${JSON.stringify(card.id)}));
    const participant = [...root.querySelectorAll('.appointment-people [role="option"]')]
      .find((option) => option.querySelector('bdi').textContent.includes('Member'));
    if (!title || dates.length !== 2 || times.length !== 2 || !agenda || !card || !participant)
      throw new Error('Team calendar fields or member roster are missing.');
    const now = new Date(); now.setHours(12, 0, 0, 0);
    const pad = (value) => String(value).padStart(2, '0');
    const day = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    const set = (field, value) => {
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype :
        field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    };
    set(title, ${JSON.stringify(meetingTitle)});
    set(dates[0], day); set(times[0], '12:00'); set(dates[1], day); set(times[1], '12:30');
    set(agenda, 'Review the shared card and agree on the next step.');
    set(card, ${JSON.stringify(card.id)});
    participant.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!root.querySelector('.appointment-people-box > ul')?.textContent.includes('Member')) throw new Error('The chosen member is not in the appointment.');
    root.querySelector('.team-calendar-actions .primary-button').click();
  })()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-calendar [role="status"]')
    ?.textContent.includes('Termin gespeichert') &&
    document.querySelector('.team-calendar-agenda')?.textContent.includes(${JSON.stringify(meetingTitle)})`),
  'owner meeting saved and shown in agenda');
  const agendaNotes = await owner.page.evaluate(`(() => {
    const look = (item) => { const style = getComputedStyle(item); return style.fontSize + ' ' + style.color; };
    const row = document.querySelector('.team-calendar-agenda li');
    return { time: look(row.querySelector('time')), kind: look(row.querySelector('small')), summary: look(document.querySelector('.team-calendar-agenda-head small')) };
  })()`);
  if (agendaNotes.kind !== agendaNotes.time || agendaNotes.summary !== agendaNotes.time)
    throw new Error(`The notes in the agenda of the team calendar do not look like its times: ${JSON.stringify(agendaNotes)}`);
  const month = await owner.page.evaluate(`({ end: Math.round(document.querySelector('.team-calendar-grid').getBoundingClientRect().bottom), window: innerHeight })`);
  if (month.end > month.window) throw new Error(`The last days of the month are below the window: ${JSON.stringify(month)}`);
  const calendarOwnerId = hosted.members.find((entry) => entry.role === 'owner')?.id;
  if (!calendarOwnerId) throw new Error('The calendar owner is unavailable.');
  const sharedMeeting = await owner.page.evaluate(`window.studio.teamCalendarEvents({
    expectedMemberId: ${JSON.stringify(calendarOwnerId)},
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then((calendar) => calendar.events.find((event) => event.title === ${JSON.stringify(meetingTitle)}))`);
  if (!sharedMeeting || sharedMeeting.cardId !== card.id || !sharedMeeting.participantIds.includes(joined.memberId))
    throw new Error('Owner calendar did not persist the card-linked member meeting.');
  if (calendarScreenshotPath) {
    await owner.page.evaluate(`(async () => {
      document.querySelector('.team-calendar')?.scrollIntoView({ block: 'start' });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return true;
    })()`);
    const screenshot = await owner.page.command('Page.captureScreenshot', { format: 'png' });
    writeFileSync(calendarScreenshotPath, Buffer.from(screenshot.data, 'base64'));
    process.stdout.write(`TEAM_CALENDAR_SCREENSHOT ${calendarScreenshotPath}\n`);
  }
  if (dstUiSmoke) {
    if (await owner.page.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone') !== 'Europe/Berlin')
      throw new Error('DST UI smoke requires the Electron renderer timezone Europe/Berlin (set TZ).');
    await owner.page.evaluate(`(async () => {
      document.querySelector('.calendar-head-actions .primary-button').click();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const inputs = document.querySelectorAll('.team-calendar-time input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const [index, time] of ['2026-10-25', '02:15', '2026-10-25', '02:45'].entries()) {
        setter.call(inputs[index], time);
        inputs[index].dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      document.querySelector('.team-calendar-detail')?.scrollIntoView({ block: 'center' });
    })()`);
    const choices = await owner.page.evaluate(`[...document.querySelectorAll('.team-calendar-time select')]
      .map((select) => ({ label: select.getAttribute('aria-label'),
        options: [...select.options].map((option) => ({ value: option.value, text: option.textContent })) }))`);
    if (choices.length !== 2 || choices[0].options[1]?.value !== '2026-10-25T00:15:00.000Z' ||
        choices[0].options[2]?.value !== '2026-10-25T01:15:00.000Z' ||
        choices[1].options[1]?.value !== '2026-10-25T00:45:00.000Z' ||
        choices[1].options[2]?.value !== '2026-10-25T01:45:00.000Z')
      throw new Error(`DST editor did not expose both exact instants: ${JSON.stringify(choices)}`);
    await owner.page.evaluate(`(async () => {
      const title = document.querySelector('.team-calendar-detail input[maxlength="160"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, 'Synthetic clock-change review');
      title.dispatchEvent(new Event('input', { bubbles: true }));
      const selects = document.querySelectorAll('.team-calendar-time select');
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      for (const [index, instant] of ['2026-10-25T00:15:00.000Z', '2026-10-25T01:45:00.000Z'].entries()) {
        setter.call(selects[index], instant);
        selects[index].dispatchEvent(new Event('change', { bubbles: true }));
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    })()`);
    const selected = await owner.page.evaluate(`({ title: document.querySelector('.team-calendar-detail input[maxlength="160"]')?.value,
      instants: [...document.querySelectorAll('.team-calendar-time select')].map((select) => select.value) })`);
    if (selected.title !== 'Synthetic clock-change review' ||
        selected.instants[0] !== '2026-10-25T00:15:00.000Z' ||
        selected.instants[1] !== '2026-10-25T01:45:00.000Z')
      throw new Error(`DST editor did not retain the selected occurrences: ${JSON.stringify(selected)}`);
    if (dstScreenshotDir) {
      mkdirSync(dstScreenshotDir, { recursive: true });
      const capture = async (name) => {
        const screenshot = await owner.page.command('Page.captureScreenshot', { format: 'png' });
        const path = join(dstScreenshotDir, name);
        writeFileSync(path, Buffer.from(screenshot.data, 'base64'));
        process.stdout.write(`DST_CALENDAR_SCREENSHOT ${path}\n`);
      };
      await capture('calendar-dst-light.png');
      await owner.page.command('Emulation.setDeviceMetricsOverride', {
        width: 760, height: 900, deviceScaleFactor: 1, mobile: false,
      });
      await owner.page.evaluate(`(async () => {
        document.querySelector('.team-calendar-detail')?.scrollIntoView({ block: 'center' });
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      })()`);
      const narrow = await owner.page.evaluate(`({ width: innerWidth,
        choices: [...document.querySelectorAll('.team-calendar-time select')].map((item) => {
          const rect = item.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: rect.width };
        }) })`);
      if (narrow.width !== 760 || narrow.choices.some((item) => item.width < 160 || item.left < 0 || item.right > narrow.width))
        throw new Error(`DST choice overflows narrow Electron viewport: ${JSON.stringify(narrow)}`);
      await capture('calendar-dst-light-narrow.png');
      await owner.page.evaluate(`document.querySelector('.theme-toggle').click()`);
      await waitFor(() => owner.page.evaluate(`document.documentElement.dataset.theme === 'dark'`), 'dark theme for DST editor');
      await capture('calendar-dst-dark-narrow.png');
      await owner.page.command('Emulation.clearDeviceMetricsOverride', {});
    }
    process.stdout.write('TEAM_CALENDAR_DST_UI_OK\n');
  }
  await openProjectView(member.page, 'Kalender');
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.calendar-head-actions [aria-label="Aktualisieren"]'))`),
    'member team calendar');
  await member.page.evaluate(`document.querySelector('.calendar-head-actions [aria-label="Aktualisieren"]').click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-calendar-agenda')
    ?.textContent.includes(${JSON.stringify(meetingTitle)})`), 'member sees owner meeting');
  const completedCard = await owner.page.evaluate(`window.studio.createCard({
    projectId: ${JSON.stringify(project.id)}, columnId: ${JSON.stringify(board.columns[0].id)},
    title: 'Synthetic completed team card', description: 'Explicit completion evidence.' })`);
  const completed = await owner.page.evaluate(`window.studio.setCardCompleted({
    id: ${JSON.stringify(completedCard.id)}, completed: true })`);
  if (!completed.completedAt) throw new Error('Host did not persist explicit card completion.');
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-calendar-agenda li.completed')]
    .find((item) => item.textContent.includes('Synthetic completed team card') &&
      item.textContent.includes('Erledigt')))`), 'member sees explicit card completion in team agenda', 20_000);
  const deniedCalendarWrite = await member.page.evaluate(`window.studio.saveTeamCalendarEvent({
    expectedMemberId: ${JSON.stringify(joined.memberId)},
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    eventId: null, expectedRevision: 0, mutationId: crypto.randomUUID(), kind: 'meeting',
    title: 'Denied member meeting', startsAt: ${JSON.stringify(sharedMeeting.startsAt)},
    endsAt: ${JSON.stringify(sharedMeeting.endsAt)}, timeZone: ${JSON.stringify(sharedMeeting.timeZone)},
    agenda: '', participantIds: [], cardId: null, cancelled: false,
  }).then(() => null, (reason) => String(reason?.message ?? reason))`);
  if (!deniedCalendarWrite?.includes('not permitted'))
    throw new Error(`Member unexpectedly wrote the shared calendar: ${deniedCalendarWrite}`);
  // A member with no local clone still receives a source-backed in-app reminder
  // for a confirmed, explicitly assigned team event.
  const reminderTitle = 'Synthetic member reminder';
  const upcoming = new Date(Date.now() + 10 * 60_000);
  const reminderEvent = await owner.page.evaluate(`window.studio.saveTeamCalendarEvent({
    expectedMemberId: ${JSON.stringify(calendarOwnerId)},
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    eventId: null, expectedRevision: 0, mutationId: crypto.randomUUID(), kind: 'review',
    title: ${JSON.stringify(reminderTitle)}, startsAt: ${JSON.stringify(upcoming.toISOString())},
    endsAt: ${JSON.stringify(new Date(upcoming.getTime() + 30 * 60_000).toISOString())},
    timeZone: 'UTC', agenda: 'Synthetic review agenda', participantIds: [${JSON.stringify(joined.memberId)}],
    cardId: ${JSON.stringify(card.id)}, cancelled: false,
  })`);
  if (reminderEvent.event.title !== reminderTitle) throw new Error('Owner reminder event was not stored.');
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.notification-trigger'))`), 'member notification bell');
  await member.page.evaluate(`document.querySelector('.notification-trigger').click()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.notification-reminder-open')]
    .find((button) => button.textContent.includes(${JSON.stringify(reminderTitle)})))`),
  'member receives authorized meeting reminder', 20_000);
  await member.page.evaluate(`([...document.querySelectorAll('.notification-reminder-open')]
    .find((button) => button.textContent.includes(${JSON.stringify(reminderTitle)}))).click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-calendar-detail input[maxlength="160"]')
    ?.value === ${JSON.stringify(reminderTitle)}`), 'member opens exact reminder source');
  }
  // The host commits planning from its real Board card editor. The invited
  // editor must see the same canonical fields but cannot bypass approval rights.
  const sharedPlanningArea = 'Synthetic product area';
  const sharedNextStep = 'Review the next synthetic task';
  await openProjectView(owner.page, 'Board');
  await waitFor(() => owner.page.evaluate(`Boolean(document.querySelector(${JSON.stringify(`#board-card-${card.id}`)}))`),
    'host card on normal Board before planning', 20_000);
  await owner.page.evaluate(`document.querySelector(${JSON.stringify(`#board-card-${card.id}`)}).click()`);
  await waitFor(() => owner.page.evaluate(`Boolean(document.querySelector('.card-drawer .card-planning-editor input'))`),
    'host planning editor', 15_000);
  await owner.page.evaluate(`(async () => {
    const form = document.querySelector('.card-drawer .card-planning-editor');
    const area = form.querySelectorAll('input')[0];
    const step = form.querySelectorAll('input')[1];
    if (!area || !step) throw new Error('Shared planning inputs are missing.');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(area, ${JSON.stringify(sharedPlanningArea)});
    area.dispatchEvent(new Event('input', { bubbles: true }));
    setter.call(step, ${JSON.stringify(sharedNextStep)});
    step.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const save = form.querySelector('button[type="submit"]');
    if (!save || save.disabled) throw new Error('Host planning save is not available.');
    save.click();
  })()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.card-planning-editor [role="status"]')
    ?.textContent.includes('Planung gespeichert')`), 'host planning saved', 20_000);
  const canonicalPlanning = await owner.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then((board) => board.cards.find((item) => item.id === ${JSON.stringify(card.id)}))`);
  if (canonicalPlanning?.planningArea !== sharedPlanningArea || canonicalPlanning?.nextStep !== sharedNextStep)
    throw new Error(`Host planning did not reach the canonical Board: ${JSON.stringify(canonicalPlanning)}`);
  await openOwnerDraft(owner.page, card);
  const linkedPlanBox = await owner.page.evaluate(`window.studio.createWhiteboardNode({
    projectId: ${JSON.stringify(project.id)}, title: 'Synthetic linked plan', x: 620, y: 380,
    reference: { kind: 'card', cardId: ${JSON.stringify(card.id)} }, planState: 'accepted'
  })`);
  await selectTeamArea(member.page, 'members');
  await selectTeamArea(owner.page, 'members');
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-members-list li')]
    .find((item) => item.checkVisibility() && item.querySelector('.team-member-identity strong')?.textContent === 'Member' &&
      item.querySelector('.team-member-evidence')?.textContent.includes('Online · Team')))`), 'guest team-page location', 15_000);
  await openMemberBoard(member.page);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})))`),
    'host card on the member main board');
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)}) &&
      item.textContent.includes(${JSON.stringify(sharedPlanningArea)}) &&
      item.textContent.includes(${JSON.stringify(sharedNextStep)})))`),
    'owner planning visible on member Board', 20_000);
  await member.page.evaluate(`([...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)}))).click()`);
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.remote-team-card-detail .team-card-plan-links button'))`),
    'member card links to the shared plan box', 20_000);
  await member.page.evaluate(`document.querySelector('.remote-team-card-detail .team-card-plan-links button').click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-wb-inspector h4')?.textContent.includes('Verknüpfte Aufgabe') &&
    document.querySelector('.team-wb-inspector input')?.value === ${JSON.stringify(card.title)} &&
    [...document.querySelectorAll('.team-wb-node')].some((item) => item.getAttribute('data-id') === ${JSON.stringify(linkedPlanBox.id)} ||
      item.closest('[data-id]')?.getAttribute('data-id') === ${JSON.stringify(linkedPlanBox.id)})`),
    'member opens the exact shared plan box from the canonical card', 20_000);
  // Two independent Electron profiles edit different fields of the same draft.
  // Require the member's X edit to arrive while the owner's text is still local.
  await openTeamWhiteboard(owner.page);
  const cardsBeforeDraft = await owner.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then((shared) => shared.cards.length)`);
  const sharedBoxTitle = 'Synthetic concurrent draft box';
  const localText = 'Owner text stays local while Member moves this draft.';
  const ownerText = localText + ' A text-only edit follows.';
  await waitFor(() => owner.page.evaluate(`(() => {
    const add = document.querySelector('.team-wb-toolbar .team-wb-tool-add:not(:disabled)');
    if (!add?.checkVisibility()) return false;
    add.click();
    return true;
  })()`), 'enabled Whiteboard add tool');
  await waitFor(() => owner.page.evaluate(`(() => {
    const tool = [...document.querySelectorAll('.team-wb-tool-palette button')]
      .find((button) => button.textContent.trim() === 'Box');
    if (!tool?.checkVisibility() || tool.disabled) return false;
    tool.click();
    return true;
  })()`), 'enabled draft box tool');
  // Let the new box autosave. A delayed requestSubmit can hit a reused
  // form after the editor has already switched from creation to editing.
  await waitFor(() => owner.page.evaluate(`(() => {
    const form = document.querySelector('.team-wb-inspector form');
    const title = form?.querySelector('input');
    if (!document.querySelector('.team-wb-new-draft') || !form?.querySelector('h4')?.textContent.includes('Box') ||
      !(title instanceof HTMLInputElement) || title.disabled || title.value) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, ${JSON.stringify(sharedBoxTitle)});
    title.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`), 'new draft box title input');
  const sharedDraftBox = await waitFor(() => owner.page.evaluate(`window.studio.teamWhiteboard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then((snapshot) => snapshot.nodes.find((node) => node.title === ${JSON.stringify(sharedBoxTitle)}))`),
  'owner-created shared draft box', 20_000);
  if (sharedDraftBox.planState !== 'draft' || sharedDraftBox.reference !== null)
    throw new Error('The new shared box was implicitly accepted as a task.');
  const memberX = sharedDraftBox.x === 428 ? 429 : 428;
  const pages = { owner: owner.page, member: member.page };
  await waitForDraftEditors(waitFor, pages, sharedDraftBox);
  const editDraft = (page, action, value) => page.evaluate(
    `(${editTeamWhiteboardDraft})(${JSON.stringify({ action, title: sharedBoxTitle, value })})`);
  const savedBox = (page, description, label) => waitFor(() => page.evaluate(`window.studio.teamWhiteboard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then((snapshot) => snapshot.nodes.find((node) => node.id === ${JSON.stringify(sharedDraftBox.id)} &&
    node.x === ${memberX} && node.title === ${JSON.stringify(sharedBoxTitle)} &&
    node.description === ${JSON.stringify(description)} && node.planState === 'draft' && node.reference === null))`),
  label, 20_000);
  await editDraft(owner.page, 'hold-text', localText);
  await editDraft(member.page, 'position', memberX);
  await savedBox(member.page, sharedDraftBox.description, 'member X confirmed before the owner text');
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-wb-coordinates input[type="number"]')?.value === ${JSON.stringify(String(memberX))} &&
    document.querySelector('.team-wb-inspector input')?.value === '' &&
    document.querySelector('.team-wb-inspector textarea')?.value === ${JSON.stringify(localText)}`),
  'foreign X update beside unsaved local text', 20_000);
  await editDraft(owner.page, 'restore-title', localText);
  await savedBox(owner.page, localText, 'both draft fields confirmed after concurrent autosave');
  // Also exercise a normal text-only autosave, without title input or submit.
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-wb-inspector form .team-wb-save-status')?.textContent
    .includes('Alle Änderungen gespeichert') && document.querySelector('.team-wb-inspector textarea')?.value === ${JSON.stringify(localText)}`),
  'owner received the merged draft');
  await editDraft(owner.page, 'text', ownerText);
  const finalDraft = await savedBox(owner.page, ownerText, 'text-only autosave retained the member position');
  for (const profile of [owner, member]) {
    await profile.page.reload();
    await selectProject(profile.page, project.id, profile === owner ? null : hosted.workspaceId);
    await openTeamWhiteboard(profile.page);
    await waitFor(() => profile.page.evaluate(`Boolean([...document.querySelectorAll('.team-wb-node')]
      .find((node) => node.dataset.id === ${JSON.stringify(sharedDraftBox.id)} &&
        node.textContent.includes(${JSON.stringify(sharedBoxTitle)}) &&
        node.textContent.includes(${JSON.stringify(ownerText)})))`),
    'persisted same draft box in independent profile', 20_000);
  }
  await waitForDraftEditors(waitFor, pages, finalDraft);
  const cardsAfterDraft = await owner.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then((shared) => shared.cards.length)`);
  if (cardsAfterDraft !== cardsBeforeDraft) throw new Error('Concurrent Whiteboard edits implicitly changed accepted cards.');
  process.stdout.write('TEAM_WHITEBOARD_TWO_PROFILE_FIELDS_OK\n');
  await openOwnerDraft(owner.page, card);
  await openMemberBoard(member.page);
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.remote-team-board .board-layout-switch'))`),
    'member returns to the shared Board from the plan box', 20_000);
  await member.page.evaluate(`([...document.querySelectorAll('.remote-team-board .board-layout-switch button')]
    .find((button) => button.textContent.trim() === 'Tabelle')).click()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.remote-team-board .team-planner-table tr')]
    .find((row) => row.textContent.includes(${JSON.stringify(card.title)}) &&
      row.textContent.includes(${JSON.stringify(sharedNextStep)})))`),
    'same canonical planning visible in member table', 20_000);
  await member.page.evaluate(`([...document.querySelectorAll('.remote-team-board .board-group-switch button')]
    .find((button) => button.textContent.trim() === 'Spalte')).click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.remote-team-board .team-planner-table-group h3')
    ?.textContent.includes('To Do')`), 'member table grouped by work stage');
  await member.page.evaluate(`(() => {
    const select = document.querySelector('.remote-team-board select[aria-label="Teamaufgaben sortieren"]');
    if (!select) throw new Error('Team table sort control is missing.');
    select.value = 'due';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.remote-team-board .team-planner-table-note')
    ?.textContent.includes('Board- und Agentenreihenfolge bleiben unverändert')`), 'member due sort is view only');
  await member.page.evaluate(`(() => {
    const select = document.querySelector('.remote-team-board select[aria-label="Teamkarten nach Verantwortung filtern"]');
    if (!select) throw new Error('Shared Board assignee filter is missing.');
    select.value = 'unassigned';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  // The full smoke creates another unassigned, completed card before this
  // check. Compare the rendered result with the authenticated coordinator
  // snapshot instead of assuming the planning-only fixture has one card.
  const expectedUnassigned = await member.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then((shared) => shared.cards.filter((item) => item.assigneeMemberId === null).map((item) => item.id))`);
  if (!expectedUnassigned.includes(card.id) || expectedUnassigned.length === 0)
    throw new Error(`Synthetic shared card is missing from unassigned coordinator results: ${JSON.stringify(expectedUnassigned)}`);
  await waitFor(() => member.page.evaluate(`(() => {
    const expected = ${JSON.stringify(expectedUnassigned)};
    const rows = [...document.querySelectorAll('.remote-team-board .team-planner-table tr[data-card-id]')]
      .map((row) => row.dataset.cardId);
    return document.querySelector('.remote-team-board .board-filter-count')?.textContent.includes(expected.length + ' Treffer')
      && JSON.stringify(rows.sort()) === JSON.stringify([...expected].sort());
  })()`), 'personal assignee filter on shared table');
  await member.page.command('Emulation.setDeviceMetricsOverride', {
    width: 430, height: 800, deviceScaleFactor: 1, mobile: false,
  });
  const narrowToolbar = await member.page.evaluate(`(() => {
    const selectors = ['.board-search', '.remote-team-assignee-filter', '.board-group-switch',
      '.board-table-sort:not(.remote-team-assignee-filter)', '.board-filter-count', '.board-filters > .text-button'];
    const controls = selectors.map((selector) => {
      const element = document.querySelector('.remote-team-board ' + selector);
      const rect = element?.getBoundingClientRect();
      return { selector, left: rect?.left, right: rect?.right, top: rect?.top, bottom: rect?.bottom, width: rect?.width };
    });
    return { viewport: innerWidth, controls };
  })()`);
  const overlapping = narrowToolbar.controls.some((first, index) => narrowToolbar.controls.slice(index + 1).some((second) =>
    first.right > second.left + 1 && second.right > first.left + 1 &&
    first.bottom > second.top + 1 && second.bottom > first.top + 1));
  if (narrowToolbar.viewport !== 430 || narrowToolbar.controls.some((item) =>
    !Number.isFinite(item.left) || item.width < 40 || item.left < 0 || item.right > narrowToolbar.viewport + 1) || overlapping)
    throw new Error(`Shared Board table toolbar overlaps at 430 CSS px: ${JSON.stringify(narrowToolbar)}`);
  await member.page.evaluate(`([...document.querySelectorAll('.remote-team-board .board-layout-switch button')]
    .find((button) => button.textContent.trim() === 'Kanban')).click()`);
  await waitFor(() => member.page.evaluate(`(() => {
    const expected = ${JSON.stringify(expectedUnassigned)};
    const wraps = [...document.querySelectorAll('.remote-team-board .board-card-wrap[data-card-id]')];
    const shown = wraps.map((item) => item.dataset.cardId);
    return document.querySelector('.remote-team-board select[aria-label="Teamkarten nach Verantwortung filtern"]')?.value === 'unassigned'
      && JSON.stringify(shown.sort()) === JSON.stringify([...expected].sort())
      && wraps.some((item) => item.textContent.includes(${JSON.stringify(card.title)}));
  })()`), 'same assignee filter on shared Kanban');
  await member.page.evaluate(`(() => {
    const select = document.querySelector('.remote-team-board select[aria-label="Teamkarten nach Verantwortung filtern"]');
    select.value = 'all';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await member.page.command('Emulation.clearDeviceMetricsOverride', {});
  const deniedPlanningWrite = await member.page.evaluate(`window.studio.setTeamCardPlanning({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)}, planningArea: 'Member override', nextStep: null,
    expectedRevision: ${canonicalPlanning.revision}, mutationId: crypto.randomUUID()
  }).then(() => null, (reason) => String(reason?.message ?? reason))`);
  if (!deniedPlanningWrite || !(/Only a project owner or admin|not permitted/i).test(deniedPlanningWrite))
    throw new Error(`Member unexpectedly applied shared planning: ${deniedPlanningWrite}`);
  await member.page.reload();
  await selectProject(member.page, project.id, hosted.workspaceId);
  await openMemberBoard(member.page);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)}) &&
      item.textContent.includes(${JSON.stringify(sharedPlanningArea)}) &&
      item.textContent.includes(${JSON.stringify(sharedNextStep)})))`),
    'shared planning still visible after member reload', 20_000);
  await member.page.evaluate(`[...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})).click()`);
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".remote-team-card-detail .team-card-draft textarea:not(:disabled)"))'),
    'shared card editor on member main board');
  const memberPlanning = await member.page.evaluate(`(() => {
    const planning = document.querySelector('.remote-team-card-detail .team-card-planning');
    return { area: planning?.querySelector('.team-card-fact dd')?.textContent,
      step: document.querySelector('.remote-team-card-detail .remote-card-next')?.textContent,
      controls: planning?.querySelectorAll('input, textarea, button').length };
  })()`);
  if (memberPlanning.area !== sharedPlanningArea || !memberPlanning.step?.includes(sharedNextStep) || memberPlanning.controls !== 0)
    throw new Error(`Member planning drawer is not a read-only canonical view: ${JSON.stringify(memberPlanning)}`);
  // Rolled down, the tabs stay at the upper edge of the card. In a gap above them its text would show again.
  const memberTabs = await member.page.evaluate(`(async () => {
    const card = document.querySelector('.remote-team-card-detail');
    const settled = () => new Promise((resolve) => setTimeout(resolve, 400));
    await settled();
    // Low enough to scroll, however little the card has to say.
    card.style.height = '260px';
    card.scrollTop = card.scrollHeight;
    await settled();
    const tabs = card.querySelector('.card-tabs-bar').getBoundingClientRect(), edge = card.getBoundingClientRect().top;
    const result = { rolled: Math.round(card.scrollTop), edge, tabs: tabs.top,
      covered: Boolean(document.elementFromPoint(tabs.left + 30, edge + 4)?.closest('.card-tabs-bar')) };
    card.style.height = '';
    card.scrollTop = 0;
    return result;
  })()`);
  if (memberTabs.rolled < 40 || !memberTabs.covered) throw new Error(`Shared card shows its text above the tabs: ${JSON.stringify(memberTabs)}`);
  const proposedStep = 'Confirm the shared plan with the team';
  await member.page.evaluate(`(() => {
    const form = document.querySelector('.remote-team-card-detail .team-planning-requests form');
    const step = form?.querySelector('input[aria-label="Vorgeschlagener nächster Schritt"]');
    const reason = form?.querySelector('textarea[aria-label="Begründung des Planungsvorschlags"]');
    if (!step || !reason) throw new Error('Member planning proposal form is missing.');
    const set = (element, value) => {
      const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set(step, ${JSON.stringify(proposedStep)});
    set(reason, 'The next shared action should be explicit before work starts.');
    form.querySelector('button[type="submit"]').click();
  })()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-planning-requests .inline-note[role="status"]')
    ?.textContent.includes('Vorschlag eingereicht')`), 'member proposal saved through the card drawer', 20_000);
  const planningProposal = await owner.page.evaluate(`window.studio.teamCardPlanningRequests({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) => item.nextStep === ${JSON.stringify(proposedStep)}))`);
  if (!planningProposal || planningProposal.status !== 'pending')
    throw new Error('Member proposal did not reach the owner coordinator.');
  await owner.page.command('Page.bringToFront');
  await openDecision(owner.page, card, planningProposal.id);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}) &&
      [...item.querySelectorAll('button')].some((button) => button.textContent.includes('Übernehmen'))))`),
  'owner sees member planning proposal in the team card drawer', 20_000);
  await owner.page.evaluate(`(() => {
    const request = [...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
      .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}));
    const accept = [...request.querySelectorAll('button')].find((button) => button.textContent.includes('Übernehmen'));
    if (!accept || accept.disabled) throw new Error('Owner cannot approve the visible proposal.');
    accept.click();
  })()`);
  await waitFor(() => owner.page.evaluate(`[...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-requests .inline-note[role="status"]')]
    .some((item) => item.checkVisibility() && item.textContent.includes('Vorschlag übernommen'))`), 'owner approved proposal through the visible UI', 20_000);
  await member.page.command('Page.bringToFront');
  await waitFor(() => member.page.evaluate(`document.querySelector('.remote-team-card-detail .remote-card-next')
    ?.textContent.includes(${JSON.stringify(proposedStep)})`), 'accepted member planning visible on the canonical card', 20_000);
  const memberProposalHistory = await member.page.evaluate(`window.studio.teamCardPlanningRequests({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)} })`);
  if (!memberProposalHistory.some((item) => item.id === planningProposal.id && item.status === 'accepted'))
    throw new Error('Member did not receive the accepted planning decision.');
  if (planningOnly) {
    process.stdout.write('TEAM_PLANNING_TWO_PROCESS_SMOKE_OK\n');
  } else {
  const memberCardPresence = `window.studio.teamProjectPresence({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)} }).then((members) => members.some((item) =>
      item.displayName === 'Member' && item.view === 'board' && item.cardId === ${JSON.stringify(card.id)}))`;
  await waitFor(() => owner.page.evaluate(memberCardPresence), 'member opened card presence on host', 15_000);
  await member.page.evaluate(`document.querySelector('.remote-team-card-detail button[aria-label="Karte schließen"]').click()`);
  await waitFor(() => owner.page.evaluate(`window.studio.teamProjectPresence({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)} }).then((members) => members.some((item) =>
      item.displayName === 'Member' && item.view === 'board' && !item.cardId))`),
  'member card presence cleared while board remains open', 15_000);
  await member.page.evaluate(`[...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})).click()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-card-presence')?.textContent.includes('Member') &&
    document.querySelector('.team-card-presence')?.textContent.includes('Owner')`), 'two-client live presence', 15_000);
  await selectTeamArea(owner.page, 'members');
  await waitFor(() => owner.page.evaluate(`Boolean(document.querySelector('.team-members-list')?.textContent.includes('Owner') &&
    [...document.querySelectorAll('.team-members-list li')].find((item) =>
      item.checkVisibility() && item.querySelector('.team-member-identity strong')?.textContent === 'Member' &&
      item.querySelector('.team-member-evidence')?.textContent.includes('Online · Board')))`), 'two-client project view locations', 15_000);
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('button[aria-label="Team · Aktuell hier: Owner"] .nav-presence'))`),
    'owner location in member navigation', 15_000);

  await openOwnerDraft(owner.page, card);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-card-draft textarea:not(:disabled)')?.checkVisibility()`),
    'owner draft still available after checking presence');
  await typeDraft(owner.page, 'Owner idea. ');
  await waitForText(member.page, 'Owner idea.');
  await typeDraft(member.page, 'Member addition. ');
  await waitForText(owner.page, 'Member addition.');
  const memberCursor = await member.page.evaluate(`(() => {
    const field = document.querySelector('.team-card-draft textarea');
    const index = field?.value.indexOf('Member addition.');
    if (!(field instanceof HTMLTextAreaElement) || index < 0) throw new Error('Member text is not ready for cursor check.');
    field.focus(); field.setSelectionRange(index, index);
    return index;
  })()`);
  await owner.page.evaluate(`(() => {
    const field = document.querySelector('.team-card-draft textarea');
    if (!(field instanceof HTMLTextAreaElement)) throw new Error('Owner draft is unavailable.');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(field, 'Lead. ' + field.value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitForText(member.page, 'Lead. ');
  const shiftedCursor = await member.page.evaluate(`(() => {
    const field = document.querySelector('.team-card-draft textarea');
    return field instanceof HTMLTextAreaElement ? field.selectionStart : -1;
  })()`);
  if (shiftedCursor !== memberCursor + 'Lead. '.length)
    throw new Error(`Member cursor did not follow its text after a live insertion: ${memberCursor} -> ${shiftedCursor}`);
  await member.page.evaluate(`(() => {
    const field = document.querySelector('.team-card-draft textarea');
    if (!(field instanceof HTMLTextAreaElement)) throw new Error('Member draft is unavailable.');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(field, field.value.slice(0, field.selectionStart) + 'Shared ' + field.value.slice(field.selectionEnd));
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitForText(owner.page, 'Shared Member addition.');
  const saved = await owner.page.evaluate(`window.studio.teamCardDraft({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} })`);
  if (draftText(saved) !== 'Lead. Owner idea. Shared Member addition. ') {
    throw new Error('The two clients did not save both draft edits.');
  }
  const accepted = await owner.page.evaluate(`window.studio.snapshot(${JSON.stringify(project.id)})`);
  if (accepted.cards.find((item) => item.id === card.id)?.description !== card.description) {
    throw new Error('A shared draft changed the accepted card.');
  }

  // The host must be able to join the same live draft from the regular Board card drawer.
  await openOwnerDraft(owner.page, card);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.card-drawer .team-card-draft textarea')?.value.includes('Member addition.') &&
    document.querySelector('.card-drawer .team-card-presence')?.textContent.includes('Member')`),
  'shared draft and member presence in host card drawer', 15_000);
  await navigateTeam(owner.page);
  await openOwnerDraft(owner.page, card);

  if (!existsSync(join(owner.profile, 'team-secret-key.bin')) ||
    !existsSync(join(owner.profile, 'team-connections.bin'))) {
    throw new Error('The protected team key and connection were not both durable before owner exit.');
  }
  await stop(owner, crashOwner);
  owner = null;
  try {
    // The card says it once. The line about who is here goes, because nobody knows it any more.
    await waitFor(() => member.page.evaluate(`document.querySelector('.remote-team-board-error')?.textContent.includes('Verbindung unterbrochen') &&
      !document.querySelector('.team-card-presence')`),
      'member disconnect after owner exit', 30_000);
  } catch (error) {
    const state = await member.page.evaluate(`({ presence: document.querySelector('.team-card-presence')?.textContent,
      editor: Boolean(document.querySelector('.team-card-draft textarea')),
      boardError: document.querySelector('.remote-team-board-error')?.textContent,
      body: document.body.textContent.slice(-700) })`);
    throw new Error(`${error.message}: ${JSON.stringify(state)}`);
  }
  await typeDraft(member.page, 'Offline member idea. ');
  await waitFor(() => member.page.evaluate(`window.studio.pendingTeamCardDraftUpdates({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} }).then((items) => items.length === 1)`),
    'encrypted pending member edit');
  owner = await launch('owner');
  await selectProject(owner.page, project.id);
  await openOwnerDraft(owner.page, card);
  try { await waitForText(owner.page, 'Offline member idea.'); }
  catch (error) {
    const memberState = await member.page.evaluate(`(async () => ({
      status: document.querySelector('.team-card-draft')?.textContent.slice(0, 400),
      boardError: document.querySelector('.remote-team-board-error')?.textContent,
      boardCards: document.querySelectorAll('.remote-team-board .task-card').length,
      selected: document.querySelector('.remote-team-board .task-card[aria-pressed="true"]')?.textContent,
      pending: (await window.studio.pendingTeamCardDraftUpdates({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
        projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} })).length
    }))()`);
    throw new Error(`${error.message}; member=${JSON.stringify(memberState)}`);
  }
  await waitFor(() => member.page.evaluate(`window.studio.pendingTeamCardDraftUpdates({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} }).then((items) => items.length === 0)`),
    'outbox replay after coordinator restart', 25_000);
  const afterRestart = await owner.page.evaluate(`window.studio.teamCardDraft({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)}, cardId: ${JSON.stringify(card.id)} })`);
  if (afterRestart.revision !== saved.revision + 1 || !draftText(afterRestart).includes('Offline member idea.')) {
    throw new Error('The offline update was lost or duplicated after a real owner-process restart.');
  }
  // One second Electron profile brings its own checkout and CLI. Only the
  // synthetic member profile database is seeded; no production IPC bypasses
  // the normal folder picker or coordinator authorization.
  await owner.page.evaluate(`window.studio.setTeamCapabilityGrant({ projectId: ${JSON.stringify(project.id)},
    memberId: ${JSON.stringify(joined.memberId)}, capability: 'start_agent', grant: true })`);
  const memberDb = new Database(join(member.profile, 'studio.sqlite'));
  try {
    memberDb.prepare(`INSERT INTO team_member_checkouts_by_member (workspace_id, project_id, member_id, checkout_path)
      VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, project_id, member_id) DO UPDATE SET checkout_path = excluded.checkout_path`)
      .run(hosted.workspaceId, project.id, joined.memberId, memberCheckoutPath);
  } finally { memberDb.close(); }
  const fakeAgent = await member.page.evaluate(`window.studio.saveAgent({ name: 'Synthetic member CLI', kind: 'custom',
    command: ${JSON.stringify(process.execPath)}, args: [${JSON.stringify(agentScriptPath)}, '{prompt}'],
    model: null, enabled: true })`);
  await member.page.evaluate(`document.querySelector('.remote-team-card-detail button[aria-label="Karte schließen"]').click()`);
  await member.page.evaluate(`[...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})).click()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.remote-member-worker-agent option')]
    .find((option) => option.value === ${JSON.stringify(fakeAgent.id)})) &&
    document.querySelector('.remote-member-worker .team-agent-setup')?.textContent.includes('member-code') &&
    document.querySelector('.remote-member-worker-agent select')?.value === '' &&
    document.querySelector('.remote-member-worker-actions .primary-button')?.disabled`),
  'member-owned CLI and checkout after authorization', 20_000);
  await member.page.evaluate(`(() => { const select = document.querySelector('.remote-member-worker-agent select');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, ${JSON.stringify(fakeAgent.id)}); select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.remote-member-worker-agent select')?.value ===
    ${JSON.stringify(fakeAgent.id)} && Boolean(document.querySelector('.remote-member-worker-actions .primary-button:not(:disabled)'))`),
  'selected local CLI ready for a member start', 20_000);
  await member.page.evaluate(`document.querySelector('.remote-member-worker-actions .primary-button').click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.remote-member-worker-output')
    ?.textContent.includes('read synthetic project')`), 'member CLI output in the card', 20_000);
  await member.page.evaluate(`document.querySelector('.remote-team-card-detail button[aria-label="Karte schließen"]').click()`);
  await member.page.evaluate(`document.querySelector('.remote-team-board .board-filters .text-button')?.click()`);
  const openMemberActivity = () => waitFor(() => member.page.evaluate(`(() => {
    const toggle = document.querySelector('.team-member-activity-dock .board-session-toggle');
    if (!toggle?.checkVisibility()) return false;
    if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
    return true;
  })()`), 'open member activity on the Board', 20_000);
  await openMemberActivity();
  try {
    await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.team-member-activity-open-log'))`),
      'member activity after closing the card', 20_000);
  } catch (error) {
    const state = await member.page.evaluate(`({ board: document.querySelector('.remote-team-board')?.textContent.slice(-700),
      dock: document.querySelector('.team-member-activity-dock')?.textContent,
      open: Boolean(document.querySelector('.remote-team-card-detail')) })`);
    throw new Error(`${error.message}: ${JSON.stringify(state)}`);
  }
  await member.page.evaluate(`document.querySelector('.team-member-activity-open-log').click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-member-activity-log pre')
    ?.textContent.includes('edit src/member-result.txt')`), 'local CLI transcript in the shared Board dock', 20_000);
  await navigateTeam(member.page);
  await openMemberBoard(member.page);
  await openMemberActivity();
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.team-member-activity-open-log'))`),
    'local CLI activity after leaving and returning to the shared Board', 20_000);
  await member.page.evaluate(`[...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})).click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.remote-member-worker-agent select')?.value ===
    ${JSON.stringify(fakeAgent.id)}`), 'local CLI choice after leaving and returning to the shared Board', 20_000);
  await member.page.evaluate(`document.querySelector('.remote-team-card-detail button[aria-label="Karte schließen"]').click()`);
  await member.page.evaluate(`document.querySelector('.team-member-activity-open-log').click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-member-activity-log pre')
    ?.textContent.includes('edit src/member-result.txt')`), 'restored local CLI transcript after navigation', 20_000);
  const memberRun = await waitFor(() => member.page.evaluate(`window.studio.teamMemberRunForCard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)} }).then((run) => run?.state === 'succeeded' ? run : null)`),
  'confirmed member CLI result', 20_000);
  if (memberRun?.actorId !== joined.memberId || memberRun.state !== 'succeeded' ||
    !memberRun.changedPaths.includes('src/member-result.txt')) {
    throw new Error(`Member-owned CLI did not produce a confirmed, scoped result: ${JSON.stringify(memberRun)}`);
  }
  const offlineCard = await owner.page.evaluate(`window.studio.createCard({ projectId: ${JSON.stringify(project.id)},
    columnId: ${JSON.stringify(board.columns[0].id)}, title: 'Finish while host is offline',
    description: 'Synthetic worker recovery check.' })`);
  const releaseFile = join(root, 'release-offline-worker');
  const launchCountFile = join(root, 'offline-worker-launches');
  writeFileSync(agentScriptPath, `const fs = require('node:fs');
    fs.appendFileSync(${JSON.stringify(launchCountFile)}, 'start\\n');
    process.stdout.write('offline worker started\\n');
    const timer = setInterval(() => {
      if (!fs.existsSync(${JSON.stringify(releaseFile)})) return;
      fs.mkdirSync('src', { recursive: true });
      fs.writeFileSync('src/offline-result.txt', 'finished while host was away\\n');
      process.stdout.write('offline worker finished\\n');
      clearInterval(timer);
    }, 25);`);
  await member.page.evaluate(`document.querySelector('.remote-team-board .board-filters .text-button')?.click()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(offlineCard.title)})))`),
  'second shared card for offline worker', 20_000);
  await member.page.evaluate(`[...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(offlineCard.title)})).click()`);
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.remote-member-worker-actions .primary-button:not(:disabled)'))`),
    'second member-owned start', 20_000);
  const safePause = await owner.page.evaluate(`window.studio.setProjectRunPause({ projectId: ${JSON.stringify(project.id)}, paused: true })`);
  if (safePause.state !== 'paused') throw new Error(`An idle project did not reach safe pause: ${JSON.stringify(safePause)}`);
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.remote-team-board-pause')
    ?.textContent.includes('Projekt sicher angehalten') &&
    document.querySelector('.remote-member-worker-actions .primary-button:disabled'))`),
  'member board reflects owner safe pause', 20_000);
  const pauseError = await member.page.evaluate(`window.studio.startTeamMemberAgent({
    expectedMemberId: ${JSON.stringify(joined.memberId)},
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(offlineCard.id)}, expectedRevision: 0,
    agentId: document.querySelector('.remote-member-worker-agent select').value,
  }).then(() => null, (reason) => String(reason?.message ?? reason))`);
  if (!pauseError?.includes('sicher angehalten')) throw new Error(`Member start was not rejected by host pause: ${pauseError}`);
  if (existsSync(launchCountFile)) throw new Error('A member CLI started while the project was safely paused.');
  const resumed = await owner.page.evaluate(`window.studio.setProjectRunPause({ projectId: ${JSON.stringify(project.id)}, paused: false })`);
  if (resumed.state !== 'active') throw new Error('The owner could not resume the idle project after a rejected member start.');
  await waitFor(() => member.page.evaluate(`Boolean(document.querySelector('.remote-member-worker-actions .primary-button:not(:disabled)'))`),
    'member worker ready after owner resume', 20_000);
  await member.page.evaluate(`document.querySelector('.remote-member-worker-actions .primary-button').click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.remote-member-worker-output')
    ?.textContent.includes('offline worker started')`), 'offline worker process started', 20_000);
  const offlineRun = await waitFor(() => member.page.evaluate(`window.studio.teamMemberRunForCard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(offlineCard.id)} }).then((run) => run?.state === 'running' ? run : null)`),
  'coordinator confirmed running worker before outage', 20_000);
  await stop(owner, true);
  owner = null;
  // Electron may leave the member test window hidden, which intentionally
  // suspends background polling. Exercise the visible manual refresh path.
  await member.page.evaluate(`document.querySelector('.remote-team-board .board-filters .text-button')?.click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.remote-team-board-error')
    ?.textContent.includes('Verbindung unterbrochen')`), 'offline Board while worker continues', 20_000);
  const offlineView = await member.page.evaluate(`({ draft: Boolean(document.querySelector('.remote-team-card-detail .team-card-draft')),
    stop: Boolean([...document.querySelectorAll('.remote-member-worker-actions button')]
      .find((button) => button.textContent === 'Stoppen')),
    startDisabled: document.querySelector('.remote-member-worker-actions .primary-button')?.disabled })`);
  if (!offlineView.draft || !offlineView.stop || offlineView.startDisabled !== true) {
    throw new Error(`Offline Board lost the draft or local worker stop control: ${JSON.stringify(offlineView)}`);
  }
  writeFileSync(releaseFile, 'go');
  await waitFor(() => member.page.evaluate(`window.studio.pendingTeamMemberReportForCard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(offlineCard.id)} }).then((item) => item?.runId === ${JSON.stringify(offlineRun.id)})`),
  'protected final report retained while coordinator is offline', 20_000);
  if (restartMemberBeforeReconnect) {
    await stop(member, true);
    member = await launch('member');
    const retained = await member.page.evaluate(`window.studio.pendingTeamMemberReportForCard({
      workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
      cardId: ${JSON.stringify(offlineCard.id)} })`);
    if (retained?.runId !== offlineRun.id) throw new Error('Member restart lost the protected terminal report.');
  }
  if (outageMs > 0) {
    await delay(outageMs);
    const retained = await member.page.evaluate(`window.studio.pendingTeamMemberReportForCard({
      workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
      cardId: ${JSON.stringify(offlineCard.id)} })`);
    if (retained?.runId !== offlineRun.id || readFileSync(launchCountFile, 'utf8').trim().split(/\r?\n/).length !== 1)
      throw new Error('A prolonged coordinator outage lost the report or restarted the member CLI.');
  }
  owner = await launch('owner');
  await navigateTeam(owner.page);
  if (restartMemberBeforeReconnect) {
    await waitFor(() => member.page.evaluate(`window.studio.teamBoard({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
      projectId: ${JSON.stringify(project.id)} }).then(() => true, () => false)`),
    'member Board reconnect after owner restart', 30_000);
  } else {
    await member.page.evaluate(`document.querySelector('.remote-team-board .board-filters .text-button')?.click()`);
  }
  await waitFor(() => member.page.evaluate(`window.studio.pendingTeamMemberReportForCard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(offlineCard.id)} }).then((item) => !item)`),
  'terminal report replay after coordinator restart', 30_000);
  const recoveredRun = await member.page.evaluate(`window.studio.teamMemberRunForCard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(offlineCard.id)} })`);
  if (recoveredRun?.id !== offlineRun.id || recoveredRun.state !== 'succeeded' ||
    !recoveredRun.changedPaths.includes('src/offline-result.txt') ||
    readFileSync(launchCountFile, 'utf8').trim().split(/\r?\n/).length !== 1) {
    throw new Error(`Offline member worker was duplicated or its result was lost: ${JSON.stringify(recoveredRun)}`);
  }
  // Revoking an active editor must remove the previously loaded board and card,
  // not merely reject the next write while keeping private project data visible.
  if (restartMemberBeforeReconnect) {
    // Restore the authenticated project list after startup while the host was offline.
    await member.page.reload();
    await selectProject(member.page, project.id, hosted.workspaceId);
  }
  await navigateTeam(member.page);
  await openMemberBoard(member.page);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})))`),
  'member canonical card before revocation', 20_000);
  await member.page.evaluate(`[...document.querySelectorAll('.remote-team-board .task-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})).click()`);
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".remote-team-card-detail .team-card-draft textarea:not(:disabled)"))'),
    'member editing the card before revocation', 20_000);
  await owner.page.evaluate(`window.studio.revokeTeamMember({ projectId: ${JSON.stringify(project.id)},
    memberId: ${JSON.stringify(joined.memberId)} })`);
  // Either the board poll or the project directory can observe revocation
  // first. The latter closes the shared project, unmounting its inline error.
  const cleared = await waitFor(() => member.page.evaluate(`(() => {
    if (document.querySelector('.remote-team-board .task-card, .remote-team-card-detail, .team-card-draft textarea')) return false;
    if (document.querySelector('.remote-team-board-error[role=alert]')) return 'board';
    return !document.querySelector('.remote-team-board') &&
      document.querySelector('.package-notice[role=status] span')?.textContent.startsWith('Du hast keinen Zugang mehr zu')
      ? 'directory' : false;
  })()`), 'revoked member board and card cleared', 20_000);
  console.log(cleared === 'directory' ? 'MEMBER_ACCESS_CLEARED_DIRECTORY' : 'MEMBER_ACCESS_CLEARED_BOARD');
  const revokedRead = await member.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then(() => null, (reason) => String(reason?.message ?? reason))`);
  if (!revokedRead || !/revoked|unauthori[sz]ed|not permitted/i.test(revokedRead))
    throw new Error(`Revoked member could still read the team Board: ${revokedRead}`);
  await stop(member, true);
  member = await launch('member');
  const afterRevokedRestart = await member.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}
  }).then(() => null, (reason) => String(reason?.message ?? reason))`);
  if (!afterRevokedRestart || !/revoked|unauthori[sz]ed|not permitted/i.test(afterRevokedRestart))
    throw new Error(`Member restart regained access after revocation: ${afterRevokedRestart}`);
  process.stdout.write('TEAM_TWO_PROCESS_SMOKE_OK\n');
  }
} catch (error) {
  process.stderr.write(`TEAM_TWO_PROCESS_SMOKE_FAILED: ${error.stack ?? error}\n`);
  process.exitCode = 1;
} finally {
  try { await stop(member); } catch (error) { process.stderr.write(`Member cleanup failed: ${error}\n`); process.exitCode = 1; }
  try { await stop(owner); } catch (error) { process.stderr.write(`Owner cleanup failed: ${error}\n`); process.exitCode = 1; }
  for (const child of children) child.kill();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try { rmSync(root, { recursive: true, force: true }); break; }
    catch (error) { if (attempt === 19) process.stderr.write(`Smoke cleanup delayed: ${error.message}\n`); else await delay(250); }
  }
  clearTimeout(watchdog);
}
