import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { cardAgentChoice, setCardAgentChoice } from '../../src/main/card-agent-choice';
import { phasePreview } from '../../src/main/phase-preview';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamAgentSetting } from '../../src/shared/team-card-agent';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

/** The owner's app with a running coordinator, one automatic column and a member who may move cards and start agents. */
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-agent-'));
  const guestRoot = join(root, 'guest');
  mkdirSync(guestRoot);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  onTestFinished(async () => { await host.close(); store.close(); await removeFolder(root); });
  const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure), new TeamJoinAttemptStore(guestRoot, secure));
  const started: string[] = [];
  host.setAgentStarter((_card, agentId) => { started.push(agentId); return { id: randomUUID() }; });
  const agent = (id: string, kind: 'codex' | 'claude' | 'custom', model: string | null = null) =>
    store.saveAgent({ id: randomUUID(), name: `Konto ${id}`, kind, command: kind === 'custom' ? 'eigenes' : kind, args: [], model, enabled: true });
  const columnAgent = agent('spalte', 'codex'), own = agent('eigen', 'claude', 'opus');
  const project = store.createProject({ name: 'Beispielprojekt', path: root });
  const first = store.snapshot(project.id).columns[0]!;
  const auto = store.createColumn({ projectId: project.id, name: 'Umsetzung', agentId: columnAgent.id, autoStart: true });
  const card = store.createCard({ projectId: project.id, columnId: first.id, title: 'Karte' });
  const before = setCardAgentChoice(store, { projectId: project.id, cardId: card.id, choice: { agentId: columnAgent.id, model: null, effort: 'low' } });
  const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
  const invite = await host.invite(project.id, 'editor');
  const member = await guest.beginJoin({ coordinatorUrl: invite.coordinatorUrl, inviteSecret: invite.inviteSecret, displayName: 'Mitglied' });
  for (const right of ['manage_task', 'start_agent'] as const) await host.setCapabilityGrant(project.id, member.memberId, right, true);
  const scope = { projectId: project.id, workspaceId: workspace.workspaceId };
  const read = async () => (await guest.board(scope)).cards.find(item => item.id === card.id)!;
  const fix = async (agent: TeamAgentSetting | null) => guest.setCardAgent({ ...scope, expectedMemberId: member.memberId, cardId: card.id,
    expectedRevision: (await read()).revision, mutationId: randomUUID(), agent });
  const move = async (columnId: string) => guest.moveCard({ ...scope, expectedMemberId: member.memberId, cardId: card.id, columnId, expectedRevision: (await read()).revision, mutationId: randomUUID() });
  const seen = () => cardAgentChoice(store.db, card.id)?.team?.at ?? null;
  return { store, host, project, first, auto, card, agent, own, columnAgent, before, started, read, fix, move, seen,
    choose: (choice: { agentId: string; model: string | null; effort: 'low' | 'high' | null } | null, seenAt = seen()) =>
      host.setCardAgent({ projectId: project.id, cardId: card.id, choice, seenAt }) };
}

it('starts the profile that the owner released instead of the agent of the column', async () => {
  const f = await fixture();
  // A choice from before the project was shared names a profile the team never saw. It does not start by itself.
  expect(f.before).toMatchObject({ effort: 'low' });
  expect(cardAgentChoice(f.store.db, f.card.id)).toBeNull();
  expect(f.store.snapshot(f.project.id)).toMatchObject({ earlierCardAgents: { [f.card.id]: { agentId: f.columnAgent.id, effort: 'low' } } });
  await f.choose({ agentId: f.own.id, model: null, effort: 'high' });
  expect(f.store.snapshot(f.project.id).earlierCardAgents).toBeUndefined();
  expect(f.store.snapshot(f.project.id).cardAgents![f.card.id]!.team).toMatchObject({ kind: 'claude', byName: 'Owner' });
  expect((await f.read()).agent).toMatchObject({ kind: 'claude', model: 'opus', effort: 'high', hostReady: true });
  expect(JSON.stringify(await f.read())).not.toContain('Konto');
  expect(f.started).toEqual([]);
  expect((await f.move(f.auto.id)).agentLaunch?.state).toBe('started');
  expect(f.started).toEqual([f.own.id]);
});

it('starts nothing for a choice of somebody else until the owner releases it', async () => {
  const f = await fixture();
  await f.fix({ kind: 'claude', model: null, effort: 'high' });
  expect((await f.read()).agent).toMatchObject({ hostReady: false });
  expect(phasePreview(f.store, { projectId: f.project.id, columnId: f.auto.id, cardId: f.card.id }).entry).toMatchObject({ agent: null, fixed: true,
    blockers: [expect.stringContaining('noch nicht freigegeben')] });
  await expect(f.move(f.auto.id)).rejects.toThrow('not released on the host device');
  expect(f.store.card(f.card.id).columnId).toBe(f.first.id);
  expect(f.started).toEqual([]);
  expect((await f.choose({ agentId: f.own.id, model: null, effort: 'high' }))).toMatchObject({ agentId: f.own.id, model: 'opus' });
  await f.move(f.auto.id);
  expect(f.started).toEqual([f.own.id]);
  // Another choice ends the release, also when it names the same program.
  await f.move(f.first.id);
  await f.fix({ kind: 'claude', model: 'opus', effort: 'low' });
  expect((await f.read()).agent).toMatchObject({ hostReady: false });
  await expect(f.move(f.auto.id)).rejects.toThrow('not released on the host device');
  // Back to the column, its own agent starts again.
  await f.fix(null);
  await f.move(f.auto.id);
  expect(f.started).toEqual([f.own.id, f.columnAgent.id]);
});

it('leaves the name of the person who chose when the owner only releases it', async () => {
  const f = await fixture();
  await f.fix({ kind: 'claude', model: 'opus', effort: 'high' });
  await f.choose({ agentId: f.own.id, model: null, effort: 'high' });
  expect((await f.read()).agent).toMatchObject({ hostReady: true });
  expect(cardAgentChoice(f.store.db, f.card.id)?.team).toMatchObject({ byName: 'Mitglied' });
  // With another level it is the owner's own choice.
  await f.choose({ agentId: f.own.id, model: null, effort: 'low' });
  expect(cardAgentChoice(f.store.db, f.card.id)?.team).toMatchObject({ byName: 'Owner' });
});

it('does not overwrite a choice the owner has not seen', async () => {
  const f = await fixture();
  await f.fix({ kind: 'codex', model: null, effort: 'high' });
  await expect(f.choose({ agentId: f.own.id, model: null, effort: null }, null)).rejects.toThrow('Card changed');
  expect((await f.read()).agent).toMatchObject({ kind: 'codex' });
  await f.choose(null);
  expect((await f.read()).agent).toBeUndefined();
});

it('releases neither an own program nor a profile that is switched off', async () => {
  const f = await fixture();
  const custom = f.agent('programm', 'custom');
  await expect(f.choose({ agentId: custom.id, model: null, effort: null })).rejects.toThrow('eigenes Programm');
  await f.choose({ agentId: f.own.id, model: null, effort: null });
  f.store.saveAgent({ ...f.own, enabled: false });
  expect((await f.read()).agent).toMatchObject({ hostReady: false });
  await expect(f.move(f.auto.id)).rejects.toThrow('not released on the host device');
  await expect(f.choose({ agentId: f.own.id, model: null, effort: 'high' })).rejects.toThrow('abgeschaltet');
});

it('keeps the choice of a project without a team on this device', async () => {
  const f = await fixture();
  const other = f.store.createProject({ name: 'Allein', path: join(f.project.path, 'guest') });
  const card = f.store.createCard({ projectId: other.id, columnId: f.store.snapshot(other.id).columns[0]!.id, title: 'Karte' });
  await f.host.setCardAgent({ projectId: other.id, cardId: card.id, choice: { agentId: f.own.id, model: null, effort: null } });
  expect(cardAgentChoice(f.store.db, card.id)).toEqual({ agentId: f.own.id, model: null, effort: null });
  expect(f.store.db.prepare('SELECT count(*) FROM team_card_agents').pluck().get()).toBe(0);
});
