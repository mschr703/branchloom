import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve, join, sep } from 'node:path';
import { createRequire } from 'node:module';
import { teamProjectNavigation } from './team-project-navigation.mjs';

const require = createRequire(import.meta.url);
const electron = require('electron');
const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-source-'));
if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Smoke root escaped the temp folder.');
const projectPath = join(root, 'project');
mkdirSync(projectPath);
// This synthetic CLI exercises the desktop -> coordinator -> subprocess ->
// persisted reply path without contacting a model provider or using a real login.
const fakeCodexScript = join(root, 'synthetic-codex.cjs');
const fakeCodexCommand = process.platform === 'win32' ? join(root, 'synthetic-codex.cmd') : fakeCodexScript;
writeFileSync(fakeCodexScript, `#!/usr/bin/env node
const fs = require('node:fs');
let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { prompt += chunk; });
process.stdin.on('end', () => {
  const source = prompt.match(/Selected message ID:\\s*([0-9a-f-]{36})/i)?.[1];
  const overview = prompt.includes('Team question: "Was ist bisher im Projekt geplant?"');
  const cardLine = prompt.match(/Project cards \\([^\\n]+\\): (\\[[^\\n]*\\])/i)?.[1];
  const cards = cardLine ? JSON.parse(cardLine) : [];
  // Name the wrong one of two cards with the same title. The quoted passage has to correct the link.
  const passage = 'Der Preis leuchtet neben dem Münzeinwurf';
  const named = cards.find(card => card.description?.includes(passage));
  const twin = named && cards.find(card => card.id !== named.id && card.title === named.title);
  const index = process.argv.indexOf('--output-last-message');
  if (!source || index < 0 || !process.argv[index + 1]) process.exit(2);
  fs.writeFileSync(process.argv[index + 1], JSON.stringify(named ? {
    answer: twin ? 'Der Preis ist direkt am Automaten zu sehen.' : 'The second card is missing.',
    basis: 'project', organizeGoal: '',
    citedMessageIds: [source],
    citedCards: twin ? [{ id: twin.id, quote: passage }] : [],
  } : {
    answer: overview ? 'The saved plan includes the review card.' : 'First agree on the review owner and navigation scope.',
    basis: 'project', organizeGoal: '',
    citedMessageIds: [source],
    citedCardIds: overview && cards[0] ? [cards[0].id] : [],
  }));
});
`, { mode: 0o755 });
if (process.platform === 'win32') writeFileSync(fakeCodexCommand, '@echo off\r\n"%_prog%" "%~dp0\\synthetic-codex.cjs" %*\r\n');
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
  async reload() {
    const previous = await this.evaluate('performance.timeOrigin');
    await this.command('Page.reload', { ignoreCache: true });
    await waitFor(() => this.evaluate(`performance.timeOrigin !== ${previous} && typeof window.studio === 'object' &&
      Boolean(document.querySelector('.app-shell .sidebar'))`).catch(() => false), 'fresh Electron renderer', 20_000);
  }
  close() { this.socket.close(); }
}

async function launch(name) {
  const port = await freePort();
  // Both test profiles stay open on the same desktop. A fully covered window
  // would otherwise suspend the app's visibility-bound review reads on Windows.
  const visibility = process.platform === 'win32'
    ? ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'] : [];
  const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', ...visibility], {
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
  await waitFor(() => page.evaluate('typeof window.studio === "object" && Boolean(document.querySelector(".app-shell .sidebar"))'),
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

const { selectProject, openProjectView, selectTeamArea, openOwnerDraft, openDecision, joinWithCode }
  = teamProjectNavigation(waitFor);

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
  const twins = [];
  for (const [column, description] of [[0, 'Der Preis leuchtet neben dem Münzeinwurf. Er kostet 2,50 €.'], [1, 'Der Automat bekommt einen Aufkleber.']])
    twins.push(await owner.page.evaluate(`window.studio.createCard({ projectId: ${JSON.stringify(project.id)},
      columnId: ${JSON.stringify(board.columns[column].id)}, title: 'Getränkeautomat', description: ${JSON.stringify(description)} })`));
  // Fill the board to the 200 cards it shows at once. Only cards with a real message belong in the conversation list.
  const quietCardIds = await owner.page.evaluate(`(async () => {
    const ids = [];
    for (let i = 0; i < 197; i++) ids.push((await window.studio.createCard({ projectId: ${JSON.stringify(project.id)},
      columnId: ${JSON.stringify(board.columns[1].id)}, title: 'Quiet card ' + i })).id);
    return ids;
  })()`);
  const hosted = await owner.page.evaluate(`window.studio.createLocalTeamWorkspace({ projectId: ${JSON.stringify(project.id)},
    workspaceName: 'Synthetic planning team', ownerName: 'Owner' })`);
  const managerAgent = await owner.page.evaluate(`window.studio.saveAgent({
    name: 'Synthetic manager CLI', kind: 'codex', command: ${JSON.stringify(fakeCodexCommand)},
    args: [], model: null, enabled: true })`);
  const invite = await owner.page.evaluate(`window.studio.inviteTeamMember({ projectId: ${JSON.stringify(project.id)},
    role: 'editor' })`);
  await owner.page.reload();
  await selectProject(owner.page, project.id);
  await selectTeamArea(owner.page, 'manager');
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-manager-settings summary')?.checkVisibility()`),
    'owner Manager settings');
  await owner.page.evaluate(`document.querySelector('.team-manager-settings summary').click()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-manager-settings[open] .team-manager-fields')?.checkVisibility()`),
    'visible Manager profile controls');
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
  await selectTeamArea(owner.page, 'discussion');
  const savedManagerVisible = `[...document.querySelectorAll('.team-discussion-manager .agent-identity')]
    .some((item) => item.checkVisibility() && item.querySelector('.agent-identity__name')?.textContent === ${JSON.stringify(managerAgent.name)})`;
  await waitFor(() => owner.page.evaluate(`${savedManagerVisible} &&
    document.querySelector('.team-manager-configure:not(:disabled)')?.checkVisibility() &&
    document.querySelector('#team-discussion-body:not(:disabled)')?.checkVisibility()`), 'owner sees the saved Manager in the chat composer');
  const ownerDraft = 'An unsent question while checking the team manager.';
  await owner.page.evaluate(`(() => {
    const field = document.querySelector('#team-discussion-body');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(ownerDraft)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-discussion-compose button[type="submit"]:not(:disabled)')?.checkVisibility()`),
    'unsent owner draft ready');
  await owner.page.evaluate(`document.querySelector('.team-manager-configure').click()`);
  await waitFor(() => owner.page.evaluate(`(() => {
    const agent = document.querySelector('dialog.team-manager-dialog[open] .team-manager-fields label:first-child select');
    return agent?.checkVisibility() && agent.value === ${JSON.stringify(managerAgent.id)};
  })()`), 'composer Manager settings show the saved profile');
  await owner.page.evaluate(`document.querySelector('dialog.team-manager-dialog[open] button[aria-label="Schließen"]').click()`);
  await waitFor(() => owner.page.evaluate(`!document.querySelector('dialog.team-manager-dialog[open]') &&
    document.querySelector('#team-discussion-body:not(:disabled)')?.value === ${JSON.stringify(ownerDraft)} &&
    ${savedManagerVisible}`), 'dismissed Manager settings preserve the unsent draft and selected profile');
  const unchanged = await owner.page.evaluate(`(async () => {
    const scope = { workspaceId: ${JSON.stringify(hosted.workspaceId)}, expectedMemberId: ${JSON.stringify(hosted.members[0].id)}, projectId: ${JSON.stringify(project.id)} };
    const [messages, pending, replies, settings] = await Promise.all([
      window.studio.listTeamProjectMessages({ ...scope, topicCardId: null }),
      window.studio.pendingTeamProjectMessages(scope),
      window.studio.listTeamManagerReplies({ ...scope, topicCardId: null }),
      window.studio.teamManagerSettings(scope.workspaceId),
    ]);
    return !messages.length && !pending.length && !replies.length && settings.revision === 1;
  })()`);
  if (!unchanged) throw new Error('Reviewing the chat Manager sent a message, queued a draft or changed the saved settings.');
  await openOwnerDraft(owner.page, card);

  member = await launch('member');
  const joined = await joinWithCode(member.page, invite, hosted.workspaceId);
  if (!joined || joined.workspaceId !== hosted.workspaceId || !joined.memberId || joined.memberId === hosted.members[0]?.id)
    throw new Error('The second Electron process did not join with an independent identity.');
  await member.page.reload();
  await selectProject(member.page, project.id, hosted.workspaceId);
  await selectTeamArea(member.page, 'discussion');
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".team-discussion-topic select"))'),
    'member team conversation');
  // There is no topic until the first message. Open the card picker in either layout.
  await waitFor(() => member.page.evaluate(`(() => {
    const start = document.querySelector('.team-discussion-start:not(:disabled)');
    if (start?.checkVisibility()) { start.click(); return true; }
    const select = document.querySelector('.team-discussion-topic select:not(:disabled)');
    if (!select?.checkVisibility() || !select.querySelector('option[value="pick"]:not(:disabled)')) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'pick');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`), 'start a conversation for an unmentioned card');
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-discussion-picker input')?.checkVisibility()`),
    'member card search');
  await member.page.evaluate(`(() => {
    const search = document.querySelector('.team-discussion-picker input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, ${JSON.stringify(card.title)});
    search.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitFor(() => member.page.evaluate(`(() => {
    const result = [...document.querySelectorAll('.team-discussion-picker button[title]:not(:disabled)')]
      .find(button => button.title === ${JSON.stringify(card.title)} &&
        button.querySelector('small')?.textContent === ${JSON.stringify('#' + card.id.slice(0, 8))});
    if (!result?.checkVisibility()) return false;
    result.click();
    return true;
  })()`), 'member exact card search result');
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
  const source = await member.page.evaluate(`window.studio.listTeamProjectMessages({ expectedMemberId: ${JSON.stringify(joined.memberId)}, workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)}, topicCardId: ${JSON.stringify(card.id)} }).then((items) =>
      items.find((item) => item.body === ${JSON.stringify(sourceBody)}))`);
  if (!source || source.authorId !== joined.memberId) throw new Error('Member source was not saved under its identity.');
  const conversations = `JSON.stringify([...document.querySelectorAll('.team-discussion-topic select option')]
    .map(option => option.value).filter(value => value && value !== 'pick'))`;
  if (await member.page.evaluate(conversations) !== JSON.stringify([card.id]))
    throw new Error('A full board listed conversations without messages: ' + await member.page.evaluate(conversations));
  const secondTopic = quietCardIds[150];
  await member.page.evaluate(`window.studio.postTeamProjectMessage({ workspaceId: ${JSON.stringify(hosted.workspaceId)},
    projectId: ${JSON.stringify(project.id)}, expectedMemberId: ${JSON.stringify(joined.memberId)}, mutationId: crypto.randomUUID(),
    topicCardId: ${JSON.stringify(secondTopic)}, body: 'A second synthetic conversation.' })`);
  await waitFor(() => member.page.evaluate(`${conversations} === ${JSON.stringify(JSON.stringify([secondTopic, card.id]))}`),
    'exactly two conversations with the latest first');
  // The owner must explicitly select the saved human message in the UI.
  await owner.page.command('Page.bringToFront');
  await owner.page.evaluate('window.focus()');
  await selectTeamArea(owner.page, 'discussion');
  await waitFor(() => owner.page.evaluate(`document.querySelector('dialog.project-chat-layer[open] #team-discussion-body:not(:disabled)')
    ?.value === ${JSON.stringify(ownerDraft)}`), 'same unsent team draft after returning from the board');
  await waitFor(() => owner.page.evaluate('Boolean(document.querySelector(".team-discussion-topic select"))'),
    'owner discussion');
  const openOwnerTopic = (id) => waitFor(() => owner.page.evaluate(`(() => {
    const select = document.querySelector('.team-discussion-topic select:not(:disabled)');
    if (![...(select?.options ?? [])].some((option) => option.value === ${JSON.stringify(id)})) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(id)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`), 'owner exact card topic option');
  // The chat button leads to the newest unread message. Once the owner has read the second conversation,
  // it returns to the first one, no matter when the app looks for new messages.
  await openOwnerTopic(secondTopic);
  await waitFor(() => owner.page.evaluate(`[...document.querySelectorAll('.team-discussion-messages li')]
    .some((item) => item.textContent.includes('A second synthetic conversation.'))`), 'owner has read the second conversation');
  await openOwnerTopic(card.id);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)}) &&
      [...item.querySelectorAll('button')].some((button) => button.textContent === 'Manager zu dieser Nachricht fragen')))`),
    'owner sees manager action on saved source');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)}))
    .querySelector('.team-manager-ask-link').click()`);
  await waitFor(() => owner.page.evaluate('Boolean(document.querySelector(".team-manager-ask #team-manager-question"))'),
    'manager confirmation with source and provider notice');
  // An answer from card descriptions reaches only members who may open them, and names the exact card.
  const described = 'Der Preis ist direkt am Automaten zu sehen.';
  const describedNotice = await owner.page.evaluate(`document.querySelector('.team-manager-ask')?.textContent`);
  if (!describedNotice.includes('Die AI-Antwort sehen nur Mitglieder, die Agenten starten dürfen.'))
    throw new Error('Manager confirmation omitted the smaller audience of card descriptions.');
  await owner.page.evaluate(`(() => {
    const field = document.querySelector('#team-manager-question');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'Wo steht am Automaten der Preis?');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    [...document.querySelectorAll('.team-manager-ask button')].find((button) => button.textContent === 'Antwort anfordern').click();
  })()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-manager-reply')]
    .find((item) => item.textContent.includes(${JSON.stringify(described)}) &&
      item.querySelector('.team-manager-card-source q')?.textContent === 'Der Preis leuchtet neben dem Münzeinwurf' &&
      item.querySelector('.team-manager-card-source')?.textContent.includes(${JSON.stringify('#' + twins[0].id.slice(0, 8))})))`),
    'answer from a card description with its proven passage', 30_000);
  const repliesFor = (page, id) => page.evaluate(`window.studio.listTeamManagerReplies({ expectedMemberId: ${JSON.stringify(id)},
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)}, topicCardId: ${JSON.stringify(card.id)} })`);
  const [ownerCopy] = await repliesFor(owner.page, hosted.members[0].id);
  if (!ownerCopy.usesDescriptions || ownerCopy.citedCards.length !== 1 || ownerCopy.citedCards[0].id !== twins[0].id)
    throw new Error('The answer links the wrong one of two cards with the same title.');
  await member.page.command('Page.bringToFront');
  await member.page.evaluate(`document.querySelector('[aria-label="Teamgespräch aktualisieren"]').click()`);
  await waitFor(() => member.page.evaluate(`document.querySelector('.team-manager-reply')?.textContent
    .includes('Du kannst sie lesen, wenn du in diesem Projekt Agenten starten darfst.')`), 'member notice instead of protected content');
  const [memberCopy] = await repliesFor(member.page, joined.memberId);
  if (memberCopy.id !== ownerCopy.id || !memberCopy.restricted || memberCopy.citedCards.length ||
    /Automaten zu sehen|Münzeinwurf/.test(JSON.stringify(memberCopy)))
    throw new Error('A member without the right received content from a card description.');
  await owner.page.command('Page.bringToFront');
  await owner.page.evaluate(`document.querySelector('.team-manager-card-source button').click()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector(${JSON.stringify(`.card-drawer #card-dialog-title-${twins[0].id}`)})?.checkVisibility()`),
    'exact cited card on the owner board');
  // A wide window keeps the chat beside the card. A narrow one reopens it from the launcher.
  await owner.page.evaluate(`document.querySelector('.card-drawer button[aria-label="Karte schließen"]').click()`);
  await waitFor(() => owner.page.evaluate(`(() => {
    if (document.querySelector('.card-drawer')) return false;
    if (!document.querySelector('dialog.project-chat-layer[open]')) { document.querySelector('.project-chat-launcher')?.click(); return false; }
    return document.querySelector('.team-discussion-topic select')?.value === ${JSON.stringify(card.id)} &&
      document.querySelector('.team-manager-card-source')?.checkVisibility();
  })()`), 'same conversation after closing the cited card').catch(async (error) => {
    const state = await owner.page.evaluate(`JSON.stringify({ card: Boolean(document.querySelector('.card-drawer')),
      chat: Boolean(document.querySelector('dialog.project-chat-layer[open]')),
      topic: document.querySelector('.team-discussion-topic select')?.value,
      unread: document.querySelector('.project-chat-launcher .chat-unread')?.textContent })`);
    throw new Error(`${error.message} ${state}`);
  });
  await owner.page.evaluate(`[...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)})).querySelector('.team-manager-ask-link').click()`);
  await waitFor(() => owner.page.evaluate(`document.querySelector('.team-manager-ask .team-manager-describe input:not(:disabled)')?.checked`),
    'description choice in the manager confirmation');
  await owner.page.evaluate(`document.querySelector('.team-manager-ask .team-manager-describe input').click()`);
  const providerNotice = await owner.page.evaluate(`document.querySelector('.team-manager-ask')?.textContent`);
  if (!providerNotice.includes(sourceBody) || !providerNotice.includes('für alle Projektmitglieder sichtbar'))
    throw new Error('Manager confirmation omitted its source or team visibility notice.');
  await owner.page.evaluate(`[...document.querySelectorAll('.team-manager-ask button')]
    .find((button) => button.textContent === 'Antwort anfordern').click()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.team-manager-reply')]
    .find((item) => item.textContent.includes('First agree on the review owner and navigation scope.') &&
      item.textContent.includes('AI-Vorschlag · keine Planänderung') &&
      item.textContent.includes('Keine Karte belegt diese Antwort') &&
      item.querySelector('[aria-label^="Quellnachricht"]')))`), 'source-cited manager reply in owner UI', 30_000);
  const managerReply = await owner.page.evaluate(`window.studio.listTeamManagerReplies({ expectedMemberId: ${JSON.stringify(hosted.members[0].id)},
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    topicCardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) =>
      item.sourceMessageId === ${JSON.stringify(source.id)} && !item.usesDescriptions))`);
  if (!managerReply || !managerReply.citedMessageIds.includes(source.id))
    throw new Error('Synthetic manager CLI response did not persist with the selected source.');
  await member.page.command('Page.bringToFront');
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
  // Open the pending team decision through the normal project navigation.
  await owner.page.command('Page.bringToFront');
  await owner.page.evaluate('window.focus()');
  await openDecision(owner.page, card, proposal.id);
  try {
    await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
      .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)})))`), 'owner proposal review card');
  } catch (error) {
    const state = await owner.page.evaluate(`({ hidden: document.hidden, visibility: document.visibilityState,
      workArea: document.querySelector('.side-nav [aria-current="page"] .nav-label')?.textContent,
      selected: document.querySelector('.card-drawer .drawer-header h2')?.textContent,
      detail: document.querySelector('.card-drawer .card-team-draft')?.textContent.slice(0, 1000),
      body: document.body.textContent.slice(0, 800) })`);
    throw new Error(`${error.message}: ${JSON.stringify(state)}`);
  }
  const disabledBeforeInspection = await owner.page.evaluate(`(() => { const request = [...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}));
    return [...request.querySelectorAll('button')].find((button) => button.textContent === 'Übernehmen')?.disabled; })()`);
  if (disabledBeforeInspection !== true) throw new Error('Sourced proposal could be accepted without inspecting its source.');
  await owner.page.evaluate(`(() => { const request = [...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}));
    [...request.querySelectorAll('button')].find((button) => button.textContent === 'Quelle prüfen').click(); })()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}) &&
      item.querySelector('.team-planning-source')?.textContent.includes(${JSON.stringify(sourceBody)}) &&
      item.querySelector('.team-planning-source')?.textContent.includes('First agree on the review owner and navigation scope.')))`),
    'owner exact human and manager source inspection');
  await owner.page.evaluate(`(() => { const request = [...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(proposedStep)}));
    const accept = [...request.querySelectorAll('button')].find((button) => button.textContent === 'Übernehmen');
    if (!accept || accept.disabled) throw new Error('Inspected proposal is not available for owner acceptance.');
    accept.click(); })()`);
  await waitFor(() => owner.page.evaluate(`[...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-requests .inline-note[role="status"]')]
    .some((item) => item.checkVisibility() && item.textContent.includes('Vorschlag übernommen'))`), 'owner accepted inspected proposal');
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
  await openProjectView(member.page, 'Board');
  await waitFor(() => member.page.evaluate('Boolean(document.querySelector(".remote-team-board .board-layout-switch"))'),
    'member shared board');
  await waitFor(() => member.page.evaluate(`(() => {
    if (document.querySelector('.team-planner-table')) return true;
    const table = [...document.querySelectorAll('.remote-team-board .board-layout-switch button')]
      .find((button) => button.textContent === 'Tabelle');
    table?.click(); return false;
  })()`), 'member table layout');
  const plannerRow = `[...document.querySelectorAll('.team-planner-table [data-card-id]')]
    .find((row) => row.dataset.cardId === ${JSON.stringify(card.id)})`;
  try {
    await waitFor(() => member.page.evaluate(`(() => {
      const row = ${plannerRow};
      const button = [...(row?.querySelectorAll('button') ?? [])]
        .find((item) => item.textContent.includes('Änderung vorschlagen'));
      if (button) { button.click(); return true; }
      [...document.querySelectorAll('.remote-team-board .board-layout-switch button')]
        .find((item) => item.textContent === 'Tabelle')?.click();
      return false; })()`), 'member table proposal action');
  } catch (error) {
    const state = await member.page.evaluate(`({ table: Boolean(document.querySelector('.team-planner-table')),
      card: Boolean(${plannerRow}),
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
  await openDecision(owner.page, card, tableProposal.id);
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
  await selectTeamArea(owner.page, 'manager');
  await waitFor(() => owner.page.evaluate(`(() => {
    const settings = document.querySelector('.team-manager-settings');
    if (!settings?.querySelector('summary')?.checkVisibility()) return false;
    if (!settings.open) settings.querySelector('summary').click();
    return settings.querySelector('.team-manager-fields label:first-child select')?.value === ${JSON.stringify(managerAgent.id)} &&
      settings.querySelector('.team-manager-member-questions input:not(:disabled)')?.checkVisibility();
  })()`), 'saved manager profile and member question settings');
  await owner.page.evaluate(`(() => {
    const settings = document.querySelector('.team-manager-settings');
    const grant = settings.querySelector('.team-manager-member-questions input[type="checkbox"]');
    if (!(grant instanceof HTMLInputElement) || !grant.checkVisibility() || grant.disabled || grant.checked) throw new Error('Member questions are not disabled by default.');
    grant.click();
    [...settings.querySelectorAll('button')].find((button) => button.textContent === 'Auswahl speichern')?.click();
  })()`);
  await waitFor(() => owner.page.evaluate(`window.studio.teamManagerSettings(${JSON.stringify(hosted.workspaceId)})
    .then((settings) => settings.revision === 2 && settings.memberQuestionsEnabled === true)`),
  'owner granted member questions through UI');
  await member.page.command('Page.bringToFront');
  await member.page.evaluate('window.focus()');
  await selectTeamArea(member.page, 'discussion');
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-topic select option')]
    .find((option) => option.value === ${JSON.stringify(card.id)}))`), 'member card topic after Manager grant');
  await member.page.evaluate(`(() => { const select = document.querySelector('.team-discussion-topic select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(card.id)});
    select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => member.page.evaluate(`Boolean([...document.querySelectorAll('.team-discussion-messages li')]
    .find((item) => item.textContent.includes(${JSON.stringify(sourceBody)}) &&
      [...item.querySelectorAll('button')].some((button) => button.textContent === 'Manager zu dieser Nachricht fragen')))`),
  'member Manager action on saved team message');
  await waitFor(() => member.page.evaluate(savedManagerVisible), 'member sees the same Manager in the chat composer');
  if (await member.page.evaluate(`Boolean(document.querySelector('.team-manager-describe'))`))
    throw new Error('A member without the right to open card descriptions can send them to the Manager.');
  if (await member.page.evaluate(`[...document.querySelectorAll('.team-manager-configure')].some((item) => item.checkVisibility())`))
    throw new Error('A member with permission to ask the Manager can also configure it.');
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
      await member.page.evaluate(`document.querySelector('dialog.project-chat-layer[open] .project-chat-close').click()`);
      await waitFor(() => member.page.evaluate(`!document.querySelector('dialog.project-chat-layer[open]')`), 'close before changing theme');
      await member.page.evaluate(`document.querySelector('.theme-toggle').click()`);
      await member.page.evaluate(`document.querySelector('.project-chat-launcher').click()`);
      await waitFor(() => member.page.evaluate(`document.querySelector('dialog.project-chat-layer[open] .team-discussion-topic select')?.value
        === ${JSON.stringify(card.id)} && document.querySelector('.team-manager-reply')?.checkVisibility()`), 'restored topic after changing theme');
      await member.page.command('Emulation.setDeviceMetricsOverride', { width: 430, height: 760,
        deviceScaleFactor: 1, mobile: false });
      await member.page.evaluate(`document.querySelector('.team-project-discussion')?.scrollIntoView({ block: 'start' })`);
      await delay(150);
      const narrow = await member.page.command('Page.captureScreenshot', { format: 'png', fromSurface: true });
      writeFileSync(process.env.BRANCHLOOM_TEAM_CHAT_CAPTURE_NARROW, Buffer.from(narrow.data, 'base64'));
      await member.page.command('Emulation.clearDeviceMetricsOverride');
    }
  }
  const memberReply = await member.page.evaluate(`window.studio.listTeamManagerReplies({ expectedMemberId: ${JSON.stringify(joined.memberId)},
    workspaceId: ${JSON.stringify(hosted.workspaceId)}, projectId: ${JSON.stringify(project.id)},
    topicCardId: ${JSON.stringify(card.id)} }).then((items) => items.find((item) =>
      item.question === 'What should the team check next?'))`);
  if (!memberReply || memberReply.sourceMessageId !== source.id ||
    !memberReply.citedMessageIds.includes(source.id))
    throw new Error('Member question lost its selected human source.');
  const ownerSeesMemberReply = await owner.page.evaluate(`window.studio.listTeamManagerReplies({ expectedMemberId: ${JSON.stringify(hosted.members[0].id)},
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
  const overviewReply = await member.page.evaluate(`window.studio.listTeamManagerReplies({ expectedMemberId: ${JSON.stringify(joined.memberId)},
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
  await openDecision(owner.page, card, memberProposal.id);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(memberStep)})))`),
  'owner sees member Manager proposal');
  await owner.page.evaluate(`(() => {
    const request = [...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
      .find((item) => item.textContent.includes(${JSON.stringify(memberStep)}));
    const accept = [...request.querySelectorAll('button')].find((button) => button.textContent === 'Übernehmen');
    if (!accept?.disabled) throw new Error('Owner could accept the member Manager proposal without source review.');
    [...request.querySelectorAll('button')].find((button) => button.textContent === 'Quelle prüfen').click();
  })()`);
  await waitFor(() => owner.page.evaluate(`Boolean([...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
    .find((item) => item.textContent.includes(${JSON.stringify(memberStep)}) &&
      item.querySelector('.team-planning-source')?.textContent.includes(${JSON.stringify(sourceBody)}) &&
      item.querySelector('.team-planning-source')?.textContent.includes('First agree on the review owner and navigation scope.')))`),
  'owner reviewed exact member Manager sources');
  await owner.page.evaluate(`(() => {
    const request = [...document.querySelectorAll('.card-drawer .card-team-draft .team-planning-request')]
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
  const denied = await member.page.evaluate(`window.studio.requestTeamManagerReply({ expectedMemberId: ${JSON.stringify(joined.memberId)},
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
