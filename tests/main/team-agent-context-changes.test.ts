import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { requireTeamProjectCapability, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { AGENT_CONTEXT_WITHHELD, AGENT_RULES_CHANGED, CARD_PATHS_REUSED, checkedPathsReceipt, type AgentRule } from '../../src/shared/team-agent-context';
import { hostedProject } from './agent-context-fixture';
import { teamCardFixture } from './team-card-fixture';

const rule = (body: string, enabled = true): AgentRule => ({ body, enabled });
const token = `${'gh'}p_${'a1B2'.repeat(9)}`;

async function project() {
  const f = await hostedProject();
  const rules = (list: AgentRule[], expectedRevision: number, member = f.owner) => f.client(member).setAgentRules({ ...f.scope(member), expectedRevision, rules: list });
  const paths = (list: string[], member = f.developer, more = {}) => f.client(member).setCardPaths({ ...f.target(member), mutationId: randomUUID(), paths: list, ...more });
  return { ...f, get store() { return f.store; }, rules, paths, read: (member = f.owner) => f.client(member).agentRules(f.scope(member)) };
}

it('lets the owner keep the rules of a hosted project, and hands the ones that are switched on to agents', async () => {
  const f = await project();
  expect(await f.read()).toEqual({ revision: 0, rules: [] });
  expect(await f.rules([rule('Preise immer in Cent.'), rule('Alt.', false)], 0)).toEqual({ revision: 1, rules: [rule('Preise immer in Cent.'), rule('Alt.', false)] });
  await f.restart();
  expect(await f.read(f.developer)).toEqual({ revision: 1, rules: [rule('Preise immer in Cent.'), rule('Alt.', false)] });
  expect((await f.task()).rules).toEqual({ entries: ['Preise immer in Cent.'], total: 1 });
  expect(await f.rules([], 1)).toEqual({ revision: 2, rules: [] });
  expect(await f.task()).not.toHaveProperty('rules');
});

it('shows rules only to people who may start agents, and takes changes only from the owner', async () => {
  const f = await project();
  await f.rules([rule('Preise immer in Cent.')], 0);
  await expect(f.read(f.viewer)).rejects.toThrow('not permitted');
  for (const member of [f.admin, f.developer, f.viewer]) await expect(f.rules([], 1, member)).rejects.toThrow('not permitted');
  expect(await f.read()).toMatchObject({ revision: 1 });
});

it('does not write over rules somebody has not seen', async () => {
  const f = await project();
  await f.rules([rule('Eins.')], 0);
  await expect(f.rules([rule('Zwei.')], 0)).rejects.toThrow(AGENT_RULES_CHANGED);
  expect(await f.read()).toEqual({ revision: 1, rules: [rule('Eins.')] });
});

it('refuses a rule or a path that may name credentials or private paths, and says so', async () => {
  const f = await project();
  await expect(f.rules([rule('Tests zuerst.'), rule(`Anmelden mit ${token}`, false)], 0)).rejects.toThrow(AGENT_CONTEXT_WITHHELD);
  for (const path of ['.env.test', `docs/${token}.md`]) await expect(f.paths(['src/', path])).rejects.toThrow(AGENT_CONTEXT_WITHHELD);
  expect(await f.read()).toEqual({ revision: 0, rules: [] });
  expect(await f.task()).not.toHaveProperty('references');
});

it('changes the files and folders of a card for everybody, once per request', async () => {
  const f = await project();
  const before = f.revision(f.card), request = { ...f.target(), mutationId: randomUUID(), paths: ['src/', 'docs/karte.md'] };
  expect(await f.client(f.developer).setCardPaths(request)).toEqual({ cardId: f.card, revision: before + 1, paths: ['src/', 'docs/karte.md'], repeated: false });
  // A lost reply repeats the same request and changes nothing twice.
  expect(await f.client(f.developer).setCardPaths(request)).toMatchObject({ revision: before + 1, repeated: true });
  await expect(f.client(f.developer).setCardPaths({ ...request, paths: [] })).rejects.toThrow(CARD_PATHS_REUSED);
  await expect(f.paths([], f.developer, { expectedRevision: before })).rejects.toThrow('Card changed');
  await f.restart();
  expect((await f.task()).references).toEqual({ entries: ['src/', 'docs/karte.md'], total: 2 });
  await f.paths([]);
  expect(await f.task()).not.toHaveProperty('references');
});

it('takes paths only from people who may change tasks and see what is there', async () => {
  const f = await project();
  await expect(f.paths(['src/'], f.viewer)).rejects.toThrow('not permitted');
  // Whoever may not start agents does not see the paths, and must not replace them unseen.
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.viewer.id, 'manage_task', true);
  expect(() => requireTeamProjectCapability(f.store.db, f.viewer.credential, f.projectId, 'manage_task')).not.toThrow();
  await expect(f.paths(['src/'], f.viewer)).rejects.toThrow('not permitted');
  expect(await f.task()).not.toHaveProperty('references');
});

it('leaves a card alone while an agent works on it', async () => {
  const f = await project();
  await f.client(f.developer).reserveMemberRun({ ...f.target(), deviceId: randomUUID(), mutationId: randomUUID(), coordinationVersion: 1 });
  await expect(f.paths(['src/'])).rejects.toThrow('reserved this card');
});

it('names on the board only that a team server knows rules and paths, never what they say', async () => {
  const f = await project();
  await f.rules([rule('Preise immer in Cent.')], 0);
  await f.paths(['docs/karte.md']);
  const board = await f.client(f.viewer).board(f.scope(f.viewer));
  expect(board.supportsAgentContext).toBe(true);
  expect(JSON.stringify(board)).not.toMatch(/Cent|karte\.md/);
});

it('takes nothing but complete, bounded lists', async () => {
  const f = await project();
  const send = (body: unknown, suffix = '/agent-rules') => f.raw(suffix, body).then(({ status }) => status);
  const good = { expectedRevision: 0, rules: [rule('Eins.')] };
  for (const wrong of [[], {}, { ...good, more: 1 }, { ...good, expectedRevision: -1 }, { ...good, rules: 'x' }, { ...good, rules: [rule(' ')] }, { ...good, rules: [rule('x'.repeat(2_001))] },
    { ...good, rules: [{ body: 'x' }] }, { ...good, rules: [{ ...rule('x'), id: 1 }] }, { ...good, rules: Array.from({ length: 31 }, (_, at) => rule(`${at}`)) }, { ...good, rules: [rule('x'), rule('x')] }])
    expect(await send(wrong), JSON.stringify(wrong).slice(0, 120)).toBe(400);
  expect(await send(good, '/agent-rules?x=1')).toBe(400);
  const path = { ...f.target(f.owner), mutationId: randomUUID(), paths: ['src/'] }, to = `/cards/${f.card}/paths`;
  for (const wrong of [{ ...path, more: 1 }, { ...path, paths: ['../x'] }, { ...path, paths: ['a', 'a'] }, { ...path, cardId: randomUUID() }, { ...path, mutationId: 'x' }])
    expect(await send(wrong, to), JSON.stringify(wrong).slice(0, 120)).toBe(400);
  expect(await send(path, `${to}?x=1`)).toBe(400);
  expect(await f.read()).toEqual({ revision: 0, rules: [] });
  expect(await send(path, to)).toBe(200);
});

it('believes a team server only the answer to its own change', () => {
  const id = randomUUID(), change = { workspaceId: id, projectId: id, expectedMemberId: id, cardId: id, expectedRevision: 3, mutationId: id, paths: ['src/'] };
  const answer = { cardId: id, revision: 4, paths: ['src/'], repeated: false };
  expect(checkedPathsReceipt(change, answer)).toEqual(answer);
  for (const wrong of [{ revision: 5 }, { paths: ['docs/'] }, { cardId: randomUUID() }, { repeated: 'no' }]) expect(() => checkedPathsReceipt(change, { ...answer, ...wrong })).toThrow('invalid response');
});

it('hands out no rules while the project is archived', async () => {
  let open = true;
  const f = await hostedProject(undefined, (_project, revision) => open && (revision ?? '2') === '2');
  const read = async (headers?: Record<string, string>) => (await f.raw('/agent-rules', undefined, f.owner, headers)).status;
  const active = { 'x-branchloom-project-revision': '2' };
  expect([await read(active), await read()]).toEqual([200, 403]);
  open = false;
  expect(await read(active)).toBe(403);
});

it('is not there on the device that holds the project, which has its own rules and references', async () => {
  const f = await teamCardFixture();
  expect((await f.client().board(f.scope)).supportsAgentContext).toBeUndefined();
  expect((await f.raw('/agent-rules')).status).toBe(404);
  expect((await f.raw('/agent-rules', { expectedRevision: 0, rules: [] })).status).toBe(404);
  expect((await f.raw(`/cards/${f.card.id}/paths`, { ...f.scope, cardId: f.card.id, expectedRevision: 0, mutationId: randomUUID(), paths: [] })).status).toBe(404);
});
