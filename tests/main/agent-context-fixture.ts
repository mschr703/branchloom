import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { bootstrapHostedWorkspace, claimHostedTeamInvite, requireHostedAccount } from '../../src/main/team-hosted-accounts';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import type { ResultRetention } from '../../src/main/team-member-result-cleaning';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { changeTeamAgentBase, createTeamMemberInvite, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { AgentContextRun } from '../../src/shared/team-agent-context';

export const notes = { new: 'Die Route zeigt Haltestellen.', use: 'stops.ts, höchstens 40 Einträge.', checked: 'npm test, grün.', open: 'Umlaute in Namen.' };

/** A project on a hosted team server, without any Git repository there. The people and their apps are invented. */
export async function hostedProject(commit = 'a'.repeat(40), guard?: (projectId: string, revision?: string) => boolean, pickup: boolean | ResultRetention | 'corrections' | 'project' = true) {
  const dataDirectory = mkdtempSync(join(tmpdir(), 'branchloom-agent-context-'));
  const file = join(dataDirectory, 'team.sqlite');
  let store = new StudioStore(file), server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true, guard, undefined, undefined, pickup);
  // A package can finish in the client before the streaming response has
  // become an idle socket on Windows. Do not retain it across test restarts.
  const closeFixture = async () => {
    const http = server['server'];
    const closing = server.close();
    http?.closeAllConnections();
    await closing;
  };
  onTestFinished(async () => {
    await closeFixture();
    store.close();
    rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { workspaceId, projectId, credentialFile } = bootstrapHostedWorkspace(store, { dataDirectory, workspaceName: 'Synthetic', projectName: 'Example', ownerName: 'Owner' });
  const credential = readFileSync(credentialFile, 'utf8').trim();
  const owner = { id: requireHostedAccount(store.db, credential).memberId, credential };
  const join_ = (role: 'admin' | 'developer' | 'viewer') => {
    const token = randomBytes(32).toString('base64url');
    const inviteSecret = createTeamMemberInvite(store.db, credential, workspaceId, role).secret;
    return { id: claimHostedTeamInvite(store.db, { inviteSecret, requestId: randomUUID(), credential: token, displayName: role }).member.id, credential: token };
  };
  const admin = join_('admin'), developer = join_('developer'), viewer = join_('viewer');
  for (const member of [admin, developer]) for (const capability of ['manage_task', 'start_agent'] as const) setTeamCapabilityGrant(store.db, credential, projectId, member.id, capability, true);
  changeTeamAgentBase(store, credential, projectId, true, { kind: 'commit', commit, expectedRevision: 0 });
  const create = (title: string) => store.createCard({ title, projectId, columnId: store.snapshot(projectId).columns.find((item) => item.name === 'Executing')!.id, description: 'Synthetic brief' }).id;
  const card = create('Route');
  // The app and its server share this process. While Git holds it up, the server must not hang up on a connection that the app uses next.
  const start = async () => { const url = await server.start(); server['server']!.keepAliveTimeout = 120_000; return url; };
  let coordinatorUrl = await start();
  const client = (member = owner, request?: typeof fetch) => new TeamRemoteClient({ get: async () => ({ workspaceId, projectId, memberId: member.id, credential: member.credential, coordinatorUrl }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request);
  const scope = (member = owner) => ({ workspaceId, projectId, expectedMemberId: member.id });
  const revision = (cardId: string) => store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number;
  const target = (member = developer, cardId = card) => ({ ...scope(member), cardId, expectedRevision: revision(cardId) });
  const raw = (suffix: string, body?: unknown, member = owner, extra: Record<string, string> = {}) => fetch(`${coordinatorUrl}/v1/projects/${projectId}${suffix}`, { method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${member.credential}`, 'Content-Type': 'application/json', ...extra }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  return { get store() { return store; }, workspaceId, projectId, owner, admin, developer, viewer, card, create, client, scope, target, raw, revision,
    task: async (member = developer, cardId = card) => (await client(member).cardBrief({ ...target(member, cardId), withTask: true }))!.task!,
    async restart(nextPickup = pickup) {
      await closeFixture(); store.close();
      pickup = nextPickup;
      store = new StudioStore(file); server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, true, guard, undefined, undefined, pickup);
      coordinatorUrl = await start();
    } };
}

/** One run the owner made before the project moved. */
export const ownerRun = (cardId: string, more: Partial<AgentContextRun> = {}): AgentContextRun => ({ cardId, runId: randomUUID(), startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:20:00.000Z',
  finished: true, stopped: false, changed: false, edited: false, notes, git: { head: 'b'.repeat(40), committed: true, dirty: false, files: ['src/stops.ts'], fileCount: 1 }, ...more });
