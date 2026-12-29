import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import { requireMemberResultReviews } from '../../src/main/board-reviews';
import { decisionContext, decisionsPrompt } from '../../src/main/chat-decisions';
import { decideDecisionDraft, suggestDecisions } from '../../src/main/decisions';
import { decideDesignGuide } from '../../src/main/design-guide';
import { decideProjectStyle, setCardStyle, styleContext } from '../../src/main/project-style';
import { emptyStyle } from '../../src/shared/project-style';
import { addStarterRules, updateReviewRule } from '../../src/main/review-rules';
import { cardFingerprint } from '../../src/main/integration-queue';
import { rememberReader } from '../../src/main/run-proof';
import { recordUnstartedSession } from '../../src/main/local-launch-observations';
import { composeStart, decisionsPart, projectRulePart } from '../../src/main/start-package';
import { bindDecisionSources, decisionDeliveries, exchangeManagerDecisions, managerDecisionBasis, managerDecisionStale, requireCurrentManagerRevision } from '../../src/main/manager-run-decisions';
import { recordSessionStartPackage } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { wasTaskRevisedDuringSession } from '../../src/main/task-revisions';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { acceptTeamMemberInvite, changeTeamAgentBase, claimTeamMemberRun, createTeamMemberInvite, createTeamWorkspace,
  reportTeamMemberRun, reserveTeamMemberRun } from '../../src/main/team-workspace';
import { decisionPost } from '../../src/shared/team-decision';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-'));
  const file = join(root, 'team.sqlite');
  const store = new StudioStore(file);
  const bridge = new AgentCardMetadataBridge(store, () => undefined);
  onTestFinished(() => { bridge.close(); if (store.db.open) store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const path = join(root, 'project');
  mkdirSync(path);
  const projectId = store.createProject({ name: 'Cafe', path }).id, columnId = store.snapshot(projectId).columns[0]!.id;
  const card = (title: string) => store.createCard({ projectId, columnId, title });
  const menu = card('Coffee menu'), checkout = card('Coffee checkout'), station = card('Station');
  const run = (cardId: string, leaveOut = false) => {
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id });
    recordSessionStartPackage(store, session.id, { characters: 10, parts: [{ id: 'title', characters: 10 }],
      left: leaveOut ? [{ id: 'decisions', reason: 'chosen' }] : [] });
    return session.id;
  };
  const propose = (what: string, replaces: string[] = []) => suggestDecisions(store, projectId,
    [{ decision: what, reason: '', cards: [menu.id, checkout.id], words: what, replaces }], what)[0]!;
  const keep = (id: string) => decideDecisionDraft(store, { projectId, id, keep: true, language: 'en' })!;
  const call = (id: string) => {
    const env = bridge.environment(id);
    return async (input: object) => fetch(env.BRANCHLOOM_AGENT_QUESTION_URL!, {
      method: 'POST', headers: { authorization: 'Bearer ' + env.BRANCHLOOM_AGENT_QUESTION_TOKEN!, 'content-type': 'application/json' },
      body: JSON.stringify(input) });
  };
  return { file, store, projectId, bridge, card, menu, checkout, station, run, propose, keep, call };
}

const read = { decisions: 'read' };
const reply = (receipt: string, outcome = 'considered') => ({ decisions: 'reply', receipt, outcome });

function styledProject() {
  const f = fixture();
  const { store, projectId } = f;
  const choose = (expectedRevision: number, summary: string) => decideProjectStyle(store, {
    projectId, action: 'useStyle', expectedRevision, card: { ...emptyStyle(), summary },
  });
  const task = (cardId: string, omit = false) => composeStart([
    { id: 'title', text: 'Task' }, { id: 'style', text: styleContext(store, projectId, cardId) },
  ], omit ? ['style'] : []);
  const start = (cardId: string, omit = false) => {
    const { id } = store.createSession({ cardId, agentId: store.agents()[0]!.id });
    const launch = task(cardId, omit);
    bindDecisionSources(store, id, null, [], undefined, launch);
    recordSessionStartPackage(store, id, launch);
    return id;
  };
  return { ...f, choose, task, start };
}

it('binds changes and withdrawal to the delivered style and expires a prior receipt', () => {
  const { store, projectId, menu, checkout, start, choose } = styledProject();
  expect(managerDecisionBasis(store, menu.id)).toEqual([]);
  choose(0, 'Warm paper');
  setCardStyle(store, checkout.id, false);
  const id = start(menu.id);
  const basis = managerDecisionBasis(store, menu.id);
  expect(basis).toHaveLength(1);
  expect(managerDecisionBasis(store, checkout.id)).toEqual([]);
  expect(exchangeManagerDecisions(store, id, read)).toEqual({ status: 'unchanged' });
  choose(1, 'Plain wood');
  expect(managerDecisionBasis(store, menu.id)).not.toEqual(basis);
  expect(decisionDeliveries(store, projectId)).toMatchObject([{ card: menu.title, status: 'waiting' }]);
  expect(() => requireCurrentManagerRevision(store, menu.id)).toThrow('decision');
  const first = exchangeManagerDecisions(store, id, read) as { receipt: string };
  expect(first).toMatchObject({ style: styleContext(store, projectId, menu.id), complete: true });
  expect(JSON.stringify(first)).not.toContain('Warm paper');
  expect(JSON.stringify(store.db.prepare('SELECT * FROM manager_run_decisions').all())).not.toMatch(/Warm paper|Plain wood/);
  setCardStyle(store, menu.id, false);
  expect(() => exchangeManagerDecisions(store, id, reply(first.receipt))).toThrow('expired');
  const off = exchangeManagerDecisions(store, id, read) as { receipt: string };
  expect(off).toMatchObject({ style: '' });
  exchangeManagerDecisions(store, id, reply(off.receipt));
  choose(2, 'Cool stone');
  expect(managerDecisionStale(store, id)).toBe(false);
  setCardStyle(store, menu.id, true);
  const next = exchangeManagerDecisions(store, id, read) as { receipt: string };
  expect(next).toMatchObject({ style: expect.stringContaining('Cool stone') });
  exchangeManagerDecisions(store, id, reply(next.receipt));
  decideProjectStyle(store, { projectId, action: 'stopStyle', expectedRevision: 3 });
  expect(managerDecisionStale(store, id)).toBe(true);
  expect(exchangeManagerDecisions(store, id, read)).toMatchObject({ style: '' });
});

it.each(['chosen', 'size', 'sensitive'])('keeps a style omitted for %s out of later rule deliveries', reason => {
  const { store, projectId, menu, choose, start } = styledProject();
  choose(0, 'Private palette');
  const id = start(menu.id, true);
  store.db.prepare('UPDATE session_start_packages SET left_json=?, told_json=? WHERE session_id=?')
    .run(JSON.stringify([{ id: 'style', reason }]), JSON.stringify({ style: 'draft' }), id);
  choose(1, 'Updated palette');
  expect(managerDecisionStale(store, id)).toBe(false);
  expect(managerDecisionBasis(store, menu.id)).toEqual([]);
  addStarterRules(store, { projectId, rules: ['Keep all routes.'] });
  const update = exchangeManagerDecisions(store, id, read) as { receipt: string };
  expect(update).toMatchObject({ style: '', projectRules: ['Keep all routes.'] });
  expect(JSON.stringify(update)).not.toContain('palette');
  exchangeManagerDecisions(store, id, reply(update.receipt));
  expect(managerDecisionStale(store, id)).toBe(false);
});

it('recovers only proven launch versions on an older database and never substitutes today’s style', () => {
  const { store, file, menu, checkout, station, choose, start } = styledProject();
  choose(0, 'Yellow');
  const old = start(menu.id);
  choose(1, 'Orange');
  const current = start(checkout.id), unknown = start(station.id);
  store.db.prepare('UPDATE session_start_packages SET parts_json=? WHERE session_id=?')
    .run(JSON.stringify([{ id: 'style', characters: 20 }]), unknown);
  store.db.exec("UPDATE manager_run_decisions SET original='[]', offered='[]', outcome='considered'");
  store.close();
  const reopened = new StudioStore(file);
  try {
    expect(managerDecisionStale(reopened, old)).toBe(true);
    expect(managerDecisionStale(reopened, current)).toBe(false);
    expect(managerDecisionStale(reopened, unknown)).toBe(true);
  } finally { reopened.close(); }
});

it('refuses silent continuation or a stale style at spawn but accepts a confirmed replacement in the new task', () => {
  const { store, menu, choose, start, task } = styledProject();
  choose(0, 'Green');
  const id = start(menu.id), thread = randomUUID(), oldTask = task(menu.id);
  store.db.prepare('UPDATE sessions SET codex_thread_id=? WHERE id=?').run(thread, id);
  store.finishSession(id, 'exited', 0);
  choose(1, 'Blue');
  const next = store.createSession({ cardId: menu.id, agentId: store.agents()[0]!.id });
  expect(() => bindDecisionSources(store, next.id, thread, [])).toThrow('Projektstil');
  expect(() => bindDecisionSources(store, next.id, thread, [], undefined, oldTask)).toThrow('Projektstil');
  const replacement = task(menu.id);
  bindDecisionSources(store, next.id, thread, [], undefined, replacement);
  recordSessionStartPackage(store, next.id, replacement);
  expect(managerDecisionStale(store, next.id)).toBe(false);
});

it('requires a delivered withdrawal and does not confuse it with an omitted or replaced style', () => {
  const { store, menu, choose, start } = styledProject();
  choose(0, 'No bright flashes');
  const id = start(menu.id), thread = randomUUID();
  store.db.prepare('UPDATE sessions SET codex_thread_id=? WHERE id=?').run(thread, id);
  store.finishSession(id, 'exited', 0);
  const next = store.createSession({ cardId: menu.id, agentId: store.agents()[0]!.id });
  const bind = (styleWithdrawn: boolean, left: Array<{ id: 'style'; reason: 'sensitive' | 'size' }> = []) =>
    bindDecisionSources(store, next.id, thread, [], undefined, { parts: [], left, styleWithdrawn });
  expect(() => bind(true)).toThrow('Projektstil');
  expect(() => bind(true, [{ id: 'style', reason: 'sensitive' }])).toThrow('Projektstil');
  setCardStyle(store, menu.id, false);
  expect(() => bind(false)).toThrow('Projektstil');
  expect(() => bind(true, [{ id: 'style', reason: 'size' }])).toThrow('Projektstil');
  bind(true);
  expect(managerDecisionStale(store, next.id)).toBe(false);
});

it('only binds a team-approved style to a member result and never forwards a private palette', () => {
  const { store, projectId, menu, checkout, choose, run } = styledProject();
  choose(0, 'Personal palette');
  const { credential } = createTeamWorkspace(store.db, { workspaceName: 'Cafe team', projectId, ownerName: 'Owner' });
  changeTeamAgentBase(store, credential, projectId, true, { kind: 'commit', commit: 'a'.repeat(40), expectedRevision: 0 });
  const local = run(checkout.id);
  expect(styleContext(store, projectId, menu.id)).toBe('');
  expect(exchangeManagerDecisions(store, local, read)).toEqual({ status: 'unchanged' });
  choose(1, 'Team palette');
  const update = exchangeManagerDecisions(store, local, read);
  expect(update).toMatchObject({ style: expect.stringContaining('Team palette') });
  expect(JSON.stringify(update)).not.toContain('Personal palette');
  store.finishSession(local, 'exited', 0);
  const reserved = reserveTeamMemberRun(store, { credential, projectId, cardId: menu.id, expectedRevision: 0, deviceId: randomUUID(),
    mutationId: randomUUID(), coordinationVersion: 1 }, new Date(), true).run;
  const claim = claimTeamMemberRun(store, { credential, projectId, deviceId: reserved.deviceId, runId: reserved.id }, true);
  expect(JSON.stringify(claim)).toContain('Team palette');
  expect(JSON.stringify(claim)).not.toContain('Personal palette');
  choose(2, 'Revised palette');
  expect(() => requireMemberResultReviews(store.db, projectId, menu.id, reserved.id)).toThrow('team decision');
});

it('keeps proposals private, relays only an approved exception, and requires a separate current receipt from each affected card', async () => {
  const { store, bridge, projectId, menu, checkout, station, run, propose, keep, call } = fixture();
  const old = keep(propose('Coffee costs three coins.').id);
  const a = run(menu.id), b = run(checkout.id), c = run(station.id);
  const basis = managerDecisionBasis(store, menu.id);
  const previous = cardFingerprint(store, menu.id), rail = cardFingerprint(store, station.id);
  await bridge.start();
  const menuAgent = call(a), counter = call(b), train = call(c);
  const draft = propose('Only coffee is free. Keep all other prices.', [old.id]);
  expect(await (await menuAgent(read)).json()).toEqual({ status: 'unchanged' });
  expect(managerDecisionBasis(store, menu.id)).toEqual(basis);
  expect(cardFingerprint(store, menu.id)).toEqual(previous);
  expect(decisionDeliveries(store, projectId)).toEqual([]);
  keep(draft.id);
  expect(managerDecisionBasis(store, menu.id)).not.toEqual(basis);
  expect(cardFingerprint(store, menu.id)).not.toEqual(previous);
  expect(cardFingerprint(store, station.id)).toEqual(rail);
  expect(bridge.instructions(projectId)).toContain('"decisions":"read"');
  expect(await (await train(read)).json()).toEqual({ status: 'unchanged' });
  expect(managerDecisionStale(store, c)).toBe(false);
  expect(wasTaskRevisedDuringSession(store, a)).toBe(true);
  expect(() => requireCurrentManagerRevision(store, menu.id)).toThrow('decision');
  const first = await (await menuAgent(read)).json() as { receipt: string };
  expect(first).toMatchObject({ status: 'changed', complete: true, decisions: [{ what: draft.what }] });
  expect(await (await menuAgent(read)).json()).toEqual(first);
  expect((await counter(reply(first.receipt))).status).toBe(409);
  expect((await menuAgent({ ...read, cardId: station.id })).status).toBe(409);
  expect((await menuAgent(reply(first.receipt))).status).toBe(200);
  expect((await menuAgent(reply(first.receipt))).status).toBe(409);
  expect(() => requireCurrentManagerRevision(store, menu.id)).not.toThrow();
  expect(() => requireCurrentManagerRevision(store, checkout.id)).toThrow('decision');
  expect(wasTaskRevisedDuringSession(store, a)).toBe(false);
  const words = decisionsPrompt(decisionContext(store, projectId, ['Coffee'])).join('\n');
  expect(words).toContain('"status":"considered"');
  expect(words).toContain('"status":"waiting"');
  expect(words).not.toContain('Station');
  expect(managerDecisionStale(store, b)).toBe(true);
  bridge.revoke(a);
  expect((await menuAgent(read)).status).toBe(401);
});

it('rejects outdated acknowledgments, keeps unanswered changes blocked on restart and respects an omitted context part', () => {
  const { file, store, menu, checkout, run, propose, keep } = fixture();
  const a = run(menu.id), b = run(checkout.id, true);
  const old = keep(propose('Use coins for coffee.').id);
  const first = exchangeManagerDecisions(store, a, read) as { receipt: string };
  expect(() => exchangeManagerDecisions(store, b, read)).toThrow('unavailable');
  keep(propose('Use no coins for coffee.', [old.id]).id);
  expect(() => exchangeManagerDecisions(store, a, reply(first.receipt))).toThrow('expired');
  const current = exchangeManagerDecisions(store, a, read) as { receipt: string };
  expect(current.receipt).not.toBe(first.receipt);
  exchangeManagerDecisions(store, a, reply(current.receipt, 'question'));
  store.finishSession(a, 'exited', 0);
  expect(() => exchangeManagerDecisions(store, a, read)).toThrow('unavailable');
  store.close();
  const reopened = new StudioStore(file);
  try {
    expect(() => requireCurrentManagerRevision(reopened, menu.id)).toThrow('decision');
    const review = reopened.createSession({ cardId: menu.id, agentId: reopened.agents()[0]!.id });
    rememberReader(reopened, review.id);
    reopened.finishSession(review.id, 'exited', 0);
    expect(() => requireCurrentManagerRevision(reopened, menu.id)).toThrow('decision');
    reopened.createSession({ cardId: menu.id, agentId: reopened.agents()[0]!.id });
    expect(() => requireCurrentManagerRevision(reopened, menu.id)).not.toThrow();
  } finally { reopened.close(); }
});

it('never accepts a new decision through an old thread or a denied restart', () => {
  const { store, menu, run, propose, keep } = fixture();
  const id = run(menu.id), thread = randomUUID();
  store.db.prepare('UPDATE sessions SET codex_thread_id=? WHERE id=?').run(thread, id);
  store.finishSession(id, 'exited', 0);
  keep(propose('Stop charging for coffee.').id);
  const retry = run(menu.id);
  expect(() => bindDecisionSources(store, retry, thread, [])).toThrow('Entscheidung');
  recordUnstartedSession(store, retry);
  expect(() => requireCurrentManagerRevision(store, menu.id)).toThrow('decision');
});

it('separates private and approved team decisions even when the titles match', () => {
  const { store, projectId, menu, run, propose, keep } = fixture();
  const before = run(menu.id);
  keep(propose('Private coffee choice.').id);
  const team = createTeamWorkspace(store.db, { workspaceName: 'Cafe team', projectId, ownerName: 'Owner' });
  const other = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, team.credential, team.workspaceId, 'developer').secret, 'Member');
  expect(() => exchangeManagerDecisions(store, before, read)).toThrow('scope');
  store.finishSession(before, 'exited', 0);
  const agent = run(menu.id);
  const post = (credential: string, what: string) => postTeamProjectMessage(store, { credential, projectId, mutationId: randomUUID(), topicCardId: null,
    body: decisionPost({ what, why: '', cards: [{ id: menu.id, title: menu.title }], replaces: [] }) });
  post(other.credential, 'Unapproved coffee choice.');
  expect(exchangeManagerDecisions(store, agent, read)).toEqual({ status: 'unchanged' });
  post(team.credential, 'Confirmed coffee choice.');
  const result = exchangeManagerDecisions(store, agent, read);
  expect(result).toMatchObject({ status: 'changed', decisions: [{ what: 'Confirmed coffee choice.' }] });
  expect(JSON.stringify(result)).not.toMatch(/Private|Unapproved/);
  expect(decisionDeliveries(store, projectId)).toEqual([]);
});

it('upgrades earlier work once, without fabricating a receipt or losing a later change on restart', () => {
  const { store, file, projectId, menu, run, propose, keep } = fixture();
  const before = keep(propose('Keep the original coffee prices.').id);
  const original = run(menu.id);
  store.finishSession(original, 'exited', 0);
  store.db.exec('DROP TABLE manager_run_decisions; DROP TABLE manager_member_decisions');
  store.close();
  const upgraded = new StudioStore(file);
  try {
    expect(managerDecisionStale(upgraded, original)).toBe(false);
    expect(decisionDeliveries(upgraded, projectId)).toEqual([]);
    const words = 'Coffee is now free.';
    const [draft] = suggestDecisions(upgraded, projectId, [{ decision: words, words, cards: [menu.id], reason: '', replaces: [before.id] }], words);
    decideDecisionDraft(upgraded, { projectId, id: draft!.id, keep: true, language: 'en' });
  } finally { upgraded.close(); }
  const reopened = new StudioStore(file);
  try {
    expect(managerDecisionStale(reopened, original)).toBe(true);
    expect(reopened.db.prepare('SELECT receipt, outcome FROM manager_run_decisions WHERE session_id=?').get(original))
      .toEqual({ receipt: null, outcome: null });
  } finally { reopened.close(); }
});

it('blocks superseded team results and reservations at the host without sending private text or stopping other cards', () => {
  const { store, projectId, menu, station, checkout } = fixture();
  const { credential } = createTeamWorkspace(store.db, { workspaceName: 'Cafe team', projectId, ownerName: 'Owner' });
  changeTeamAgentBase(store, credential, projectId, true, { kind: 'commit', commit: 'a'.repeat(40), expectedRevision: 0 });
  const reserve = (cardId: string) => {
    const expectedRevision = store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
    const { run } = reserveTeamMemberRun(store, { credential, projectId, cardId, expectedRevision, deviceId: randomUUID(),
      mutationId: randomUUID(), coordinationVersion: 1 }, new Date(), true);
    return { credential, projectId, deviceId: run.deviceId, runId: run.id };
  };
  const old = reserve(menu.id), queued = reserve(checkout.id), independent = reserve(station.id);
  expect(claimTeamMemberRun(store, old, true).claimed).toBe(true);
  reportTeamMemberRun(store, { ...old, state: 'running' });
  postTeamProjectMessage(store, { credential, projectId, mutationId: randomUUID(), topicCardId: null,
    body: decisionPost({ what: 'Only coffee is free.', why: '', cards: [menu, checkout], replaces: [] }) });
  reportTeamMemberRun(store, { ...old, state: 'succeeded', exitCode: 0, changedPaths: ['prices.cjs'] });
  expect(() => requireMemberResultReviews(store.db, projectId, menu.id, old.runId)).toThrow('team decision');
  expect(() => claimTeamMemberRun(store, queued, true)).toThrow('team decision');
  expect(claimTeamMemberRun(store, independent, true).claimed).toBe(true);
});

it('checks five concurrent writers separately, including a prerequisite and an uncertain match without a manual link', () => {
  const { store, projectId, card, run, keep } = fixture();
  const seats = card('Seats'), camera = card('Camera'), aisle = card('Aisle width between windows');
  const music = card('Music'), timetable = card('Timetable');
  store.db.prepare('INSERT INTO card_run_dependencies(child_card_id,prerequisite_card_id,created_at) VALUES (?,?,?)')
    .run(camera.id, seats.id, new Date().toISOString());
  const runs = [seats, camera, aisle, music, timetable].map(item => run(item.id));
  const what = 'Increase carriage width and align windows.';
  const draft = suggestDecisions(store, projectId, [{ decision: what, reason: '', cards: [seats.id], words: what, replaces: [] }], what)[0]!;
  expect(runs.map(id => managerDecisionStale(store, id))).toEqual([false, false, false, false, false]);
  keep(draft.id);
  expect(runs.map(id => managerDecisionStale(store, id))).toEqual([true, true, true, false, false]);
  expect(exchangeManagerDecisions(store, runs[0]!, read)).toMatchObject({ decisions: [{ what, via: 'direct' }] });
  const uncertain = exchangeManagerDecisions(store, runs[2]!, read) as { receipt: string };
  expect(uncertain).toMatchObject({ decisions: [{ what, via: 'possible' }] });
  expect(() => exchangeManagerDecisions(store, runs[2]!, reply(uncertain.receipt))).toThrow();
  exchangeManagerDecisions(store, runs[2]!, reply(uncertain.receipt, 'question'));
  expect(() => requireCurrentManagerRevision(store, aisle.id)).toThrow('decision');
  expect(() => requireCurrentManagerRevision(store, camera.id)).toThrow('decision');
  expect(exchangeManagerDecisions(store, runs[1]!, read)).toMatchObject({ decisions: [{ what, via: 'prerequisite' }] });
  expect(exchangeManagerDecisions(store, runs[3]!, read)).toEqual({ status: 'unchanged' });
  expect(() => requireCurrentManagerRevision(store, timetable.id)).not.toThrow();
});

it('binds receipts and integration evidence to effective project rules and approved design, including withdrawal', () => {
  const { store, projectId, menu, run } = fixture();
  const id = run(menu.id);
  const scope = { projectId, workspaceId: null };
  decideDesignGuide(store, { ...scope, expectedRevision: 0, action: 'save', draft: { text: 'Use legible headings.', requestScreenshot: false } });
  expect(managerDecisionStale(store, id)).toBe(false);
  const rule = addStarterRules(store, { projectId, rules: ['Keep the public API compatible.'] })[0]!;
  const first = exchangeManagerDecisions(store, id, read) as { receipt: string };
  expect(first).toMatchObject({ projectRules: [rule.body], design: '' });
  decideDesignGuide(store, { ...scope, expectedRevision: 1, action: 'approve' });
  expect(() => exchangeManagerDecisions(store, id, reply(first.receipt))).toThrow('expired');
  const current = exchangeManagerDecisions(store, id, read) as { receipt: string };
  expect(current).toMatchObject({ projectRules: [rule.body], design: expect.stringContaining('legible headings'), version: expect.any(String) });
  exchangeManagerDecisions(store, id, reply(current.receipt));
  expect(() => requireCurrentManagerRevision(store, menu.id)).not.toThrow();
  const tested = cardFingerprint(store, menu.id);
  updateReviewRule(store, { projectId, id: rule.id, enabled: false });
  expect(cardFingerprint(store, menu.id)).not.toBe(tested);
  expect(() => requireCurrentManagerRevision(store, menu.id)).toThrow();
  const change = exchangeManagerDecisions(store, id, read) as { receipt: string };
  expect(change).toMatchObject({ projectRules: [] });
  exchangeManagerDecisions(store, id, reply(change.receipt));
  updateReviewRule(store, { projectId, id: rule.id, body: 'Disabled draft.' });
  expect(managerDecisionStale(store, id)).toBe(false);
  decideDesignGuide(store, { ...scope, expectedRevision: 2, action: 'revoke' });
  expect(managerDecisionStale(store, id)).toBe(true);
});

it('compares a hosted reservation against released hosted rules exclusively', () => {
  const { store, projectId, menu } = fixture();
  const { credential } = createTeamWorkspace(store.db, { workspaceName: 'Cafe team', projectId, ownerName: 'Owner' });
  changeTeamAgentBase(store, credential, projectId, true, { kind: 'commit', commit: 'a'.repeat(40), expectedRevision: 0 });
  const { run } = reserveTeamMemberRun(store, { credential, projectId, cardId: menu.id, expectedRevision: 0, deviceId: randomUUID(),
    mutationId: randomUUID(), coordinationVersion: 1 }, new Date(), true);
  addStarterRules(store, { projectId, rules: ['Device-only rule.'] });
  const claim = claimTeamMemberRun(store, { credential, projectId, deviceId: run.deviceId, runId: run.id }, true);
  expect(claim.claimed).toBe(true);
  expect(JSON.stringify(claim)).not.toContain('Device-only');
  store.db.prepare('INSERT INTO team_agent_rules VALUES(?,?,?,?)').run(projectId, 1, JSON.stringify([{ enabled: true, body: 'Use API v2.' }]), new Date().toISOString());
  expect(() => requireMemberResultReviews(store.db, projectId, menu.id, run.id)).toThrow('team decision');
});

it('tracks a confirmed label-only decision without treating a topic hit as a binding order', () => {
  const { store, projectId, menu, station, run } = fixture();
  store.updateCard({ id: menu.id, labels: ['Preise'] });
  const note = store.saveNote({ projectId, title: 'Alles in Euro.', body: '', tags: ['entscheidung', 'preise'], links: [] });
  const affected = run(menu.id), other = run(station.id);
  store.saveNote({ projectId, id: note.id, title: 'Alles in Franken.', body: '', tags: ['entscheidung', 'preise'], links: [] });
  expect(managerDecisionStale(store, affected)).toBe(true);
  expect(managerDecisionStale(store, other)).toBe(false);
  expect(exchangeManagerDecisions(store, affected, read)).toMatchObject({ decisions: [{ what: 'Alles in Franken.', via: 'possible' }] });
});

it('retains the identity of a note selected by the private task alone, never the task text', () => {
  const { store, projectId, station, run } = fixture();
  const note = store.saveNote({ projectId, title: 'Die Musik ist leise.', body: '', tags: ['entscheidung'], links: [] });
  const part = decisionsPart(store, station, 'Mach auch die Musik an, aber leise.');
  expect(part?.decisions).toMatchObject([{ id: note.id }]);
  const id = run(station.id);
  bindDecisionSources(store, id, null, part!.decisions!);
  expect(store.db.prepare('SELECT selected FROM manager_run_decisions WHERE session_id=?').pluck().get(id)).toBe(JSON.stringify([note.id]));
  expect(managerDecisionStale(store, id)).toBe(false);
  const tested = cardFingerprint(store, station.id);
  store.saveNote({ projectId, id: note.id, title: 'Kein Ton.', body: '', tags: ['entscheidung'], links: [] });
  expect(managerDecisionStale(store, id)).toBe(true);
  expect(cardFingerprint(store, station.id)).not.toBe(tested);
});

it('compares exact older rule receipts instead of treating all pre-upgrade results as current or stale', () => {
  const { store, file, projectId, menu, checkout } = fixture();
  const rule = addStarterRules(store, { projectId, rules: ['Keep routes private.'] })[0]!;
  const launch = (cardId: string) => {
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id });
    const { characters, parts, left } = composeStart([projectRulePart(store, projectId)!]);
    recordSessionStartPackage(store, session.id, { characters, parts, left });
    store.finishSession(session.id, 'exited', 0);
    return session.id;
  };
  const old = launch(menu.id);
  updateReviewRule(store, { projectId, id: rule.id, body: 'Keep routes and logs private.' });
  const current = launch(checkout.id);
  store.db.exec("UPDATE manager_run_decisions SET original='[]'; ALTER TABLE manager_run_decisions DROP COLUMN selected");
  store.close();
  const reopened = new StudioStore(file);
  try {
    expect(managerDecisionStale(reopened, old)).toBe(true);
    expect(managerDecisionStale(reopened, current)).toBe(false);
  } finally { reopened.close(); }
});
