import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { PlannerExecutor } from '../../src/main/workflow-planner';
import { claudeFailures, teamClaudeFailures, type ClaudeCause } from '../../src/shared/claude-failures';
import { teamCardFixture } from './team-card-fixture';

const secret = 'ghp_' + 'a1B2'.repeat(9);

/** A member asks through the real service and the real client. Only the external CLI process is replaced. */
async function fixture(send: typeof fetch = fetch, body = 'Wie weit ist der Automat?') {
  const f = await teamCardFixture(), { admin } = f, scope = { ...f.scope, expectedMemberId: admin.member.id };
  const agent = f.store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  saveTeamManagerSettings(f.store, { credential: f.owner.credential, agentId: agent.id, model: null, effort: null, initiative: 'attentive', memberQuestionsEnabled: true, expectedRevision: 0 });
  const execute = vi.fn<PlannerExecutor>();
  const service = new TeamCoordinatorHttp(f.store, undefined, Date.now, undefined, execute);
  const coordinatorUrl = await service.start();
  onTestFinished(() => service.close());
  const client = new TeamRemoteClient({ get: async () => ({ workspaceId: scope.workspaceId, memberId: admin.member.id, credential: admin.credential, coordinatorUrl }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, send);
  const { id } = postTeamProjectMessage(f.store, { credential: admin.credential, projectId: f.projectId, mutationId: randomUUID(), body, topicCardId: null }).message;
  const ask = (question = body, mutationId: string = randomUUID()) => client.requestTeamManagerReply({ ...scope,
    sourceMessageId: id, question, mutationId, expectedManagerId: agent.id, expectedManagerRevision: 1, language: 'de' });
  const answer = (value: object) => execute.mockImplementation(async ({ outputPath }) => writeFileSync(outputPath, JSON.stringify(value)));
  return { ...f, execute, ask, answer, client };
}

it('names the agent when it cannot answer, not the server that was reachable all along', async () => {
  const f = await fixture(), mutationId = randomUUID();
  f.execute.mockRejectedValue(Error('Workflow agent failed or timed out (1). Review its CLI login and model settings.'));
  await expect(f.ask(undefined, mutationId)).rejects.toThrow('Selected team manager CLI is unavailable or failed.');
  // The same request does not start a second time. The person hears that, too.
  await expect(f.ask(undefined, mutationId)).rejects.toThrow('This member manager request already started.');
  expect(f.execute).toHaveBeenCalledOnce();
});

it.each(Object.keys(claudeFailures) as ClaudeCause[])('passes on why Claude Code did not answer: %s', async cause => {
  const f = await fixture();
  f.execute.mockRejectedValue(Error(claudeFailures[cause]));
  await expect(f.ask()).rejects.toThrow(teamClaudeFailures[cause]);
  // An older app knows the first sentence and shows that one.
  expect(teamClaudeFailures[cause]).toMatch(/^Selected team manager CLI is unavailable or failed\. /);
});

const told = { answer: 'Der Automat steht.', basis: 'project', organizeGoal: '', citedMessageIds: [], citedCardIds: [] };
it.each([['an answer without a form', {}], ['a card nobody supplied', { ...told, citedCardIds: [randomUUID()] }], ['a message nobody supplied', { ...told, citedMessageIds: [randomUUID()] }]])(
  'says that the answer was not usable after %s', async (_name, value) => {
    const f = await fixture();
    f.answer(value);
    await expect(f.ask()).rejects.toThrow('Team manager returned an invalid answer.');
    expect(f.execute).toHaveBeenCalledTimes(2);
  });

it('says that another question is being answered', async () => {
  const f = await fixture();
  let fail!: (reason: Error) => void;
  f.execute.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
  const first = f.ask();
  first.catch(() => {});
  await vi.waitFor(() => expect(f.execute).toHaveBeenCalledOnce());
  await expect(f.ask()).rejects.toThrow('A team manager reply is already running for this project.');
  fail(Error('Workflow agent failed or timed out (1).'));
  await expect(first).rejects.toThrow('Selected team manager CLI');
});

it('says when the questions of a day are used up', async () => {
  const f = await fixture();
  f.execute.mockRejectedValue(Error('Workflow agent failed or timed out (1).'));
  for (let i = 0; i < 20; i++) await expect(f.ask()).rejects.toThrow('Selected team manager CLI');
  await expect(f.ask()).rejects.toThrow('Daily team manager reply limit reached for this member.');
  expect(f.execute).toHaveBeenCalledTimes(20);
});

it('names access data as the reason, but never the place or the text', async () => {
  const f = await fixture();
  const reason = await f.ask('Passt ' + secret + '?').then(() => '', (error: Error) => error.message);
  expect(reason).toBe('Model request contains sensitive content.');
  expect(f.execute).not.toHaveBeenCalled();
});

it.each([[502, 'Coordinator request failed (HTTP 502).'], [503, 'Team agent worker is unavailable.'], [429, 'Coordinator request failed (HTTP 429).']])(
  'blames no agent for a gateway that answers %i by itself', async (status, expected) => {
    const f = await fixture(async (url, init) => init?.method === 'POST' ? new Response('<html>Bad gateway</html>', { status }) : fetch(url, init));
    await expect(f.ask()).rejects.toThrow(expected);
    expect(f.execute).not.toHaveBeenCalled();
  });

it('says that the cards moved on when they changed twice while the manager answered', async () => {
  const f = await fixture();
  let day = 1;
  f.execute.mockImplementation(async ({ outputPath }) => {
    f.store.updateCard({ id: f.card.id, title: 'Automat ' + day++ });
    writeFileSync(outputPath, JSON.stringify({ answer: 'Der Automat steht am Bahnhof.', basis: 'project', organizeGoal: '', citedMessageIds: [], citedCardIds: [f.card.id] }));
  });
  await expect(f.ask()).rejects.toThrow('Team data changed. Reload before retrying.');
  expect(f.execute).toHaveBeenCalledTimes(2);
});
