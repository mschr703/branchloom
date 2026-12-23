import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { cardAgentChoice, setCardAgentChoice } from '../../src/main/card-agent-choice';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { checkedTeamAgent, type TeamAgentSetting } from '../../src/shared/team-card-agent';
import { teamCardFixture } from './team-card-fixture';

const codex: TeamAgentSetting = { kind: 'codex', model: 'gpt-example', effort: 'high' };

async function fixture() {
  const f = await teamCardFixture();
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'manage_task', true);
  const change = (agent: TeamAgentSetting | null, expectedRevision = 0, member = f.editor.member.id) =>
    ({ ...f.scope, expectedMemberId: member, cardId: f.card.id, expectedRevision, mutationId: randomUUID(), agent });
  const read = async (member: Parameters<typeof f.client>[0] = f.editor) =>
    (await f.client(member).board({ ...f.scope, expectedMemberId: member!.member.id }));
  return { ...f, get store() { return f.store; }, change, read };
}

it('shares the fixed agent of a card with everybody who can read the board and names who chose it', async () => {
  const f = await fixture();
  expect((await f.read()).supportsCardAgents).toBe(true);
  expect((await f.read()).cards[0]!.agent).toBeUndefined();
  const input = f.change(codex);
  expect(await f.client(f.editor).setCardAgent(input)).toEqual({ cardId: f.card.id, revision: 1, agent: codex, repeated: false });
  for (const member of [f.editor, f.viewer, f.admin])
    expect((await f.read(member)).cards[0]).toMatchObject({ revision: 1, agent: { ...codex, by: f.editor.member.id, hostReady: false } });
  // A lost reply repeats the same request and changes nothing twice.
  expect(await f.client(f.editor).setCardAgent(input)).toMatchObject({ revision: 1, repeated: true });
  await expect(f.client(f.editor).setCardAgent({ ...input, agent: null })).rejects.toThrow('Mutation ID');
  await f.restart();
  expect((await f.read()).cards[0]!.agent).toMatchObject(codex);
  expect(await f.client(f.editor).setCardAgent(f.change(null, 1))).toMatchObject({ revision: 2, agent: null });
  expect((await f.read()).cards[0]!.agent).toBeUndefined();
});

it('refuses a stale card, a reader, another account and an archived card', async () => {
  const f = await fixture();
  await f.client(f.editor).setCardAgent(f.change(codex));
  await expect(f.client(f.editor).setCardAgent(f.change({ ...codex, effort: 'low' }))).rejects.toThrow('Card changed');
  await expect(f.client(f.viewer).setCardAgent(f.change(null, 1, f.viewer.member.id))).rejects.toThrow('not permitted');
  const foreign = await f.raw(`/cards/${f.card.id}/agent`, f.change(null, 1));
  expect(foreign.status).toBe(403);
  await expect(f.client(f.editor).setCardAgent(f.change(codex, 1))).rejects.toThrow('already uses this agent');
  f.store.setCardArchived({ id: f.card.id, archived: true });
  await expect(f.client(f.editor).setCardAgent(f.change(null, 1))).rejects.toThrow();
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_agents').pluck().get()).toBe(1);
});

it('never accepts a profile, a path, an argument or a level the program does not know', () => {
  for (const value of [null, [], { kind: 'codex' }, { ...codex, command: 'codex' }, { ...codex, kind: 'other' }, { ...codex, model: '--yolo' },
    { ...codex, model: 'a b' }, { ...codex, model: 'C:\\x' }, { ...codex, model: '' }, { ...codex, effort: 'huge' },
    { kind: 'claude', model: null, effort: 'ultra' }, { kind: 'gemini', model: null, effort: 'low' }, { kind: 'custom', model: 'x', effort: null }])
    expect(() => checkedTeamAgent(value)).toThrow('Invalid team card agent');
  expect(checkedTeamAgent({ kind: 'claude', model: 'opus[1m]', effort: 'max' })).toEqual({ kind: 'claude', model: 'opus[1m]', effort: 'max' });
});

it('refuses an own program and a text that looks like a key', async () => {
  const f = await fixture();
  const send = (agent: unknown) => fetch(f.address() + `/v1/projects/${f.projectId}/cards/${f.card.id}/agent`, { method: 'POST',
    headers: { Authorization: 'Bearer ' + f.editor.credential, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f.change(codex), agent }) });
  expect((await send({ kind: 'custom', model: null, effort: null })).status).toBe(400);
  expect((await send({ ...codex, model: 'sk-' + 'a1B2'.repeat(12) })).status).toBe(400);
  expect((await fetch(f.address() + `/v1/projects/${f.projectId}/cards/${f.card.id}/agent`, { method: 'POST',
    headers: { Authorization: 'Bearer ' + f.editor.credential, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...f.change(codex), hostAgentId: 'x' }) })).status).toBe(400);
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_agents').pluck().get()).toBe(0);
});

it('keeps the choice while a run is active and lets it go with the card', async () => {
  const f = await fixture();
  const session = f.store.createSession({ cardId: f.card.id, agentId: f.store.agents()[0]!.id });
  await expect(f.client(f.editor).setCardAgent(f.change(codex))).rejects.toThrow('active agent run');
  f.store.finishSession(session.id, 'exited', 0);
  const revision = (await f.read()).cards[0]!.revision;
  await f.client(f.editor).setCardAgent(f.change(codex, revision));
  f.store.db.prepare('DELETE FROM cards WHERE id=?').run(f.card.id);
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_agents').pluck().get()).toBe(0);
});

it('shows the agent of a column as program, model and level only', async () => {
  const f = await fixture();
  const column = f.store.snapshot(f.projectId).columns[1]!;
  const agent = f.store.saveAgent({ id: 'private-profile', name: 'Privates Konto', kind: 'codex', command: 'codex', args: ['--profile', 'geheim'], model: 'gpt-example', enabled: true });
  f.store.updateColumn({ id: column.id, agentId: agent.id, effort: 'high' });
  const board = await f.read(f.viewer);
  expect(board.columns.find(item => item.id === column.id)!.agent).toEqual({ kind: 'codex', model: 'gpt-example', effort: 'high' });
  expect(board.columns[0]!.agent).toBeUndefined();
  expect(JSON.stringify(await (await f.raw('/board')).json())).not.toMatch(/Privates Konto|geheim|private-profile/);
  f.store.saveAgent({ ...agent, enabled: false });
  expect((await f.read()).columns.find(item => item.id === column.id)!.agent).toBeUndefined();
});

it('starts another agent on the host only after the host released it', async () => {
  const f = await fixture();
  const choice = () => cardAgentChoice(f.store.db, f.card.id);
  expect(choice()).toBeNull();
  await f.client(f.editor).setCardAgent(f.change(codex));
  // Somebody else's choice names no profile of this device, so nothing can start in its place.
  expect(choice()).toMatchObject({ agentId: '', model: 'gpt-example', effort: 'high' });
  expect(() => setCardAgentChoice(f.store, { projectId: f.projectId, cardId: f.card.id, choice: null })).toThrow('Teamprojekt');
});
