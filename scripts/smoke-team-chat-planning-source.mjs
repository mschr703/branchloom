import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve, join, sep } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('electron');
const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-source-'));
if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Smoke root escaped the temp folder.');
const projectPath = join(root, 'project');
mkdirSync(projectPath);
// This synthetic CLI exercises the desktop -> coordinator -> subprocess ->
// persisted reply path without contacting a model provider or using a real login.
const fakeCodexScript = join(root, 'synthetic-codex.cjs');
const fakeCodexCommand = join(root, 'synthetic-codex.cmd');
writeFileSync(fakeCodexScript, `const fs = require('node:fs');
let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { prompt += chunk; });
process.stdin.on('end', () => {
  const source = prompt.match(/Selected message ID:\\s*([0-9a-f-]{36})/i)?.[1];
  const overview = prompt.includes('Team question: "Was ist bisher im Projekt geplant?"');
  const cardLine = prompt.match(/Project cards \\([^\\n]+\\): (\\[[^\\n]*\\])/i)?.[1];
  const cards = cardLine ? JSON.parse(cardLine) : [];
  const index = process.argv.indexOf('--output-last-message');
  if (!source || index < 0 || !process.argv[index + 1]) process.exit(2);
  fs.writeFileSync(process.argv[index + 1], JSON.stringify({
    answer: overview ? 'The saved plan includes the review card.' : 'First agree on the review owner and navigation scope.',
    citedMessageIds: [source],
    citedCardIds: overview && cards[0] ? [cards[0].id] : [],
  }));
});
`);
writeFileSync(fakeCodexCommand, '@echo off\r\n"%_prog%" "%~dp0\\synthetic-codex.cjs" %*\r\n');
const children = new Set();
const deadline = Date.now() + 180_000;
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

function git(args) {
  const result = spawnSync('git', args, { cwd: projectPath, encoding: 'utf8', windowsHide: true,
    timeout: 15_000 });
  if (result.status !== 0 || result.error) throw new Error(`Synthetic Git setup failed: ${result.stderr || result.error}`);
}
git(['init', '-q']);
writeFileSync(join(projectPath, 'README.md'), 'Synthetic chat planning project.\n');
git(['add', '-A']);
git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
  'commit', '-qm', 'synthetic base']);

async function waitFor(check, label, timeout = 20_000) {
  const limit = Math.min(Date.now() + timeout, deadline);
  while (Date.now() < limit) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
}

class Page {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      message.error ? pending.reject(new Error(message.error.message)) : pending.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Electron debugging connection closed.'));
      }
      this.pending.clear();
    });
  }
  command(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolveCommand, rejectCommand) => {
      const remaining = Math.min(15_000, deadline - Date.now());
      if (remaining <= 0) return rejectCommand(new Error('Smoke deadline reached.'));
      const timer = setTimeout(() => { this.pending.delete(id); rejectCommand(new Error(`${method} timed out.`)); }, remaining);
      this.pending.set(id, { resolve: resolveCommand, reject: rejectCommand, timer });
      try { this.socket.send(JSON.stringify({ id, method, params })); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); rejectCommand(error); }
    });
  }
  async evaluate(expression) {
    const result = await this.command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  }
  reload() { return this.command('Page.reload', { ignoreCache: true }); }
  close() { this.socket.close(); }
}

async function launch(name) {
  const port = await freePort();
  const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], {
    cwd: process.cwd(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, JARVIS_STUDIO_DEV_SERVER: '0', BRANCHLOOM_DEV_USER_DATA: join(root, name) },
  });
  children.add(child);
  let diagnostic = '';
  child.stdout.on('data', (chunk) => { diagnostic = (diagnostic + chunk).slice(-2000); });
  child.stderr.on('data', (chunk) => { diagnostic = (diagnostic + chunk).slice(-2000); });
  child.once('exit', () => children.delete(child));
  const url = await waitFor(async () => {
    if (child.exitCode !== null) throw new Error(`${name} exited: ${diagnostic}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
      return (await response.json()).find((page) => page.type === 'page' &&
        page.url?.includes('renderer/index.html'))?.webSocketDebuggerUrl;
    } catch { return null; }
  }, `${name} renderer`);
  const socket = new WebSocket(url);
  await new Promise((done, reject) => {
    const timer = setTimeout(() => reject(new Error(`${name} CDP socket timed out.`)), 15_000);
    socket.addEventListener('open', () => { clearTimeout(timer); done(); }, { once: true });
    socket.addEventListener('error', (error) => { clearTimeout(timer); reject(error); }, { once: true });
  });
  const page = new Page(socket);
  await waitFor(() => page.evaluate('typeof window.studio === "object" && Boolean(document.querySelector("#project-select"))'),
    `${name} preload`);
  return { child, page };
}

async function stop(instance) {
  if (!instance) return;
  try {
    if (instance.child.exitCode === null) {
      const closed = new Promise((done) => instance.child.once('exit', done));
      try { await instance.page.evaluate('window.close()'); } catch { /* The renderer may close before replying. */ }
      await Promise.race([closed, delay(2_000)]);
      if (instance.child.exitCode === null) instance.child.kill();
      await Promise.race([closed, delay(1_000)]);
    }
  } finally { instance.page.close(); }
}

async function navigateTeam(page) {
  await waitFor(() => page.evaluate(`Boolean([...document.querySelectorAll('button')].find((button) =>
    button.getAttribute('aria-label') === 'Team' || button.getAttribute('aria-label')?.startsWith('Team ·') ||
    button.textContent.trim() === 'Team öffnen'))`), 'Team navigation');
  await page.evaluate(`[...document.querySelectorAll('button')].find((button) =>
    button.getAttribute('aria-label') === 'Team' || button.getAttribute('aria-label')?.startsWith('Team ·') ||
    button.textContent.trim() === 'Team öffnen').click()`);
  await waitFor(() => page.evaluate('Boolean(document.querySelector(".team-workspace-page"))'), 'Team page');
}

const watchdog = setTimeout(() => {
  process.stderr.write('TEAM_CHAT_SOURCE_SMOKE_FAILED: overall deadline exceeded.\n');
  for (const child of children) {
    if (child.exitCode !== null) continue;
    if (process.platform === 'win32' && child.pid) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'],
      { windowsHide: true, timeout: 5_000 });
    else child.kill('SIGKILL');
  }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows may still release files. */ }
  process.exit(1);
}, 190_000);

let owner;
let member;
try {
  owner = await launch('owner');
  const project = await owner.page.evaluate(`window.studio.createProject({ name: 'Chat source acceptance',
    path: ${JSON.stringify(projectPath)} })`);
  const board = await owner.page.evaluate(`window.studio.snapshot(${JSON.stringify(project.id)})`);
  const card = await owner.page.evaluate(`window.studio.createCard({ projectId: ${JSON.stringify(project.id)},
    columnId: ${JSON.stringify(board.columns[0].id)}, title: 'Review chat plan' })`);
  const hosted = await owner.page.evaluate(`window.studio.createLocalTeamWorkspace({ projectId: ${JSON.stringify(project.id)},
    workspaceName: 'Synthetic planning team', ownerName: 'Owner' })`);
  const managerAgent = await owner.page.evaluate(`window.studio.saveAgent({
    name: 'Synthetic manager CLI', kind: 'codex', command: ${JSON.stringify(fakeCodexCommand)},
    args: [], model: null, enabled: true })`);
  const invite = await owner.page.evaluate(`window.studio.inviteTeamMember({ projectId: ${JSON.stringify(project.id)},
    role: 'editor' })`);
  await owner.page.reload();
  await waitFor(() => owner.page.evaluate(`Boolean(document.querySelector('#project-select option[value=${JSON.stringify(project.id)}]'))`),
    'owner project picker');
  await owner.page.evaluate(`(() => { const picker = document.querySelector('#project-select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(picker, ${JSON.stringify(project.id)});
    picker.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await navigateTeam(owner.page);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-workspace-header-actions button')]
    .find((button) => button.textContent?.includes('Manager & Agenten')))`),
    'owner Manager entry after Team connections load');
  const managerEntry = await owner.page.evaluate(`(() => {
    const entry = [...document.querySelectorAll('.team-workspace-header-actions button')]
      .find((button) => button.textContent?.includes('Manager & Agenten'));
    if (!entry) throw new Error('Owner cannot find the Manager entry from Team.');
    entry.click();
    const settings = document.querySelector('.team-manager-settings');
    if (!(settings instanceof HTMLDetailsElement)) throw new Error('Manager settings are missing.');
    settings.querySelector('summary')?.click();
    return settings.open;
  })()`);
  if (!managerEntry) throw new Error('Owner could not open Manager settings.');
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-manager-settings select option')]
    .find((option) => option.value === ${JSON.stringify(managerAgent.id)}))`), 'configured agent in Manager selector');
  await owner.page.evaluate(`(() => {
    const settings = document.querySelector('.team-manager-settings');
    const agent = settings.querySelector('.team-manager-fields label:first-child select');
    const initiative = settings.querySelector('.team-manager-fields label:last-child select');
    if (!(agent instanceof HTMLSelectElement) || !(initiative instanceof HTMLSelectElement))
      throw new Error('Manager profile controls are missing.');
    const set = (field, value) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(field, value);
      field.dispatchEvent(new Event('change', { bubbles: true })); };
    set(agent, ${JSON.stringify(managerAgent.id)});
    set(initiative, 'balanced');
    [...settings.querySelectorAll('button')].find((button) => button.textContent === 'Auswahl speichern')?.click();
  })()`);
  await waitFor(() => owner.page.evaluate(`window.studio.teamManagerSettings(${JSON.stringify(hosted.workspaceId)})
    .then((settings) => settings.revision === 1 && settings.agentId === ${JSON.stringify(managerAgent.id)} &&
      settings.initiative === 'balanced')`), 'owner saved Manager profile through UI');
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-workspace-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})))`), 'owner canonical card');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-workspace-card')]
    .find((item) => item.textContent.includes(${JSON.stringify(card.title)})).click()`);
  await waitFor(() => owner.page.evaluate('Boolean(document.querySelector(".team-workspace-detail .team-planning-requests"))'),
    'owner card review panel');

  member = await launch('member');
  const joined = await member.page.evaluate(`window.studio.joinTeam({ coordinatorUrl: ${JSON.stringify(invite.coordinatorUrl)},
    inviteSecret: ${JSON.stringify(invite.inviteSecret)}, displayName: 'Member' })`);
  if (joined.workspaceId !== hosted.workspaceId || joined.memberId === hosted.members[0]?.id)
    throw new Error('The second Electron process did not join with an independent identity.');
  await member.page.reload();
  await waitFor(() => member.page.evaluate('typeof window.studio === "object" && Boolean(document.querySelector("#project-select"))'),
    'member reload');
  await navigateTeam(member.page);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Teamgespräch'))`), 'member work area loaded');
  await member.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Teamgespräch').click()`);
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".team-discussion-topic select"))'),
    'member team conversation');
  // The topic selector renders before the asynchronously fetched board cards.
  // Setting a value before its option exists silently selects the default topic.
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-topic select option')]
    .find((option) => option.value === ${JSON.stringify(card.id)}))`), 'member exact card topic option');
  await member.page.evaluate(`(() => { const select = document.querySelector('.team-discussion-topic select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(card.id)});
    select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  try {
    await waitFor(() => member.page.evaluate(`document.querySelector('.team-discussion-topic select')?.value === ${JSON.stringify(card.id)} &&
      Boolean(document.querySelector('#team-discussion-body:not(:disabled)'))`), 'card-scoped conversation');
  } catch (error) {
    const state = await member.page.evaluate(`({ selectedTopic: document.querySelector('.team-discussion-topic select')?.value,
      topics: [...document.querySelectorAll('.team-discussion-topic select option')].map((option) => option.value),
      bodyDisabled: document.querySelector('#team-discussion-body')?.disabled,
      readError: document.querySelector('.team-discussion-error')?.textContent,
      loading: document.querySelector('.team-discussion-empty')?.textContent })`);
    throw new Error(`${error.message} ${JSON.stringify(state)}`);
  }
  const sourceBody = 'Synthetic teammate asks to make the review step explicit.';
  await member.page.evaluate(`(() => { const field = document.querySelector('#team-discussion-body');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(sourceBody)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.team-discussion-compose-actions button[type="submit"]').click(); })()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)}) &&
      [...item.querySelectorAll('button')].some((button) => button.textContent === 'Planung aus Nachricht vorschlagen')))`),
    'saved human source with proposal action');
  const source = await member.page.evaluate(`window.studio.listTeamProjectMessages({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)}, topicCardId: ${JSON.stringify(card.id)} }).then((items) =>
      items.find((item) => item.body === ${JSON.stringify(sourceBody)}))`);
  if (!source || source.authorId !== joined.memberId) throw new Error('Member source was not saved under its identity.');
  // The owner must explicitly select the saved human message in the UI.
  await owner.page.command('Page.bringToFront');
  await owner.page.evaluate('window.focus()');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Teamgespräch').click()`);
  await waitFor(() => owner.page.evaluate('Boolean(document.querySelector(".team-discussion-topic select"))'),
    'owner discussion');
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-topic select option')]
    .find((option) => option.value === ${JSON.stringify(card.id)}))`), 'owner exact card topic option');
  await owner.page.evaluate(`(() => { const select = document.querySelector('.team-discussion-topic select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(card.id)});
    select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)}) &&
      [...item.querySelectorAll('button')].some((button) => button.textContent === 'Manager zu dieser Nachricht fragen')))`),
    'owner sees manager action on saved source');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)}))
    .querySelector('.team-manager-ask-link').click()`);
  await waitFor(() => owner.page.evaluate('Boolean(document.querySelector(".team-manager-ask #team-manager-question"))'),
    'manager confirmation with source and provider notice');
  const providerNotice = await owner.page.evaluate(`document.querySelector('.team-manager-ask')?.textContent`);
  if (!providerNotice.includes(sourceBody) || !providerNotice.includes('für alle Projektmitglieder sichtbar'))
    throw new Error('Manager confirmation omitted its source or team visibility notice.');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-manager-ask button')]
    .find((button) => button.textContent === 'Antwort anfordern').click()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-manager-reply')]
    .find((item) => item.textContent.includes('First agree on the review owner and navigation scope.') &&
      item.textContent.includes('AI-Vorschlag · keine Planänderung') &&
      item.querySelector('[aria-label^="Quellnachricht"]')))`), 'source-cited manager reply in owner UI', 30_000);
  const managerReply = await owner.page.evaluate(`window.studio.listTeamManagerReplies({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    topicCardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) =>
      item.sourceMessageId === ${JSON.stringify(source.id)}))`);
  if (!managerReply || !managerReply.citedMessageIds.includes(source.id))
    throw new Error('Synthetic manager CLI response did not persist with the selected source.');
  await member.page.evaluate(`document.querySelector('[aria-label="Teamgespräch aktualisieren"]').click()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-manager-reply')]
    .find((item) => item.textContent.includes('First agree on the review owner and navigation scope.')))`),
    'member sees the same manager suggestion');
  if (await member.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-messages button')]
    .find((button) => button.textContent === 'Manager zu dieser Nachricht fragen'))`))
    throw new Error('Member unexpectedly acquired the owner-only manager action.');
  await member.page.evaluate(`[...document.querySelectorAll('.team-manager-reply')]
    .find((item) => item.textContent.includes('First agree on the review owner and navigation scope.'))
    .querySelector('button.team-manager-ask-link').click()`);
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".team-chat-planning-draft input"))'),
    'editable manager-sourced proposal');
  await member.page.evaluate(`(() => { const root = document.querySelector('.team-chat-planning-draft');
    const useAnswer = [...root.querySelectorAll('button')].find((button) =>
      button.textContent === 'Antwort als nächsten Schritt in Entwurf setzen');
    if (!useAnswer) throw new Error('Manager answer cannot be placed in an editable draft.');
    useAnswer.click(); })()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-chat-planning-draft input[aria-label="Nächster Schritt aus Gespräch"]')?.value
    === 'First agree on the review owner and navigation scope.'`), 'manager answer copied into editable draft');
  const proposedStep = 'Confirm the review owner before implementation';
  await member.page.evaluate(`(() => { const root = document.querySelector('.team-chat-planning-draft');
    const set = (field, value) => { const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype :
      HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true })); };
    set(root.querySelector('input[aria-label="Planungsbereich aus Gespräch"]'), 'Review');
    set(root.querySelector('input[aria-label="Nächster Schritt aus Gespräch"]'), ${JSON.stringify(proposedStep)});
    set(root.querySelector('textarea[aria-label="Begründung aus Gespräch"]'), 'The team message identifies a missing owner.');
    root.querySelector('button[type="submit"]').click(); })()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-chat-planning-draft [role="status"]')
    ?.textContent.includes('Vorschlag eingereicht')`), 'member submitted proposal through chat');
  const proposal = await waitFor(() => owner.page.evaluate(`window.studio.teamCardPlanningRequests({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) =>
      item.nextStep === ${JSON.stringify(proposedStep)}))`), 'proposal on owner coordinator');
  if (proposal.status !== 'pending' || proposal.sourceMessageId !== source.id ||
    proposal.sourceManagerReplyId !== managerReply.id)
    throw new Error(`Proposal lost its human and manager sources: ${JSON.stringify(proposal)}`);
  const before = await owner.page.evaluate(`window.studio.teamBoard({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)} }).then((board) => board.cards.find((item) => item.id === ${JSON.stringify(card.id)}))`);
  if (before.nextStep === proposedStep) throw new Error('Pending proposal changed the canonical card before review.');
  // The host window can be backgrounded while the member types. Reopen the
  // card view so the component performs a fresh authorized read on mount.
  await owner.page.command('Page.bringToFront');
  await owner.page.evaluate('window.focus()');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Teamgespräch').click()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-work-area-switch button[aria-current="page"]')
    ?.textContent.trim() === 'Teamgespräch'`), 'owner conversation selected');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Karten').click()`);
  try {
    await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
      .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)})))`), 'owner proposal review card');
  } catch (error) {
    const state = await owner.page.evaluate(`({ hidden: document.hidden, visibility: document.visibilityState,
      workArea: document.querySelector('.team-work-area-switch [aria-current="page"]')?.textContent,
      selected: [...document.querySelectorAll('.team-workspace-card')].filter((item) => item.classList.contains('selected')).map((item) => item.textContent),
      detail: document.querySelector('.team-workspace-detail')?.textContent.slice(0, 1000),
      body: document.body.textContent.slice(0, 800) })`);
    throw new Error(`${error.message}: ${JSON.stringify(state)}`);
  }
  const disabledBeforeInspection = await owner.page.evaluate(`(() => { const request = [...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}));
    return [...request.querySelectorAll('button')].find((button) => button.textContent === 'Übernehmen')?.disabled; })()`);
  if (disabledBeforeInspection !== true) throw new Error('Sourced proposal could be accepted without inspecting its source.');
  await owner.page.evaluate(`(() => { const request = [...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}));
    [...request.querySelectorAll('button')].find((button) => button.textContent === 'Quelle prüfen').click(); })()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}) &&
      item.querySelector('.team-planning-source')?.textContent.includes(${JSON.stringify(sourceBody)}) &&
      item.querySelector('.team-planning-source')?.textContent.includes('First agree on the review owner and navigation scope.')))`),
    'owner exact human and manager source inspection');
  await owner.page.evaluate(`(() => { const request = [...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}));
    const accept = [...request.querySelectorAll('button')].find((button) => button.textContent === 'Übernehmen');
    if (!accept || accept.disabled) throw new Error('Inspected proposal is not available for owner acceptance.');
    accept.click(); })()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-workspace-detail .team-planning-requests .inline-note[role="status"]')
    ?.textContent.includes('Vorschlag übernommen')`), 'owner accepted inspected proposal');
  const after = await waitFor(() => member.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)} })
    .then((board) => board.cards.find((item) => item.id === ${JSON.stringify(card.id)} &&
      item.nextStep === ${JSON.stringify(proposedStep)}))`), 'member sees accepted canonical card');
  if (after.memberRun || after.runningSince) throw new Error('Planning acceptance unexpectedly started an agent.');
  const accepted = await member.page.evaluate(`window.studio.teamCardPlanningRequests({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) => item.id === ${JSON.stringify(proposal.id)}))`);
  if (accepted?.status !== 'accepted') throw new Error('Member did not receive the accepted planning decision.');

  // The same two independent profiles also exercise the table-to-proposal path.
  await member.page.command('Page.bringToFront');
  await member.page.evaluate('window.focus()');
  await member.page.evaluate(`document.querySelector('.team-open-shared-board').click()`);
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".remote-team-board .board-layout-switch"))'),
    'member shared board');
  await waitFor(() => member.page.evaluate(`(() => {
    if (document.querySelector('.team-planner-table')) return true;
    const table = [...document.querySelectorAll('.remote-team-board .board-layout-switch button')]
      .find((button) => button.textContent === 'Tabelle');
    table?.click(); return false;
  })()`), 'member table layout');
  try {
    await waitFor(() => member.page.evaluate(`(() => { const button = [...document.querySelectorAll('.team-planner-table [data-card-id=${JSON.stringify(card.id)}] button')]
      .find((item) => item.textContent.includes('Änderung vorschlagen'));
      if (button) { button.click(); return true; }
      [...document.querySelectorAll('.remote-team-board .board-layout-switch button')]
        .find((item) => item.textContent === 'Tabelle')?.click();
      return false; })()`), 'member table proposal action');
  } catch (error) {
    const state = await member.page.evaluate(`({ table: Boolean(document.querySelector('.team-planner-table')),
      card: Boolean(document.querySelector('.team-planner-table [data-card-id=${JSON.stringify(card.id)}]')),
      actions: [...document.querySelectorAll('.team-planner-table-action button')].map((item) => item.textContent),
      boardText: document.querySelector('.remote-team-board')?.textContent.slice(0, 500) })`);
    throw new Error(`${error.message} ${JSON.stringify(state)}`);
  }
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".remote-team-card-detail .team-planning-requests form"))'),
    'member canonical proposal editor');
  const tableStep = 'Verify the shared table planning handoff';
  const proposedDate = '2026-12-10';
  await member.page.evaluate(`(() => { const root = document.querySelector('.remote-team-card-detail .team-planning-requests form');
    const set = (field, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
      .set.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); };
    set(root.querySelector('input[aria-label="Vorgeschlagener nächster Schritt"]'), ${JSON.stringify(tableStep)});
    set(root.querySelector('input[aria-label="Vorgeschlagener Termin"]'), ${JSON.stringify(proposedDate)});
    const reason = root.querySelector('textarea[aria-label="Begründung des Planungsvorschlags"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(reason,
      'The shared table needs an explicit review day.');
    reason.dispatchEvent(new Event('input', { bubbles: true })); root.querySelector('button[type="submit"]').click(); })()`);
  const tableProposal = await waitFor(() => member.page.evaluate(`window.studio.teamCardPlanningRequests({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) =>
      item.nextStep === ${JSON.stringify(tableStep)}))`), 'table-origin proposal saved');
  if (!tableProposal.updatesPlannedDueDate || tableProposal.plannedDueDate !== proposedDate ||
    tableProposal.status !== 'pending') throw new Error('Table proposal lost its date or pending state.');
  const beforeTableDecision = await owner.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)} })
    .then((board) => board.cards.find((item) => item.id === ${JSON.stringify(card.id)}))`);
  if (beforeTableDecision.plannedDueDate === proposedDate || beforeTableDecision.nextStep === tableStep)
    throw new Error('Pending table proposal changed the canonical card.');
  await owner.page.command('Page.bringToFront');
  await owner.page.evaluate('window.focus()');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Teamgespräch').click()`);
  await owner.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Karten').click()`);
  await waitFor(() => owner.page.evaluate(`Boolean(document.querySelector(
    ${JSON.stringify(`#team-planning-request-${tableProposal.id}`)}))`), 'owner exact table request');
  await owner.page.evaluate(`(() => { const request = document.querySelector(
    ${JSON.stringify(`#team-planning-request-${tableProposal.id}`)});
    if (!request.textContent.includes(${JSON.stringify(proposedDate)}))
      throw new Error('Owner review omitted the proposed date.');
    const accept = [...request.querySelectorAll('button')].find((button) => button.textContent === 'Übernehmen');
    if (!accept || accept.disabled) throw new Error('Owner cannot review the exact pending request.');
    accept.click(); })()`);
  const tableAfter = await waitFor(() => member.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)} })
    .then((board) => board.cards.find((item) => item.id === ${JSON.stringify(card.id)} &&
      item.nextStep === ${JSON.stringify(tableStep)} && item.plannedDueDate === ${JSON.stringify(proposedDate)}))`),
    'admin accepted exact table proposal');
  if (tableAfter.memberRun || tableAfter.runningSince) throw new Error('Table planning acceptance started an agent.');
  await owner.page.command('Page.bringToFront');
  await owner.page.evaluate(`(() => {
    const settings = document.querySelector('.team-manager-settings');
    if (!(settings instanceof HTMLDetailsElement)) throw new Error('Owner Manager settings are missing.');
    settings.open = true;
    const grant = settings.querySelector('.team-manager-member-questions input[type="checkbox"]');
    if (!(grant instanceof HTMLInputElement) || grant.checked) throw new Error('Member questions are not disabled by default.');
    grant.click();
    [...settings.querySelectorAll('button')].find((button) => button.textContent === 'Auswahl speichern')?.click();
  })()`);
  await waitFor(() => owner.page.evaluate(`window.studio.teamManagerSettings(${JSON.stringify(hosted.workspaceId)})
    .then((settings) => settings.revision === 2 && settings.memberQuestionsEnabled === true)`),
  'owner granted member questions through UI');
  await member.page.command('Page.bringToFront');
  await member.page.evaluate('window.focus()');
  await navigateTeam(member.page);
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".team-work-area-switch"))'),
    'member team work areas after Manager grant');
  await member.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Teamgespräch').click()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-topic select option')]
    .find((option) => option.value === ${JSON.stringify(card.id)}))`), 'member card topic after Manager grant');
  await member.page.evaluate(`(() => { const select = document.querySelector('.team-discussion-topic select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(card.id)});
    select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)}) &&
      [...item.querySelectorAll('button')].some((button) => button.textContent === 'Manager zu dieser Nachricht fragen')))`),
  'member Manager action on saved team message');
  await member.page.evaluate(`[...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)}))
    .querySelector('.team-manager-ask-link').click()`);
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".team-manager-ask #team-manager-question"))'),
    'member Manager question review');
  const memberNotice = await member.page.evaluate('document.querySelector(".team-manager-ask")?.textContent');
  if (!memberNotice.includes(sourceBody) || !memberNotice.includes('für alle Projektmitglieder sichtbar'))
    throw new Error('Member Manager review omitted the source or team visibility.');
  await member.page.evaluate(`(() => {
    const field = document.querySelector('#team-manager-question');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'What should the team check next?');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    [...document.querySelectorAll('.team-manager-ask button')]
      .find((button) => button.textContent === 'Antwort anfordern')?.click();
  })()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-manager-reply')]
    .find((item) => item.textContent.includes('Gefragt: What should the team check next?') &&
      item.textContent.includes('AI-Vorschlag · keine Planänderung') &&
      item.querySelector('[aria-label^="Quellnachricht"]')))`), 'cited member Manager reply in UI', 30_000);
  if (process.env.BRANCHLOOM_TEAM_CHAT_CAPTURE) {
    await member.page.evaluate(`document.querySelector('.team-project-discussion')?.scrollIntoView({ block: 'start' })`);
    await delay(150);
    const captured = await member.page.command('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(process.env.BRANCHLOOM_TEAM_CHAT_CAPTURE, Buffer.from(captured.data, 'base64'));
    if (process.env.BRANCHLOOM_TEAM_CHAT_CAPTURE_NARROW) {
      await member.page.command('Emulation.setDeviceMetricsOverride', { width: 430, height: 760,
        deviceScaleFactor: 1, mobile: false });
      await member.page.evaluate(`document.querySelector('.theme-toggle')?.click()`);
      await member.page.evaluate(`document.querySelector('.team-project-discussion')?.scrollIntoView({ block: 'start' })`);
      await delay(150);
      const narrow = await member.page.command('Page.captureScreenshot', { format: 'png', fromSurface: true });
      writeFileSync(process.env.BRANCHLOOM_TEAM_CHAT_CAPTURE_NARROW, Buffer.from(narrow.data, 'base64'));
      await member.page.command('Emulation.clearDeviceMetricsOverride');
    }
  }
  const memberReply = await member.page.evaluate(`window.studio.listTeamManagerReplies({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    topicCardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) =>
      item.question === 'What should the team check next?'))`);
  if (!memberReply || memberReply.sourceMessageId !== source.id ||
    !memberReply.citedMessageIds.includes(source.id))
    throw new Error('Member question lost its selected human source.');
  const ownerSeesMemberReply = await owner.page.evaluate(`window.studio.listTeamManagerReplies({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    topicCardId: ${JSON.stringify(card.id)} }).then((items) =>
      items.some((item) => item.id === ${JSON.stringify(memberReply.id)}))`);
  if (!ownerSeesMemberReply) throw new Error('Owner cannot read the member-triggered manager answer.');
  await member.page.evaluate(`(() => {
    const field = document.querySelector('#team-discussion-body');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field,
      'Was ist bisher im Projekt geplant?');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.team-discussion-ask-button')?.click();
  })()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-manager-reply')]
    .find((item) => item.textContent.includes('Gefragt: Was ist bisher im Projekt geplant?') &&
      item.textContent.includes('The saved plan includes the review card.') &&
      item.querySelector('.team-manager-card-source')))`), 'direct project overview with card source', 30_000);
  const overviewReply = await member.page.evaluate(`window.studio.listTeamManagerReplies({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    topicCardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) =>
      item.question === 'Was ist bisher im Projekt geplant?'))`);
  if (overviewReply?.citedCards?.[0]?.id !== card.id || overviewReply.sourceMessageId === source.id)
    throw new Error('Direct manager overview lost its new message or exact card citation.');
  await member.page.evaluate(`document.querySelector(${JSON.stringify(`[data-manager-reply-id="${memberReply.id}"] button.team-manager-ask-link`)})?.click()`);
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".team-chat-planning-draft input"))'),
    'member reply planning draft');
  const memberStep = 'Confirm the second review checkpoint';
  await member.page.evaluate(`(() => {
    const draft = document.querySelector('.team-chat-planning-draft');
    const set = (field, value) => {
      const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set(draft.querySelector('input[aria-label="Planungsbereich aus Gespräch"]'), 'Review');
    set(draft.querySelector('input[aria-label="Nächster Schritt aus Gespräch"]'), ${JSON.stringify(memberStep)});
    set(draft.querySelector('textarea[aria-label="Begründung aus Gespräch"]'), 'The cited team discussion needs another review checkpoint.');
    draft.querySelector('button[type="submit"]').click();
  })()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-chat-planning-draft [role="status"]')
    ?.textContent.includes('Vorschlag eingereicht')`), 'member Manager reply submitted as proposal');
  const memberProposal = await waitFor(() => owner.page.evaluate(`window.studio.teamCardPlanningRequests({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    cardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) =>
      item.nextStep === ${JSON.stringify(memberStep)}))`), 'member Manager proposal on same card');
  if (memberProposal.status !== 'pending' || memberProposal.sourceMessageId !== source.id ||
    memberProposal.sourceManagerReplyId !== memberReply.id)
    throw new Error('Member Manager proposal lost its exact human and AI sources.');
  await owner.page.command('Page.bringToFront');
  await navigateTeam(owner.page);
  await owner.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Teamgespräch').click()`);
  await owner.page.evaluate(`[...document.querySelectorAll('.team-work-area-switch button')]
    .find((button) => button.textContent.trim() === 'Karten').click()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(memberStep)})))`),
  'owner sees member Manager proposal');
  await owner.page.evaluate(`(() => {
    const request = [...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
      .find((item) => item.textContent.includes(${JSON.stringify(memberStep)}));
    const accept = [...request.querySelectorAll('button')].find((button) => button.textContent === 'Übernehmen');
    if (!accept?.disabled) throw new Error('Owner could accept the member Manager proposal without source review.');
    [...request.querySelectorAll('button')].find((button) => button.textContent === 'Quelle prüfen').click();
  })()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(memberStep)}) &&
      item.querySelector('.team-planning-source')?.textContent.includes(${JSON.stringify(sourceBody)}) &&
      item.querySelector('.team-planning-source')?.textContent.includes('First agree on the review owner and navigation scope.')))`),
  'owner reviewed exact member Manager sources');
  await owner.page.evaluate(`(() => {
    const request = [...document.querySelectorAll('.team-workspace-detail .team-planning-request')]
      .find((item) => item.textContent.includes(${JSON.stringify(memberStep)}));
    const accept = [...request.querySelectorAll('button')].find((button) => button.textContent === 'Übernehmen');
    if (!accept || accept.disabled) throw new Error('Reviewed member Manager proposal cannot be accepted.');
    accept.click();
  })()`);
  const acceptedMemberStep = await waitFor(() => member.page.evaluate(`window.studio.teamBoard({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)} })
    .then((board) => board.cards.find((item) => item.id === ${JSON.stringify(card.id)} &&
      item.nextStep === ${JSON.stringify(memberStep)}))`), 'owner accepted member Manager plan on same card');
  if (acceptedMemberStep.memberRun || acceptedMemberStep.runningSince)
    throw new Error('Member Manager plan acceptance started an agent.');
  await owner.page.evaluate(`window.studio.saveTeamManagerSettings({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, expectedRevision: 2,
    agentId: ${JSON.stringify(managerAgent.id)}, model: null, effort: null,
    initiative: 'balanced', memberQuestionsEnabled: false })`);
  const denied = await member.page.evaluate(`window.studio.requestTeamManagerReply({
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    sourceMessageId: ${JSON.stringify(source.id)}, question: 'Can I still ask?',
    mutationId: crypto.randomUUID() }).then(() => false, () => true)`);
  if (!denied) throw new Error('Member retained manager access after owner revocation.');
  process.stdout.write('TEAM_CHAT_SOURCE_SMOKE_OK\n');
} catch (error) {
  process.stderr.write(`TEAM_CHAT_SOURCE_SMOKE_FAILED: ${error.stack ?? error}\n`);
  process.exitCode = 1;
} finally {
  try { await stop(member); } catch (error) { process.stderr.write(`Member cleanup failed: ${error}\n`); process.exitCode = 1; }
  try { await stop(owner); } catch (error) { process.stderr.write(`Owner cleanup failed: ${error}\n`); process.exitCode = 1; }
  for (const child of children) child.kill();
  for (let attempt = 0; attempt < 20; attempt++) {
    try { rmSync(root, { recursive: true, force: true }); break; }
    catch (error) { if (attempt === 19) process.stderr.write(`Smoke cleanup delayed: ${error.message}\n`); else await delay(250); }
  }
  clearTimeout(watchdog);
}
