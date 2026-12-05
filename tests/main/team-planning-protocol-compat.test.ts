import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { createTeamWorkspace } from '../../src/main/team-workspace';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

it('rejects dated proposals before an older coordinator can silently store an incomplete request', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-planning-protocol-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const server = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Review a sample plan' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const coordinatorUrl = await server.start();
    const connections = new TeamConnectionStore(root, secure);
    await connections.save({ workspaceId: owner.workspaceId, memberId: owner.owner.id,
      displayName: 'Owner', role: 'owner', coordinatorUrl, credential: owner.credential });
    let legacyWrites = 0;
    const legacyFetch: typeof fetch = async (target, init) => {
      if (String(target).endsWith('/v1/workspace')) {
        const response = await fetch(target, init);
        const payload = await response.json() as Record<string, unknown>;
        delete payload.protocolCapabilities;
        return Response.json(payload, { status: response.status });
      }
      if (String(target).endsWith('/planning-requests') && init?.method === 'POST') {
        legacyWrites++;
        const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
        delete payload.plannedDueDate;
        return fetch(target, { ...init, body: JSON.stringify(payload) });
      }
      return fetch(target, init);
    };
    const legacy = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure), legacyFetch);
    const payload = { workspaceId: owner.workspaceId, projectId: project.id, cardId: card.id,
      planningArea: 'Review', nextStep: 'Check the plan', rationale: 'Synthetic discussion',
      baseRevision: 0, mutationId: randomUUID() };
    for (const plannedDueDate of ['2026-12-09', null]) {
      await expect(legacy.proposeCardPlanning({ ...payload, plannedDueDate }))
        .rejects.toThrow('No proposal was sent');
    }
    expect(legacyWrites).toBe(0);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM team_card_planning_requests').get() as { count: number }).count).toBe(0);

    const olderRequest = await legacy.proposeCardPlanning(payload);
    expect(olderRequest.request).toMatchObject({ planningArea: 'Review', nextStep: 'Check the plan',
      updatesPlannedDueDate: false, plannedDueDate: null });
    expect(legacyWrites).toBe(1);
    expect((await legacy.proposeCardPlanning(payload)).request.id).toBe(olderRequest.request.id);
    expect(legacyWrites).toBe(2);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM team_card_planning_requests').get() as { count: number }).count).toBe(1);

    const current = new TeamRemoteClient(connections, new TeamJoinAttemptStore(root, secure));
    const dated = await current.proposeCardPlanning({ ...payload, plannedDueDate: '2026-12-09', mutationId: randomUUID() });
    expect(dated.request).toMatchObject({ updatesPlannedDueDate: true, plannedDueDate: '2026-12-09' });
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM team_card_planning_requests').get() as { count: number }).count).toBe(2);
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
