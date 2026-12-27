import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import { requireMemberResultReviews } from '../../src/main/board-reviews';
import { decisionContext, decisionsPrompt } from '../../src/main/chat-decisions';
import { decideDecisionDraft, suggestDecisions } from '../../src/main/decisions';
import { cardFingerprint } from '../../src/main/integration-queue';
import { rememberReader } from '../../src/main/run-proof';
import { decisionDeliveries, exchangeManagerDecisions, managerDecisionBasis, managerDecisionStale, requireCurrentManagerRevision } from '../../src/main/manager-run-decisions';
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
  return { file, store, projectId, bridge, menu, checkout, station, run, propose, keep, call };
}

const read = { decisions: 'read' };
const reply = (receipt: string, outcome = 'considered') => ({ decisions: 'reply', receipt, outcome });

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
